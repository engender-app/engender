/* A language added to the one list (`locales` in project.inlang/settings.json) needs no other
   edit. The guard copies the working tree to a throwaway directory, adds a made-up language
   "xx" with an empty catalogue, the file Weblate starts a language with, and expects the
   type check, the catalogue check and the production build to pass, the build to carry the
   language, and every message to read as English where it has no text of its own.

   Run alone: node tests/guards/third-language-check.mjs
   The copy lives under TMPDIR and is removed on success; GUARD_KEEP=1 keeps it. */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = resolve(import.meta.dirname, '../..');
const MADE_UP = 'xx';
/* Trees the type check, the catalogue check and the build never read. */
const SKIPPED = ['android/', 'fastlane/', 'site-screens/', 'docs/', 'brand/', 'fixtures/'];
const KEPT = ['android/app/src/androidTest/assets/'];

const root = mkdtempSync(join(tmpdir(), 'engender-third-language-'));

/** @param {string} command @param {string[]} args @param {Record<string, string>} [env] */
function run(command, args, env = {}) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${result.status}`);
}

/** @param {boolean} condition @param {string} message */
function expect(condition, message) {
  if (!condition) throw new Error(`FAIL ${message}`);
  console.log(`PASS ${message}`);
}

try {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: source, encoding: 'utf8', maxBuffer: 1 << 28 });
  for (const file of listed.stdout.split('\0').filter(Boolean)) {
    if ((SKIPPED.some((prefix) => file.startsWith(prefix)) && !KEPT.some((prefix) => file.startsWith(prefix))) || !existsSync(join(source, file))) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(source, file), join(root, file));
  }
  /* The packages are shared; what a project writes under node_modules is not. svelte-kit sync
     writes the copy's tsconfig and types to node_modules/$app, with paths relative to it, and
     Vite keeps its caches there. Linking the whole directory made the copy check its types
     against the source tree's paths and write into the source tree's node_modules. */
  mkdirSync(join(root, 'node_modules'));
  for (const entry of readdirSync(join(source, 'node_modules'))) {
    if (entry === '$app' || entry.startsWith('.vite')) continue;
    symlinkSync(join(source, 'node_modules', entry), join(root, 'node_modules', entry));
  }
  // check-copy lists the shipped sources through git.
  run('git', ['init', '-q']);
  run('git', ['add', '-A', 'src', 'messages']);

  const settingsPath = join(root, 'project.inlang', 'settings.json');
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
  const before = [...settings.locales];
  settings.locales.push(MADE_UP);
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
  writeFileSync(join(root, 'messages', `${MADE_UP}.json`), '{}\n');

  run('node', ['scripts/paraglide.mjs']);
  run('npx', ['svelte-kit', 'sync']);
  // The build writes files the type check imports, so it comes first, as in CI's node job.
  run('npm', ['run', 'build'], { VITE_DEMO: '0' });
  run('npm', ['run', 'check']);
  run('node', ['scripts/check-copy.mjs']);

  const graphs = JSON.parse(readFileSync(join(root, '.svelte-kit', 'locale-graphs.json'), 'utf8')).graph;
  expect(JSON.stringify(Object.keys(graphs)) === JSON.stringify([...before, MADE_UP]), `the build holds one startup graph per listed language (${Object.keys(graphs)})`);
  const shell = readFileSync(join(root, 'build', 'index.html'), 'utf8');
  expect(shell.includes(`"locales":${JSON.stringify([...before, MADE_UP])}`), 'the document names the new language to its pre-paint script');
  expect(shell.includes(`)(engenderSavedLocale, navigator.languages, ${JSON.stringify([...before, MADE_UP])})`), 'the locale selector offers the new language');

  const messages = await import(pathToFileURL(join(root, 'src', 'lib', 'paraglide', 'messages.js')).href);
  const keys = ['app_name', 'language', 'theme_system'].filter((key) => typeof messages[key] === 'function');
  expect(keys.length === 3, 'the compiled messages still expose the keys the check reads');
  for (const key of keys) {
    expect(messages[key]({}, { locale: MADE_UP }) === messages[key]({}, { locale: settings.baseLocale }), `${key} reads as ${settings.baseLocale} in ${MADE_UP}`);
  }
  console.log('\nPASS a language added to the one list needs no other edit');
  if (!process.env.GUARD_KEEP) rmSync(root, { recursive: true, force: true });
  else console.log(`kept ${root}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(`the copy is kept at ${root}`);
  process.exit(1);
}
