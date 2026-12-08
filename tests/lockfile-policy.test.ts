/* red-team D1: the lockfile is what `npm ci` installs, so it is the supply
   chain's pin. A dependency that gains an install script, or resolves from
   somewhere other than the npm registry, fails here for a human to review. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8')) as {
  lockfileVersion: number;
  packages: Record<string, { version?: string; resolved?: string; integrity?: string; hasInstallScript?: boolean; link?: boolean }>;
};
const entries = Object.entries(lock.packages).filter(([path]) => path !== '');

/** Reviewed 2026-12-08. esbuild and fsevents only fetch or verify their own
    platform binary; tesseract.js runs opencollective-postinstall, which
    prints a donation banner. */
const INSTALL_SCRIPT_ALLOWLIST = ['node_modules/esbuild@0.25.12', 'node_modules/fsevents@2.3.3', 'node_modules/tesseract.js@7.0.0'];

describe('red-team D1: lockfile policy', () => {
  it('is lockfile v3 with a real dependency tree', () => {
    expect(lock.lockfileVersion).toBe(3);
    expect(entries.length).toBeGreaterThan(200);
  });

  it('packages with install scripts are exactly the reviewed list', () => {
    const found = entries.filter(([, p]) => p.hasInstallScript).map(([path, p]) => `${path}@${p.version}`).sort();
    expect(found).toEqual(INSTALL_SCRIPT_ALLOWLIST);
  });

  it('every package resolves from https://registry.npmjs.org/ and carries an integrity hash', () => {
    const bad = entries.filter(([, p]) => !p.link).filter(([, p]) =>
      !p.resolved?.startsWith('https://registry.npmjs.org/') || !/^sha(256|384|512)-/.test(p.integrity ?? ''));
    expect(bad.map(([path]) => path)).toEqual([]);
  });

  it('no package is a link, git, file or tarball-URL dependency', () => {
    expect(entries.filter(([, p]) => p.link || /^(git|file|http:)/.test(p.resolved ?? '')).map(([path]) => path)).toEqual([]);
  });

  it('the project\'s own postinstall is the one vendored-asset script', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const hooks = Object.keys(pkg.scripts).filter((k) => /^(pre|post)?install$|^prepare$|^prepack$/.test(k)).sort();
    expect(hooks).toEqual(['postinstall']);
    expect(pkg.scripts.postinstall).toBe('node scripts/prepare-vendor-assets.mjs');
  });
});
