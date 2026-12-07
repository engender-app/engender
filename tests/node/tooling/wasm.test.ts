/* scripts/wasm.mjs puts the from-source WebAssembly build over the files npm
   installed. A wrong or partial install would ship npm's binaries, which
   F-Droid cannot rebuild, so every way it could go quietly wrong has to fail. */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { installWasm, spliceOpenJpeg } from '../../../scripts/wasm.mjs';

const WORKER = [
  'const before = 1;',
  ';// ./external/openjpeg/openjpeg.js',
  'var OpenJPEG = (() => {',
  '  return "npm";',
  '});',
  '/* harmony default export */ const openjpeg = (OpenJPEG);',
  'const after = 2;',
].join('\n');
const OPENJPEG = 'var OpenJPEG = (() => {\n  return "debian";\n});\nexport default OpenJPEG;\n';

test('the OpenJPEG splice swaps only the decoder and repeats to the same bytes', () => {
  const once = spliceOpenJpeg(WORKER, OPENJPEG);
  expect(once).toContain('return "debian"');
  expect(once).not.toContain('return "npm"');
  expect(once).not.toContain('export default');
  expect(once.startsWith('const before = 1;')).toBe(true);
  expect(once.endsWith('/* harmony default export */ const openjpeg = (OpenJPEG);\nconst after = 2;')).toBe(true);
  expect(spliceOpenJpeg(once, OPENJPEG)).toBe(once);
});

test('the splice refuses a worker or decoder of another shape', () => {
  expect(() => spliceOpenJpeg('const nothing = 0;', OPENJPEG)).toThrow(/shape/);
  expect(() => spliceOpenJpeg(`${WORKER}\n${WORKER}`, OPENJPEG)).toThrow(/shape/);
  expect(() => spliceOpenJpeg(WORKER, 'export default function OpenJPEG() {}')).toThrow(/shape/);
});

let root: string;
let modules: string;
let build: string;

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wasm-install-'));
  modules = join(root, 'node_modules');
  build = join(root, 'build');
  process.env.ENGENDER_WASM_DIR = build;
  for (const [name, version] of [['@evolu/sqlite-wasm', '2.2.4'], ['tesseract.js-core', '7.0.0'], ['pdfjs-dist', '4.10.38']]) {
    write(join(modules, name, 'package.json'), JSON.stringify({ version }));
  }
  write(join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm'), 'npm sqlite');
  write(join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.mjs'), 'npm glue');
  write(join(modules, 'tesseract.js-core/tesseract-core.wasm.js'), 'npm tesseract');
  write(join(modules, 'pdfjs-dist/legacy/build/pdf.worker.mjs'), WORKER);
  const files: Record<string, string> = {
    'sqlite3/sqlite3.wasm': 'debian sqlite',
    'sqlite3/sqlite3.mjs': 'debian glue',
    'tesseract-core.wasm.js': 'debian tesseract',
    'openjpeg.js': OPENJPEG,
  };
  for (const [name, text] of Object.entries(files)) write(join(build, name), text);
  const sums = Object.entries(files).map(([name, text]) => `${createHash('sha256').update(text).digest('hex')}  ${name}`);
  writeFileSync(join(build, 'SHA256SUMS'), `${sums.join('\n')}\n`);
});

afterEach(() => {
  delete process.env.ENGENDER_WASM_DIR;
  rmSync(root, { recursive: true, force: true });
});

const read = (path: string) => readFileSync(join(modules, path), 'utf8');

test('the build replaces all three modules', () => {
  installWasm(modules);
  expect(read('@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm')).toBe('debian sqlite');
  expect(read('@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.mjs')).toBe('debian glue');
  expect(read('tesseract.js-core/tesseract-core.wasm.js')).toBe('debian tesseract');
  expect(read('pdfjs-dist/legacy/build/pdf.worker.mjs')).toContain('return "debian"');
});

test('a missing build stops the install and says how to make one', () => {
  rmSync(join(build, 'SHA256SUMS'));
  expect(() => installWasm(modules)).toThrow(/node scripts\/wasm\.mjs build/);
  expect(read('tesseract.js-core/tesseract-core.wasm.js')).toBe('npm tesseract');
});

test('a build file that changed after its checksum was written stops the install', () => {
  writeFileSync(join(build, 'tesseract-core.wasm.js'), 'edited');
  expect(() => installWasm(modules)).toThrow(/changed: tesseract-core\.wasm\.js/);
});

test('a build with a file missing or one its checksums do not list stops the install', () => {
  rmSync(join(build, 'openjpeg.js'));
  expect(() => installWasm(modules)).toThrow(/missing: openjpeg\.js/);
  write(join(build, 'openjpeg.js'), OPENJPEG);
  write(join(build, 'sqlite3/extra.wasm'), 'not built here');
  expect(() => installWasm(modules)).toThrow(/not listed: sqlite3\/extra\.wasm/);
});

test('an npm release the build was not made for stops the install', () => {
  write(join(modules, 'pdfjs-dist/package.json'), JSON.stringify({ version: '5.0.0' }));
  expect(() => installWasm(modules)).toThrow(/pdfjs-dist 4\.10\.38, but 5\.0\.0/);
});

test('an SQLite build without every file evolu ships stops the install', () => {
  write(join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3-extra.js'), 'npm only');
  expect(() => installWasm(modules)).toThrow(/no replacement for @evolu\/sqlite-wasm's sqlite3-extra\.js/);
  expect(read('@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm')).toBe('npm sqlite');
});

test('npm binaries a scanner already deleted are put back from the build', () => {
  rmSync(join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm'));
  installWasm(modules);
  expect(read('@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm')).toBe('debian sqlite');
});

test('every CI and release job installs npm dependencies over this run\'s build, and a release builds it fresh', () => {
  const workflow = (name: string) => readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), 'utf8');
  for (const name of ['ci.yml', 'release.yml']) {
    const text = workflow(name);
    const installs = text.match(/^ {6}- run: npm ci$/gm) ?? [];
    expect(installs.length, name).toBeGreaterThan(0);
    expect(text.match(/^ {6}- uses: \.\/\.github\/actions\/wasm\n {6}- run: npm ci$/gm)?.length, name).toBe(installs.length);
  }
  expect(workflow('release.yml')).toMatch(/uses: \.\/\.github\/workflows\/ci\.yml\n {4}with:\n(?: {6}.*\n)* {6}fresh-wasm: true\n/);
  expect(workflow('ci.yml')).toContain("if: ${{ !inputs.fresh-wasm }}");
});
