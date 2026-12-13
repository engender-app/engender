/* `node scripts/wasm.mjs fetch` installs the release's WebAssembly build in
   place of the half-hour source build. It must install only bytes the release
   workflow attested, and release and CI must never run on them. Nothing here
   reaches the network: the download is a copy from a directory laid out like
   a release, and the attestation check is an SSH signature made with a key
   generated for the test. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { assertNotFetched, hasVerifiedBuild, installWasm, wasmAssetName } from '../../../scripts/wasm.mjs';
import { attestWithGh, fetchWasm, releaseUrl } from '../../../scripts/wasm-fetch.mjs';

let root: string;
let release: string;
let cache: string;
let signers: string;
let key: string;

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A release's wasm asset and SHA256SUMS, plus the signature the test trusts. */
function stageRelease(files: Record<string, string>) {
  const build = join(root, 'staged-build');
  rmSync(build, { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) write(join(build, name), text);
  const sums = Object.entries(files).map(([name, text]) => `${createHash('sha256').update(text).digest('hex')}  ${name}`);
  writeFileSync(join(build, 'SHA256SUMS'), `${sums.join('\n')}\n`);
  const asset = join(release, wasmAssetName());
  rmSync(release, { recursive: true, force: true });
  mkdirSync(release, { recursive: true });
  execFileSync('bash', [new URL('../../../scripts/pack-bundle.sh', import.meta.url).pathname, build, asset]);
  writeFileSync(join(release, 'SHA256SUMS'), `${sha256(asset)}  ${wasmAssetName()}\n`);
  sign(asset);
}

/** Stands in for the workflow's attestation: a signature over the asset's bytes. */
function sign(asset: string) {
  rmSync(`${asset}.sig`, { force: true });
  execFileSync('ssh-keygen', ['-Y', 'sign', '-f', key, '-n', 'engender-wasm', asset], { stdio: 'ignore' });
  copyFileSync(`${asset}.sig`, join(release, 'asset.sig'));
  rmSync(`${asset}.sig`);
}

const options = () => ({
  dir: cache,
  base: 'https://github.com/engender-app/engender/releases/latest/download',
  download: async (url: string, to: string) => {
    const name = url.split('/').pop() as string;
    if (!existsSync(join(release, name))) throw new Error(`404 ${url}`);
    copyFileSync(join(release, name), to);
  },
  verify: (asset: string) => {
    const bytes = readFileSync(asset);
    execFileSync('ssh-keygen', ['-Y', 'verify', '-f', signers, '-I', 'test', '-n', 'engender-wasm', '-s', join(release, 'asset.sig')], { input: bytes, stdio: ['pipe', 'ignore', 'ignore'] });
  },
});

const FILES = {
  'sqlite3/sqlite3.wasm': 'released sqlite',
  'tesseract-core.wasm.js': 'released tesseract',
  'openjpeg.js': 'released openjpeg',
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wasm-fetch-'));
  release = join(root, 'release');
  cache = join(root, 'cache', 'abc');
  key = join(root, 'key');
  signers = join(root, 'signers');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
  writeFileSync(signers, `test ${readFileSync(`${key}.pub`, 'utf8')}`);
  stageRelease(FILES);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

test('a signed release asset installs into the cache the build expects, marked as fetched', async () => {
  await fetchWasm(options());
  expect(hasVerifiedBuild(cache)).toBe(true);
  expect(readFileSync(join(cache, 'sqlite3/sqlite3.wasm'), 'utf8')).toBe('released sqlite');
  expect(readFileSync(join(cache, 'FETCHED'), 'utf8')).toContain(sha256(join(release, wasmAssetName())));
  expect(readdirSync(join(root, 'cache'))).toEqual(['abc']);
});

test('a download with one byte flipped is refused and leaves no cache', async () => {
  const asset = join(release, wasmAssetName());
  const bytes = readFileSync(asset);
  bytes[bytes.length >> 1] ^= 1;
  writeFileSync(asset, bytes);
  await expect(fetchWasm(options())).rejects.toThrow(/does not match the release's SHA256SUMS/);
  expect(existsSync(cache)).toBe(false);
  expect(readdirSync(join(root, 'cache'))).toEqual([]);
});

test('a swapped asset with matching checksums is refused by the signature', async () => {
  const asset = join(release, wasmAssetName());
  const bytes = readFileSync(asset);
  bytes[bytes.length >> 1] ^= 1;
  writeFileSync(asset, bytes);
  writeFileSync(join(release, 'SHA256SUMS'), `${sha256(asset)}  ${wasmAssetName()}\n`);
  await expect(fetchWasm(options())).rejects.toThrow();
  expect(existsSync(cache)).toBe(false);
});

test('a signed asset whose own checksums do not match its files is refused', async () => {
  stageRelease(FILES);
  const build = join(root, 'staged-build');
  writeFileSync(join(build, 'openjpeg.js'), 'edited after the sums were written');
  execFileSync('bash', [new URL('../../../scripts/pack-bundle.sh', import.meta.url).pathname, build, join(release, wasmAssetName())]);
  writeFileSync(join(release, 'SHA256SUMS'), `${sha256(join(release, wasmAssetName()))}  ${wasmAssetName()}\n`);
  sign(join(release, wasmAssetName()));
  await expect(fetchWasm(options())).rejects.toThrow(/changed: openjpeg\.js/);
  expect(existsSync(cache)).toBe(false);
});

test('a release without this checkout\'s build says so and points at the source build', async () => {
  rmSync(join(release, wasmAssetName()));
  await expect(fetchWasm(options())).rejects.toThrow(/node scripts\/wasm\.mjs build/);
});

test('an existing build is left alone', async () => {
  await fetchWasm(options());
  writeFileSync(join(release, wasmAssetName()), 'garbage');
  await fetchWasm(options());
  expect(hasVerifiedBuild(cache)).toBe(true);
});

test('downloads come from the project\'s GitHub release, or a loopback mirror for a local trial', () => {
  expect(releaseUrl({})).toBe('https://github.com/engender-app/engender/releases/latest/download');
  expect(releaseUrl({ release: '1.4.0' })).toBe('https://github.com/engender-app/engender/releases/download/v1.4.0');
  expect(releaseUrl({ mirror: 'http://127.0.0.1:9000/r' })).toBe('http://127.0.0.1:9000/r');
  expect(() => releaseUrl({ mirror: 'https://example.com/r' })).toThrow(/loopback/);
  expect(() => releaseUrl({ release: '1.4.0/../../x' })).toThrow(/version/);
});

test('the default verifier asks gh to check the release workflow\'s attestation', () => {
  const bin = join(root, 'bin');
  const log = join(root, 'gh.log');
  write(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> ${log}\nexit \${FAKE_GH_EXIT:-0}\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  attestWithGh('/x/asset.tar.gz', env);
  expect(readFileSync(log, 'utf8').trim()).toBe('attestation verify /x/asset.tar.gz --repo engender-app/engender --signer-workflow engender-app/engender/.github/workflows/release.yml');
  attestWithGh('/x/asset.tar.gz', env, 'v1.4.0');
  expect(readFileSync(log, 'utf8')).toContain('--source-ref refs/tags/v1.4.0');
  expect(() => attestWithGh('/x/asset.tar.gz', { ...env, FAKE_GH_EXIT: '1' })).toThrow(/attestation/);
  expect(() => attestWithGh('/x/asset.tar.gz', { ...env, PATH: bin.replace('bin', 'none') })).toThrow(/gh/);
});

test('a fetched build is refused in CI and in a release package, a built one is not', async () => {
  const modules = join(root, 'node_modules');
  for (const [name, version] of [['@evolu/sqlite-wasm', '2.2.4'], ['tesseract.js-core', '7.0.0'], ['pdfjs-dist', '4.10.38'], ['hash-wasm', '4.12.0']]) {
    write(join(modules, name, 'package.json'), JSON.stringify({ version }));
  }
  process.env.ENGENDER_WASM_DIR = cache;
  try {
    await fetchWasm(options());
    const ci = process.env.CI;
    process.env.CI = 'true';
    expect(() => installWasm(modules)).toThrow(/fetched from a release.*CI and releases/s);
    delete process.env.CI;
    if (ci !== undefined) process.env.CI = ci;
  } finally {
    delete process.env.ENGENDER_WASM_DIR;
  }
  writeFileSync(join(modules, '.engender-wasm-source'), 'fetched\n');
  expect(() => assertNotFetched(modules)).toThrow(/fetched/);
  rmSync(join(modules, '.engender-wasm-source'));
  expect(() => assertNotFetched(modules)).toThrow(/not marked as built/);
  writeFileSync(join(modules, '.engender-wasm-source'), 'built\n');
  expect(() => assertNotFetched(modules)).not.toThrow();
});

test('the release workflow packs the wasm build, covers it by the checksums and attests it', () => {
  const text = readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8');
  expect(text).toMatch(/node scripts\/wasm\.mjs pack dist\/release/);
  expect(text).toMatch(/subject-path: \|(?:\n {12}.*)*\n {12}dist\/release\/engender-wasm-\*\.tar\.gz/);
});

test('building replaces a fetched build instead of keeping it', async () => {
  await fetchWasm(options());
  expect(existsSync(join(cache, 'FETCHED'))).toBe(true);
  const { spawnSync } = await import('node:child_process');
  // No container runtime on PATH: build gets as far as refusing to run one,
  // which it only does once it has decided the fetched build is not enough.
  const run = spawnSync('node', [new URL('../../../scripts/wasm.mjs', import.meta.url).pathname, 'build'], { env: { ...process.env, ENGENDER_WASM_DIR: cache, PATH: dirname(process.execPath) }, encoding: 'utf8' });
  expect(run.stderr).toMatch(/needs podman or docker/);
});

test('a release asset holding a symlink is refused', async () => {
  const build = join(root, 'staged-build');
  execFileSync('ln', ['-s', '/etc/passwd', join(build, 'link')]);
  execFileSync('bash', [new URL('../../../scripts/pack-bundle.sh', import.meta.url).pathname, build, join(release, wasmAssetName())]);
  writeFileSync(join(release, 'SHA256SUMS'), `${sha256(join(release, wasmAssetName()))}  ${wasmAssetName()}\n`);
  sign(join(release, wasmAssetName()));
  await expect(fetchWasm(options())).rejects.toThrow(/not a file or directory/);
  expect(existsSync(cache)).toBe(false);
});
