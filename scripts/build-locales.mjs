import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { appVersion, isReleaseVersion } from './app-version.mjs';
import { firstLoadUrls } from './check-first-load-budget.mjs';
import { moveSourceMaps } from './source-maps.mjs';
import { BASE_LOCALE, OTHER_LOCALES } from './locales.mjs';

/** Mirrors Paraglide's localStorage, preferredLanguage, baseLocale strategy. The shell
 * carries this function's source, so it reads nothing outside its arguments.
 * @param {unknown} saved
 * @param {readonly string[] | undefined} languages
 * @param {readonly string[]} locales the app's languages, the base one first
 */
export function selectLocale(saved, languages, locales) {
  /** @param {unknown} value */
  const canonical = (value) => typeof value === 'string' && locales.find((locale) => locale.toLowerCase() === value.toLowerCase());
  const stored = canonical(saved);
  if (stored) return stored;
  for (const language of languages ?? []) {
    const locale = canonical(language) || canonical(language.split('-')[0]);
    if (locale) return locale;
  }
  return locales[0];
}

/** @param {string} html */
export function shellParts(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter((match) => match[1].includes('kit.start(app, element)'));
  if (scripts.length !== 1) throw new Error('Locale shell must contain exactly one SvelteKit startup script');
  const startup = scripts[0];
  const entries = [...startup[1].matchAll(/import\("(\/_app\/immutable\/entry\/[^"\s]+\.js)"\)/g)].map((match) => match[1]);
  if (entries.length !== 2 || !entries[0].includes('/start.') || !entries[1].includes('/app.')) throw new Error('Locale shell has an unknown SvelteKit entry contract');
  const hints = [...html.matchAll(/<link\b[^>]*rel="x-modulepreload"[^>]*>/g)].map((match) => match[0]);
  if (!hints.length || html.includes('rel="modulepreload"')) throw new Error('Locale shell must hold all module hints');
  return { startup, entries, hints, urls: firstLoadUrls(html) };
}

/** One document per language, the base language's first: the first becomes the shell.
 * @param {Record<string, string>} documents the built index.html of each language, by language */
export function composeShell(documents) {
  const [baseLanguage, ...otherLanguages] = Object.keys(documents);
  const base = documents[baseLanguage];
  const baseParts = shellParts(base);
  const parts = Object.fromEntries(Object.entries(documents).map(([language, html]) => [language, shellParts(html)]));
  const globals = Object.values(parts).map((each) => each.startup[1].match(/(__sveltekit_\w+)\s*=/)?.[1]);
  if (!globals[0] || globals.some((name) => name !== globals[0])) throw new Error('Locale builds must share one SvelteKit version');
  /** @param {string} html */
  const styles = (html) => [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map((match) => match[0]);
  for (const language of otherLanguages) {
    if (JSON.stringify(styles(base)) !== JSON.stringify(styles(documents[language]))) throw new Error('Locale shells must share their startup stylesheets');
  }
  const graphs = Object.fromEntries(Object.entries(parts).map(([language, each]) => [language, { entries: each.entries, hints: each.hints }]));
  const selector = `\nconst engenderLocaleGraphs = ${JSON.stringify(graphs)};\nlet engenderSavedLocale;\ntry { engenderSavedLocale = localStorage.getItem('PARAGLIDE_LOCALE'); } catch {}\nconst engenderLocale = (${selectLocale.toString()})(engenderSavedLocale, navigator.languages, ${JSON.stringify(Object.keys(documents))});\ntry { localStorage.setItem('PARAGLIDE_LOCALE', engenderLocale); } catch {}\ndocument.documentElement.lang = engenderLocale;\nconst engenderLocaleGraph = engenderLocaleGraphs[engenderLocale];\ndocument.write(engenderLocaleGraph.hints.join(''));\n`;
  const bootScripts = [...base.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter((match) => match[0] !== baseParts.startup[0]);
  if (bootScripts.length !== 1) throw new Error('Locale shell must contain exactly one boot preference script');
  const boot = selector + bootScripts[0][1];
  let html = base.replace(bootScripts[0][0], `<script>${boot}</script>`);
  for (const hint of baseParts.hints) html = html.replace(hint, '');
  let startup = baseParts.startup[1];
  baseParts.entries.forEach((entry, index) => { startup = startup.replace(`import(${JSON.stringify(entry)})`, `import(engenderLocaleGraph.entries[${index}])`); });
  html = html.replace(baseParts.startup[0], `<script>${startup}</script>`);
  const hashes = [boot, startup].map((script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`);
  if (!/script-src [^;]+/.test(html)) throw new Error('Locale shell must contain a script-src CSP');
  html = html.replace(/script-src ([^;]+)/, (_, policy) => `script-src ${policy} ${hashes.join(' ')}`);
  return { html, graph: Object.fromEntries(Object.entries(parts).map(([language, each]) => [language, each.urls])), selectorGzipBytes: gzipSync(Buffer.from(selector)).length };
}

/** @param {string} command @param {string[]} args @param {Record<string, string>} env */
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} failed while building locale assets`);
}

export function buildLocales() {
  const temporary = mkdtempSync(join(tmpdir(), 'engender-locales-'));
  const version = appVersion();
  const buildId = isReleaseVersion(version) ? version : String(Date.now());
  try {
    run('node', ['scripts/prepare-vendor-assets.mjs']);
    /** The files of every build so far are kept in `temporary`; a file two builds both emit must be identical.
     * @param {string} from @param {string} into */
    const merge = (from, into) => {
      for (const entry of readdirSync(from, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())) {
        const source = join(entry.parentPath, entry.name);
        const target = join(into, source.slice(from.length + 1));
        if (existsSync(target) && !readFileSync(source).equals(readFileSync(target))) throw new Error(`Locale builds emitted conflicting asset ${target}`);
        if (!existsSync(target)) cpSync(source, target);
      }
    };
    /** @type {Record<string, string>} */
    const documents = {};
    run('node', ['node_modules/vite/bin/vite.js', 'build'], { ENGENDER_BUILD_LOCALE: BASE_LOCALE, ENGENDER_BUILD_ID: buildId });
    documents[BASE_LOCALE] = readFileSync('build/index.html', 'utf8');
    cpSync('build/_app', join(temporary, '_app'), { recursive: true });
    const assetsPath = join(temporary, 'assets.json');
    for (const locale of OTHER_LOCALES) {
      const assets = readdirSync(join(temporary, '_app/immutable'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.endsWith('.map')).map((entry) => '/' + join(entry.parentPath, entry.name).slice(temporary.length + 1));
      writeFileSync(assetsPath, JSON.stringify(assets));
      run('node', ['node_modules/vite/bin/vite.js', 'build'], { ENGENDER_BUILD_LOCALE: locale, ENGENDER_BUILD_ID: buildId, ENGENDER_PREVIOUS_ASSETS: assetsPath });
      documents[locale] = readFileSync('build/index.html', 'utf8');
      if (locale !== OTHER_LOCALES.at(-1)) merge('build/_app', join(temporary, '_app'));
    }
    merge(join(temporary, '_app'), join('build', '_app'));
    const { html, ...measurement } = composeShell(documents);
    writeFileSync('build/index.html', html);
    run('node', ['scripts/release-metadata.mjs']);
    // Before anything packs, caches or serves build/: the maps go with the release instead.
    moveSourceMaps('build', 'sourcemaps');
    const shell = readFileSync('build/index.html', 'utf8');
    // A demo build's prewarm script and WASM preload arrive here, after the
    // graphs were read, and both locales download them at start.
    const composed = firstLoadUrls(html);
    const added = firstLoadUrls(shell).filter((url) => !composed.includes(url));
    for (const urls of Object.values(measurement.graph)) urls.push(...added.filter((url) => !urls.includes(url)));
    const shellHash = createHash('sha256').update(shell).digest('hex');
    writeFileSync('.svelte-kit/locale-graphs.json', JSON.stringify({ ...measurement, shellHash, demo: process.env.VITE_DEMO === '1' }, null, 2) + '\n');
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildLocales();
