/* `node scripts/wasm.mjs fetch`: the release's WebAssembly build, for working
   on the app without the half-hour source build.

   The asset comes from the project's GitHub release only. It is accepted when
   it matches the release's SHA256SUMS and `gh attestation verify` says the
   release workflow built exactly those bytes, and its own SHA256SUMS then
   hold for every file in it. It lands in the cache directory the source build
   uses, marked FETCHED, which CI and releases refuse (wasm.mjs). */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { FETCHED_MARK, hasVerifiedBuild, wasmAssetName, wasmDir } from './wasm.mjs';

const REPO = 'engender-app/engender';
const WORKFLOW = `${REPO}/.github/workflows/release.yml`;

/** Where the assets are: the latest release, one named by version, or a
    loopback mirror for trying this command without a release that carries
    the asset. The mirror is no way round the checks below.
    @param {{release?: string, mirror?: string}} options */
export function releaseUrl({ release, mirror } = {}) {
  if (mirror) {
    if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(mirror)) throw new Error('A WebAssembly mirror must be a loopback http URL.');
    return mirror.replace(/\/$/, '');
  }
  if (release === undefined) return `https://github.com/${REPO}/releases/latest/download`;
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(release)) throw new Error(`${JSON.stringify(release)} is not a version (<major>.<minor>.<patch>).`);
  return `https://github.com/${REPO}/releases/download/v${release}`;
}

/** @param {string} url @param {string} to */
async function download(url, to) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`);
  await pipeline(Readable.fromWeb(/** @type {any} */ (response.body)), createWriteStream(to));
}

/** The default check: GitHub's record that the release workflow built these bytes.
    @param {string} asset @param {NodeJS.ProcessEnv} env @param {string} [tag] the release's tag, when one was asked for */
export function attestWithGh(asset, env = process.env, tag = '') {
  try {
    execFileSync('gh', ['attestation', 'verify', asset, '--repo', REPO, '--signer-workflow', WORKFLOW, ...(tag ? ['--source-ref', `refs/tags/${tag}`] : [])], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (error) {
    const reason = /** @type {any} */ (error).code === 'ENOENT'
      ? 'Checking the build attestation needs the GitHub CLI (gh) on PATH.'
      : `The release's build attestation did not verify: ${String(/** @type {any} */ (error).stderr ?? '').trim()}`;
    throw new Error(reason);
  }
}

/** @param {string} path */
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/**
 * @param {{ release?: string, mirror?: string, dir?: string, base?: string,
 *   download?: (url: string, to: string) => Promise<void>, verify?: (asset: string) => void }} [options]
 */
export async function fetchWasm(options = {}) {
  const dir = options.dir ?? wasmDir();
  if (hasVerifiedBuild(dir)) return console.log(`WebAssembly build already in ${dir}`);
  const base = options.base ?? releaseUrl(options);
  const get = options.download ?? download;
  const verify = options.verify ?? ((/** @type {string} */ asset) => attestWithGh(asset, process.env, options.release ? `v${options.release}` : ''));
  const name = wasmAssetName();

  mkdirSync(dirname(dir), { recursive: true });
  const work = mkdtempSync(`${dir}.fetch-`);
  try {
    const asset = join(work, name);
    const sums = join(work, 'SHA256SUMS');
    try {
      await get(`${base}/${name}`, asset);
      await get(`${base}/SHA256SUMS`, sums);
    } catch (error) {
      throw new Error(`No release carries the WebAssembly build for this checkout's wasm/ sources (${name}): ` +
        `${/** @type {Error} */ (error).message}. Build it with \`node scripts/wasm.mjs build\`.`);
    }
    const listed = readFileSync(sums, 'utf8').split('\n').map((line) => line.trim().split(/\s+/)).find(([, file]) => file === name)?.[0];
    if (listed !== sha256(asset)) {
      throw new Error(`${name} does not match the release's SHA256SUMS (listed ${listed ?? 'nowhere'}, downloaded ${sha256(asset).slice(0, 12)}). Nothing was installed.`);
    }
    // SHA256SUMS comes from the same place as the asset, so the check above
    // finds a damaged download; the attestation is what authenticates it.
    verify(asset);

    const listing = execFileSync('tar', ['-tvzf', asset], { encoding: 'utf8' }).split('\n').filter(Boolean);
    if (listing.some((line) => !/^[-d]/.test(line))) throw new Error(`${name} holds an entry that is not a file or directory.`);
    const entries = execFileSync('tar', ['-tzf', asset], { encoding: 'utf8' }).split('\n').filter(Boolean);
    if (entries.some((entry) => entry.startsWith('/') || entry.split('/').includes('..'))) throw new Error(`${name} holds a path outside its own directory.`);
    const unpacked = join(work, 'build');
    mkdirSync(unpacked);
    execFileSync('tar', ['-xzf', asset, '--no-same-owner', '--directory', unpacked]);
    if (!hasVerifiedBuild(unpacked)) throw new Error(`${name} holds no SHA256SUMS`);
    writeFileSync(join(unpacked, FETCHED_MARK), `fetched from ${base}/${name} (sha256 ${sha256(asset)})\n`);
    rmSync(dir, { recursive: true, force: true });
    renameSync(unpacked, dir);
    console.log(`WebAssembly build fetched into ${dir}. Run \`npm ci\` next.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
