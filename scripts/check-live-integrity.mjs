/* Does the live web app still equal the release it says it is? A web user types
   a passphrase into whatever the origin serves, so a changed file on the host
   is the worst failure this project has, and the host cannot be trusted to
   report it. This runs off the host, from a scheduled workflow
   (.github/workflows/live-integrity.yml).

   The release is the one the live /release.json names, not blindly the latest:
   a deploy switches the site after the release is published, and a rollback
   serves an older one. That release must be a published (not draft) GitHub
   Release whose tag verifies against .github/release-signers and is on main
   (scripts/resolve-release-tag.mjs). Its web tarball must match its SHA256SUMS.
   Then every code file in the tarball is fetched from the origin and compared
   by SHA-256. A mismatch or a failed fetch fails the run and lists the files.

   Code files are everything a browser can execute or that steers what it
   executes: .js .mjs .css .html .wasm .json .webmanifest .svg. Images, fonts,
   OCR models and licence texts are data. The recon of 2026-12-08 compared the
   same set minus .svg: 1021 files. Files the origin serves that the tarball
   does not hold cannot be found by asking, so index.html and
   service-worker.js, which name everything else, are what keeps that honest.

   Usage: node scripts/check-live-integrity.mjs [--origin <url>] [--repo <owner/name>]
          [--tarball <file> --sums <file>]
   With --tarball and --sums nothing is read from GitHub and no tag is checked;
   that is how the check runs against a local copy of the site. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReleaseTag } from './resolve-release-tag.mjs';

export const CODE_FILE = /\.(js|mjs|css|html|wasm|json|webmanifest|svg)$/;

/** @param {Uint8Array | Buffer} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** `sha256sum` output as a name -> digest map. @param {string} text */
export function parseSums(text) {
  const sums = new Map();
  for (const line of text.split('\n')) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (match) sums.set(match[2], match[1]);
  }
  return sums;
}

/** Throws unless `file` is listed in `sums` with its own digest.
    @param {string} name @param {string} file @param {Map<string, string>} sums */
export function checkTarball(name, file, sums) {
  const expected = sums.get(name);
  if (!expected) throw new Error(`SHA256SUMS does not list ${name}.`);
  const actual = sha256(readFileSync(file));
  if (actual !== expected) throw new Error(`${name} is ${actual}, SHA256SUMS says ${expected}.`);
}

/** Every file under `dir`, as slash-separated paths relative to it.
    @param {string} dir @returns {string[]} */
export function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort();
}

/**
 * Fetches each code file under `dir` from `origin` and compares digests.
 * @param {{ dir: string, origin: string, fetchImpl?: typeof fetch, concurrency?: number, attempts?: number }} options
 * @returns {Promise<{ checked: number, problems: string[] }>}
 */
export async function compareLive({ dir, origin, fetchImpl = fetch, concurrency = 8, attempts = 3 }) {
  const files = listFiles(dir).filter((file) => CODE_FILE.test(file));
  /** @type {string[]} */
  const problems = [];
  const queue = [...files];

  /** @param {string} file */
  async function check(file) {
    const url = `${origin.replace(/\/$/, '')}/${file.split('/').map(encodeURIComponent).join('/')}`;
    let failure = '';
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          cache: 'no-store',
          redirect: 'manual',
          headers: { 'cache-control': 'no-cache' },
          signal: AbortSignal.timeout(30_000)
        });
        if (response.status !== 200) {
          failure = `${file}: HTTP ${response.status}`;
        } else if (sha256(new Uint8Array(await response.arrayBuffer())) !== sha256(readFileSync(join(dir, file)))) {
          failure = `${file}: differs from the release`;
          break; // the origin answered; asking again will not change what it holds
        } else return;
      } catch (error) {
        failure = `${file}: fetch failed (${error instanceof Error ? error.message : error})`;
      }
      if (attempt < attempts) await new Promise((done) => setTimeout(done, 500 * attempt));
    }
    problems.push(failure);
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) await check(file);
  }));
  return { checked: files.length, problems: problems.sort() };
}

/** @param {string} origin @param {typeof fetch} [fetchImpl] */
async function liveVersion(origin, fetchImpl = fetch) {
  const response = await fetchImpl(`${origin}/release.json`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${origin}/release.json answered HTTP ${response.status}.`);
  const { version } = await response.json();
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${origin}/release.json names no stable version.`);
  return version;
}

/** Downloads and checks the release `version` names; returns the unpacked web bundle's directory.
    @param {string} version @param {string} repo @param {string} work */
function fetchRelease(version, repo, work) {
  const tag = `v${version}`;
  resolveReleaseTag(tag); // throws unless the tag is signed by a listed key and on main
  const gh = (/** @type {string[]} */ ...args) => execFileSync('gh', [...args, '--repo', repo], { encoding: 'utf8' });
  const release = JSON.parse(gh('release', 'view', tag, '--json', 'isDraft,tagName'));
  if (release.isDraft) throw new Error(`The release for ${tag} is still a draft.`);
  const name = `engender-web-${version}.tar.gz`;
  gh('release', 'download', tag, '--pattern', name, '--pattern', 'SHA256SUMS', '--dir', work, '--clobber');
  return { tarball: join(work, name), sums: join(work, 'SHA256SUMS') };
}

/** @param {string[]} argv */
function options(argv) {
  /** @type {Record<string, string>} */
  const given = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`Unexpected argument ${argv[i]}.`);
    given[argv[i].slice(2)] = argv[i + 1];
  }
  return {
    origin: (given.origin ?? 'https://journal.engender.app').replace(/\/$/, ''),
    repo: given.repo ?? 'engender-app/engender',
    tarball: given.tarball,
    sums: given.sums
  };
}

async function main() {
  const { origin, repo, tarball: localTarball, sums: localSums } = options(process.argv.slice(2));
  const work = mkdtempSync(join(tmpdir(), 'engender-integrity-'));
  try {
    // A deploy or a rollback can switch the site mid-run; a second look at
    // which release is live decides whether a mismatch was only that.
    for (let round = 1; ; round += 1) {
      const version = localTarball ? 'local' : await liveVersion(origin);
      const { tarball, sums } = localTarball && localSums ? { tarball: localTarball, sums: localSums } : fetchRelease(version, repo, work);
      checkTarball(tarball.split('/').pop() ?? tarball, tarball, parseSums(readFileSync(sums, 'utf8')));

      const dir = join(work, `bundle-${round}`);
      execFileSync('mkdir', ['-p', dir]);
      execFileSync('tar', ['-xzf', tarball, '-C', dir]);
      const { checked, problems } = await compareLive({ dir, origin });

      if (!problems.length) {
        console.log(`${origin} serves release ${version}: all ${checked} code files match.`);
        return;
      }
      if (!localTarball && round < 2 && (await liveVersion(origin)) !== version) {
        console.log(`The live release changed from ${version} during the check; checking again.`);
        continue;
      }
      console.error(`${origin} does not match release ${version}: ${problems.length} of ${checked} code files.`);
      for (const problem of problems) console.error(`  ${problem}`);
      process.exitCode = 1;
      return;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
