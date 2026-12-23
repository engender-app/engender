/* Reshoots the store listing (fastlane/metadata, which the README shows,
   F-Droid reads at the tag and release.yml uploads to Play) and the landing
   site's set (site-screens/, which the landing build copies from the release
   tag), commits whatever changed, and records in screenshots.lock what the
   shots were taken from. Run it before opening a pull request into main:

     npm run screenshots

   CI runs `node scripts/screenshots.mjs --check` before any other job. It
   fails, and the rest of the run never starts, when a file that shapes the
   shots changed after the last reshoot, except on a pull request from a fork
   or from the pack bot, where it warns and the maintainer reshoots before
   merging. Needs Chromium,
   cwebp and ImageMagick; it uses playwright-core's Chromium, the one CI
   pins, unless CHROMIUM_PATH says otherwise. */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isTranslationPullRequest, mergeCommitFiles, pullRequestContext } from './translation-pull-request.mjs';

/** Everything a screenshot is drawn from: the app and its build, and the
    capture scripts with what they import. A change under any of these makes
    the committed shots stale. package.json and package-lock.json are left
    out on purpose: every Dependabot bump touches them and Dependabot cannot
    reshoot, so its PRs would never pass. A bump that changes pixels on its
    own reaches the shots at the next reshoot a source change forces. */
export const SCREENSHOT_INPUTS = [
  'src',
  'static',
  // The languages the shots are taken in. No other catalogue is drawn.
  'messages/en.json',
  'messages/pl.json',
  'project.inlang',
  'brand',
  'kit.config.js',
  'vite.config.ts',
  'capacitor.config.ts',
  'scripts/app-version.mjs',
  'scripts/build-locales.mjs',
  'scripts/check-first-load-budget.mjs',
  'scripts/check-licences.mjs',
  'scripts/licence-notices.mjs',
  'scripts/source-maps.mjs',
  'scripts/store-listing-assets.mjs',
  'scripts/site-screens',
  'scripts/screenshots.mjs',
  'tests/browser-harness.mjs',
  'tests/serve-build.mjs',
  'tests/yank-sweep-core.mjs'
];

/** What a reshoot writes. Never counted as input, so committing a reshoot
    leaves the lock valid. */
export const SCREENSHOT_OUTPUTS = [
  'fastlane/metadata',
  'site-screens',
  'static/icons/icon-notes-192.png',
  'static/icons/icon-notes-512.png',
  'static/icons/icon-notes-maskable.png',
  'static/apple-touch-icon-notes.png'
];

const LOCK = 'screenshots.lock';
const LOCK_HEADER = `# Written by npm run screenshots. CI fails when a file that shapes the
# screenshots no longer hashes to its line here: reshoot and commit.
`;

const isOutput = (/** @type {string} */ path) =>
  SCREENSHOT_OUTPUTS.some((output) => path === output || path.startsWith(`${output}/`));

/** A country pack's text in a language the shots are not taken in. They are
    taken in English and Polish only. */
const isOtherLanguage = (/** @type {string} */ path) =>
  /^src\/lib\/data\/packs\/[^/]+\/(?!(?:pack|en|pl)\.json$)[^/]+\.json$/.test(path);

/** One digest per input, over the committed tree at `rev`: the path and blob
    id of every file under it that is not a reshoot's output or a text no shot
    shows.
    @param {string} cwd @param {string} [rev] @returns {Map<string, string>} */
export function inputDigests(cwd, rev = 'HEAD') {
  const digests = new Map();
  for (const input of SCREENSHOT_INPUTS) {
    const listing = execFileSync('git', ['ls-tree', '-r', '--full-tree', rev, '--', input], { cwd, encoding: 'utf8' })
      .split('\n')
      .filter((line) => {
        const path = line.slice(line.indexOf('\t') + 1);
        return line && !isOutput(path) && !isOtherLanguage(path);
      })
      .join('\n');
    digests.set(input, createHash('sha256').update(listing).digest('hex'));
  }
  return digests;
}

/** @param {Map<string, string>} digests */
export function formatLock(digests) {
  return LOCK_HEADER + [...digests].map(([input, digest]) => `${digest}  ${input}\n`).join('');
}

/** @param {string} text @returns {Map<string, string>} */
export function parseLock(text) {
  const entries = new Map();
  for (const line of text.split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (match) entries.set(match[2], match[1]);
  }
  return entries;
}

/** Inputs whose digest is not the one the lock recorded, in input order.
    @param {Map<string, string> | null} locked @param {Map<string, string>} current */
export function staleInputs(locked, current) {
  return [...current].filter(([input, digest]) => locked?.get(input) !== digest).map(([input]) => input);
}

/** A pull request from a fork is the one place a stale lock only warns: its
    author cannot be asked to install Chromium, cwebp and ImageMagick for a
    one-word fix, so the maintainer reshoots before merging. Everything else
    fails: pushes to main, pull requests from this repository, and releases,
    which run this check as a called workflow under their own event. A pull
    request that names no head repository (a deleted fork) fails too.
    @param {{ event?: string, headRepo?: string, repo?: string }} context */
