/* Does the live web app still equal the release it says it is? A web user types
   a passphrase into whatever the origin serves, so a changed file on the host
   is the worst failure this project has, and the host cannot be trusted to
   report it. This runs off the host, from a scheduled workflow
   (.github/workflows/live-integrity.yml).

   The release is the one the live /release.json names. It must be the latest
   published stable release, or the one before it for 2 hours after the latest
   was published (publish runs before deploy-web switches the site). Anything
   older fails, so a tampered site cannot steer the check to an old release,
   and a deliberate rollback fails until a new release ships. That release
   must have a tag that verifies against .github/release-signers and is on main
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
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
    const expected = sha256(readFileSync(join(dir, file)));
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
        } else if (sha256(new Uint8Array(await response.arrayBuffer())) !== expected) {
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
export async function liveVersion(origin, fetchImpl = fetch) {
  const response = await fetchImpl(`${origin}/release.json`, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  if (response.status !== 200) throw new Error(`${origin}/release.json answered HTTP ${response.status}.`);
  const { version } = await response.json();
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${origin}/release.json names no stable version.`);
  return version;
}

/** The release immediately before the latest may still be live this long after
    the latest was published: publish runs before deploy-web switches the site. */
export const DEPLOY_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * Which release the live site may be running. A tampered site can name any
 * older signed release and serve its files, so only the latest published
 * stable release passes, or the one before it during the deploy window.
 * A deliberate rollback therefore fails this check until a new release ships.
 *
 * @param {string} version the version the live release.json names
 * @param {{ tagName: string, isDraft: boolean, isPrerelease: boolean, publishedAt: string }[]} releases
 * @param {number} now
 */
export function checkSelectable(version, releases, now) {
  const tag = `v${version}`;
  const listed = releases.find((release) => release.tagName === tag);
  if (!listed || listed.isDraft) throw new Error(`${tag} is not a published release.`);
  const stable = releases
    .filter((release) => !release.isDraft && !release.isPrerelease)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const [latest, previous] = stable;
  if (latest?.tagName === tag) return;
  const fresh = latest && now - Date.parse(latest.publishedAt) < DEPLOY_WINDOW_MS;
  if (fresh && previous?.tagName === tag) return;
  throw new Error(
    `The live site says it runs ${tag}, but the latest release is ${latest?.tagName ?? 'unknown'}` +
      `${fresh ? ` (published ${latest.publishedAt}, so only it and ${previous?.tagName ?? 'its predecessor'} may be live)` : ''}. ` +
      'A rollback or a site naming an older release fails this check on purpose.'
  );
}

/**
 * Checks the release `version` names, downloads its web tarball and SHA256SUMS
 * into `work`, and returns their paths.
 * @param {string} version
 * @param {{ repo: string, work: string, now?: number,
 *   gh?: (...args: string[]) => string, resolve?: (tag: string) => unknown }} options
 */
export function fetchRelease(version, { repo, work, now = Date.now(), gh = (...args) => execFileSync('gh', [...args, '--repo', repo], { encoding: 'utf8' }), resolve = resolveReleaseTag }) {
  const tag = `v${version}`;
  resolve(tag); // throws unless the tag is signed by a listed key and on main
  const releases = JSON.parse(gh('release', 'list', '--limit', '30', '--json', 'tagName,isDraft,isPrerelease,publishedAt'));
  checkSelectable(version, releases, now);
  const name = `engender-web-${version}.tar.gz`;
  gh('release', 'download', tag, '--pattern', name, '--pattern', 'SHA256SUMS', '--dir', work, '--clobber');
  return { tarball: join(work, name), sums: join(work, 'SHA256SUMS') };
}

/**
 * One full check. A deploy can switch the site mid-run, so a mismatch is
 * looked at once more when the live release changed meanwhile.
 * @param {{ origin: string, work: string,
 *   version: () => Promise<string>,
 *   release: (version: string) => { tarball: string, sums: string },
 *   compare?: typeof compareLive }} options
 * @returns {Promise<{ ok: boolean, lines: string[] }>}
 */
export async function runCheck({ origin, work, version, release, compare = compareLive }) {
  /** @type {string[]} */
  const lines = [];
  for (let round = 1; ; round += 1) {
    const live = await version();
    const { tarball, sums } = release(live);
    checkTarball(tarball.split('/').pop() ?? tarball, tarball, parseSums(readFileSync(sums, 'utf8')));
    const dir = join(work, `bundle-${round}`);
    mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['-xzf', tarball, '-C', dir]);
    const { checked, problems } = await compare({ dir, origin });
    if (!problems.length) return { ok: true, lines: [...lines, `${origin} serves release ${live}: all ${checked} code files match.`] };
    if (round < 2 && (await version()) !== live) {
      lines.push(`The live release changed from ${live} during the check; checking again.`);
      continue;
    }
    return { ok: false, lines: [...lines, `${origin} does not match release ${live}: ${problems.length} of ${checked} code files.`, ...problems.map((problem) => `  ${problem}`)] };
  }
}

/** @param {string[]} argv */
function options(argv) {
  /** @type {Record<string, string>} */
  const given = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`Unexpected argument ${argv[i]}.`);
    given[argv[i].slice(2)] = argv[i + 1];
  }
  if (Boolean(given.tarball) !== Boolean(given.sums)) throw new Error('--tarball and --sums go together.');
  return {
    origin: (given.origin ?? 'https://journal.engender.app').replace(/\/$/, ''),
    repo: given.repo ?? 'engender-app/engender',
    tarball: given.tarball,
    sums: given.sums
  };
}

async function main() {
  const { origin, repo, tarball, sums } = options(process.argv.slice(2));
  const work = mkdtempSync(join(tmpdir(), 'engender-integrity-'));
  try {
    const { ok, lines } = await runCheck({
      origin,
      work,
      version: tarball ? async () => 'local' : () => liveVersion(origin),
      release: tarball && sums ? () => ({ tarball, sums }) : (version) => fetchRelease(version, { repo, work })
    });
    for (const line of lines) (ok ? console.log : console.error)(line);
    if (!ok) process.exitCode = 1;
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
