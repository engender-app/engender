/* The Europe/Warsaw pass of the Node tier. Only code that reads the clock or
   formats a date can behave differently in another zone, so this runs the
   test files that reach such a file through their imports, and not the whole
   suite a second time. The UTC pass still runs everything. */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Calls whose result depends on the process time zone. */
export const ZONE_API = /\bDate\(|Date\.now|\.toLocale\w*|\.getHours|\.getMinutes|\.getDate\(|\.getDay\(|\.getMonth|\.getFullYear|\.setHours|\.setMinutes|\.setSeconds|\.setFullYear|\.getSeconds|\.setDate|\.setMonth|\.toDateString|\.toTimeString|\.getTimezoneOffset|Intl\.DateTimeFormat|Temporal\./;

/** @param {string} directory @returns {string[]} */
function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const SOURCE = /\.(ts|js|mjs|svelte)$/;
const TEST = /\.test\.ts$/;
const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g;

/** The file a specifier names, if it is one of ours. @param {string} from @param {string} specifier @param {Set<string>} files */
function resolveImport(from, specifier, files) {
  const base = specifier.startsWith('#lib/') ? join('src/lib', specifier.slice(5)) : specifier.startsWith('.') ? join(dirname(from), specifier) : undefined;
  if (!base) return undefined;
  return [base, `${base}.ts`, `${base}.js`, `${base}.mjs`, `${base}.svelte`, join(base, 'index.ts'), join(base, 'index.js')].find((candidate) => files.has(candidate));
}

/** Source files that use a zone-dependent call, tests excluded. @param {string[]} [roots] */
export function zoneSensitiveSources(roots = ['src', 'scripts']) {
  return roots.flatMap(walk)
    .filter((file) => SOURCE.test(file) && !TEST.test(file) && !/\.d\.ts$/.test(file))
    .filter((file) => ZONE_API.test(readFileSync(file, 'utf8')))
    .sort();
}

/** Every test file that reaches one of the sources through its imports, however deep. @param {string[]} [roots] @param {string[]} [seeds] */
export function zoneSensitiveTests(roots = ['src', 'scripts', 'tests'], seeds = zoneSensitiveSources()) {
  const files = new Set(roots.flatMap(walk).filter((file) => SOURCE.test(file)));
  /** @type {Map<string, string[]>} */
  const importers = new Map();
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const target = resolveImport(file, match[1], files);
      if (target) importers.set(target, [...(importers.get(target) ?? []), file]);
    }
  }
  // A test that calls the clock itself counts as much as one that reaches a source that does.
  const reached = new Set([...seeds, ...[...files].filter((file) => TEST.test(file) && ZONE_API.test(readFileSync(file, 'utf8')))]);
  const queue = [...reached];
  while (queue.length) for (const importer of importers.get(/** @type {string} */ (queue.pop())) ?? []) if (!reached.has(importer)) { reached.add(importer); queue.push(importer); }
  return [...reached].filter((file) => TEST.test(file) && !file.startsWith('tests/browser-tier/')).sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tests = zoneSensitiveTests();
  console.log(`${tests.length} test files reach code that reads the clock or formats a date.`);
  const result = spawnSync('npx', ['vitest', 'run', '--maxWorkers=2', ...tests, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}