export function isForkPullRequest({ event, headRepo, repo }) {
  return event === 'pull_request' && !!headRepo && !!repo && headRepo !== repo;
}

/** A pack pull request is the other: the pack bot opens it from an issue on a
    `pack/` branch of this repository, and no one on that route can reshoot. It
    warns only while every file it changes sits under the packs folder, read
    from the merge commit CI checks out against its first parent, the base.
    @param {{ event?: string, headRepo?: string, repo?: string, headRef?: string }} context
    @param {() => string[]} changedFiles */
export function isPackPullRequest({ event, headRepo, repo, headRef }, changedFiles) {
  if (event !== 'pull_request' || !headRepo || headRepo !== repo || !headRef?.startsWith('pack/')) return false;
  const changed = changedFiles();
  return changed.length > 0 && changed.every((file) => file.startsWith('src/lib/data/packs/'));
}

function check() {
  const locked = existsSync(LOCK) ? parseLock(readFileSync(LOCK, 'utf8')) : null;
  const stale = staleInputs(locked, inputDigests(process.cwd()));
  if (stale.length === 0) {
    console.log('Screenshots are fresh.');
    return;
  }
  const message = locked
    ? `Screenshots are stale: ${stale.join(', ')} changed since the last reshoot.`
    : `No ${LOCK}: the screenshots were never shot for this tree.`;
  const context = pullRequestContext();
  const from = isForkPullRequest(context) ? 'a fork'
    : isPackPullRequest(context, mergeCommitFiles) ? 'the pack bot'
    : isTranslationPullRequest(context, mergeCommitFiles) ? 'Weblate'
    : '';
  if (from) {
    const note = `${message} This pull request comes from ${from}, so it is not blocked: the maintainer reshoots before merging.`;
    console.log(`::warning title=Screenshots are stale::${note}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Screenshots are stale\n\n${note}\n`);
    return;
  }
  console.error(message);
  console.error('Run `npm run screenshots` on the branch, then push the commit it makes.');
  process.exitCode = 1;
}

/* Asynchronous on purpose: the landing captures load pages from a server in
   this process, which spawnSync would leave unable to answer. */
/** @param {string} command @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
function run(command, args, env = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolveRun(undefined) : reject(new Error(`${command} ${args.join(' ')} failed`))));
  });
}

async function shoot() {
  const dirty = execFileSync('git', ['status', '--porcelain', '--', ...SCREENSHOT_INPUTS], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line && !isOutput(line.slice(3)));
  if (dirty.length) {
    throw new Error(`Commit or discard these first, so the shots match a commit:\n${dirty.join('\n')}`);
  }
  if (!process.env.CHROMIUM_PATH) {
    const { chromium } = await import('playwright-core');
    process.env.CHROMIUM_PATH = chromium.executablePath();
    if (!existsSync(process.env.CHROMIUM_PATH)) {
      throw new Error(`No Chromium at ${process.env.CHROMIUM_PATH}. Run: npx playwright-core install chromium`);
    }
  }

  await run('npm', ['run', 'build'], { VITE_DEMO: '1' });
  await run('node', ['scripts/store-listing-assets.mjs']);
  const { serveBuild } = await import('../tests/serve-build.mjs');
  const server = await serveBuild(process.cwd(), { port: 5199 });
  try {
    await run('node', ['scripts/site-screens/capture-landing-screens.mjs', 'http://localhost:5199']);
    await run('node', ['scripts/site-screens/capture-guide-screens.mjs', 'http://localhost:5199']);
  } finally {
    await server.close();
  }
  // A reshoot redraws every image; one that came out the same is put back.
  await run('scripts/keep-unchanged-images.sh', ['.']);

  // The README shows store shots by file name; a renamed or dropped shot must
  // not leave it pointing at nothing.
  const readme = readFileSync('README.md', 'utf8');
  const missing = [...readme.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]).filter((image) => !existsSync(image));
  if (missing.length) throw new Error(`README.md shows images the reshoot did not produce:\n${missing.join('\n')}`);

  writeFileSync(LOCK, formatLock(inputDigests(process.cwd())));
  const paths = [...SCREENSHOT_OUTPUTS, LOCK];
  execFileSync('git', ['add', '-A', '--', ...paths]);
  const changed = execFileSync('git', ['diff', '--cached', '--name-only', '--', ...paths], { encoding: 'utf8' }).trim();
  if (!changed) {
    console.log('No screen changed and the lock was already current.');
    return;
  }
  console.log(changed);
  execFileSync('git', ['commit', '-q', '-m', 'Reshoot the screenshots', '--', ...paths], { stdio: 'inherit' });
  console.log('Committed the reshoot. Push it with the branch.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--check')) check();
  else await shoot();
}
