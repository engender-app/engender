/* scripts/wasm.mjs puts the from-source WebAssembly build over the files npm
   installed. A wrong or partial install would ship npm's binaries, which
   F-Droid cannot rebuild, so every way it could go quietly wrong has to fail. */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { installWasm, spliceHashWasm, spliceOpenJpeg } from '../../../scripts/wasm.mjs';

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

const blob = (suffix: string, name: string, data: string, hash: string) =>
  `var name${suffix} = "${name}";\nvar data${suffix} = "${data}";\nvar hash${suffix} = "${hash}";\nvar wasmJson${suffix} = {};`;
const HASH_WASM = ['/* hash-wasm */', blob('$1', 'argon2', 'bnBt', '00000000'), blob('', 'sha256', 'bnBt', '00000000'), 'export { argon2id };'].join('\n');
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 8);

test('the hash-wasm splice swaps each module and its hash and repeats to the same bytes', () => {
  const built = new Map([['argon2', Buffer.from('debian argon2')], ['sha256', Buffer.from('debian sha256')]]);
  const once = spliceHashWasm(HASH_WASM, built);
  expect(once).toBe(['/* hash-wasm */',
    blob('$1', 'argon2', Buffer.from('debian argon2').toString('base64'), sha1('debian argon2')),
    blob('', 'sha256', Buffer.from('debian sha256').toString('base64'), sha1('debian sha256')),
    'export { argon2id };'].join('\n'));
  expect(spliceHashWasm(once, built)).toBe(once);
});

test('the hash-wasm splice refuses a dist whose modules are not the ones built', () => {
  const both = new Map([['argon2', Buffer.from('a')], ['sha256', Buffer.from('b')]]);
  expect(() => spliceHashWasm('const nothing = 0;', both)).toThrow(/shape/);
  expect(() => spliceHashWasm(HASH_WASM, new Map([['argon2', Buffer.from('a')]]))).toThrow(/shape/);
  expect(() => spliceHashWasm(HASH_WASM, new Map([...both, ['md5', Buffer.from('c')]]))).toThrow(/shape/);
  expect(() => spliceHashWasm(HASH_WASM.replace('"sha256"', '"argon2"'), both)).toThrow(/shape/);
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
  for (const [name, version] of [['@evolu/sqlite-wasm', '2.2.4'], ['tesseract.js-core', '7.0.0'], ['pdfjs-dist', '4.10.38'], ['hash-wasm', '4.13.0']]) {
    write(join(modules, name, 'package.json'), JSON.stringify({ version }));
  }
  write(join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm'), 'npm sqlite');
  write(join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.mjs'), 'npm glue');
  write(join(modules, 'tesseract.js-core/tesseract-core.wasm.js'), 'npm tesseract');
  write(join(modules, 'pdfjs-dist/legacy/build/pdf.worker.mjs'), WORKER);
  write(join(modules, 'hash-wasm/dist/index.esm.js'), HASH_WASM);
  const files: Record<string, string> = {
    'sqlite3/sqlite3.wasm': 'debian sqlite',
    'sqlite3/sqlite3.mjs': 'debian glue',
    'tesseract-core.wasm.js': 'debian tesseract',
    'openjpeg.js': OPENJPEG,
    'hash-wasm/argon2.wasm': 'debian argon2',
    'hash-wasm/sha256.wasm': 'debian sha256',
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

test('the build replaces every module', () => {
  installWasm(modules);
  expect(read('@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm')).toBe('debian sqlite');
  expect(read('@evolu/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.mjs')).toBe('debian glue');
  expect(read('tesseract.js-core/tesseract-core.wasm.js')).toBe('debian tesseract');
  expect(read('pdfjs-dist/legacy/build/pdf.worker.mjs')).toContain('return "debian"');
  expect(read('hash-wasm/dist/index.esm.js')).toContain(`var data$1 = "${Buffer.from('debian argon2').toString('base64')}";`);
  expect(read('hash-wasm/dist/index.esm.js')).toContain(`var data = "${Buffer.from('debian sha256').toString('base64')}";`);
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
    const overRunsBuild = text.match(/^ {6}- uses: \.\/\.github\/actions\/wasm\n {6}- run: npm ci$/gm)?.length ?? 0;
    // The exceptions: release.yml's rebuild-web and rebuild-android share
    // nothing with the other jobs, so each builds its own WebAssembly from
    // source just before.
    const ownFreshBuild = text.match(/^ {6}- name: Build WebAssembly from source\n {8}run: \|\n(?: {10}.*\n)* {10}ENGENDER_WASM_DIR="\$RUNNER_TEMP\/wasm" node scripts\/wasm\.mjs build\n {6}- run: npm ci$/gm)?.length ?? 0;
    expect(ownFreshBuild, name).toBe(name === 'release.yml' ? 2 : 0);
    expect(overRunsBuild + ownFreshBuild, name).toBe(installs.length);
  }
  expect(workflow('release.yml')).toMatch(/uses: \.\/\.github\/workflows\/ci\.yml\n {4}with:\n(?: {6}.*\n)* {6}fresh-wasm: true\n/);
  expect(workflow('ci.yml')).toContain("if: ${{ !inputs.fresh-wasm }}");
});
