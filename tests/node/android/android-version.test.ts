import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { androidVersionCode, parseVersion, prereleaseRank, versionCodeFileProblem } from '../../../scripts/android-version.mjs';

describe('android-version', () => {
  it('parses semver values with and without prerelease tags', () => {
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: null });
    expect(parseVersion('1.2.3-beta.2')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: 'beta.2' });
  });

  it('ranks a final release above prereleases of the same x.y.z', () => {
    expect(prereleaseRank(null)).toBeGreaterThan(prereleaseRank('rc.1'));
    expect(prereleaseRank('rc.1')).toBeGreaterThan(prereleaseRank('beta.9'));
    expect(prereleaseRank('beta.1')).toBeGreaterThan(prereleaseRank('alpha.9'));
  });

  it('maps semver to a monotonic Android versionCode', () => {
    const beta = androidVersionCode('1.2.3-beta.1');
    const release = androidVersionCode('1.2.3');
    const next = androidVersionCode('1.2.4-alpha.1');

    expect(beta).toBeLessThan(release);
    expect(release).toBeLessThan(next);
  });

  it('refuses a non-semver input', () => {
    expect(() => androidVersionCode('nightly')).toThrow(/semantic version/i);
  });
});

describe('the tracked versionCode', () => {
  const withFile = (contents: string | null, check: (path: string) => void) => {
    const root = mkdtempSync(join(tmpdir(), 'version-code-'));
    const path = join(root, 'version-code.txt');
    if (contents !== null) writeFileSync(path, contents);
    try { check(path); } finally { rmSync(root, { recursive: true, force: true }); }
  };

  it('passes when the file holds the version\'s code and nothing else', () => {
    withFile('1003000999\n', path => expect(versionCodeFileProblem('1.3.0', path)).toBeNull());
  });

  it('names both numbers when the file was not bumped', () => {
    withFile('1003000999\n', path => expect(versionCodeFileProblem('1.4.0', path))
      .toMatch(/1003000999.*1004000999/));
  });

  it('asks nothing of a prerelease, whose tags F-Droid never reads', () => {
    withFile('1003000999\n', path => expect(versionCodeFileProblem('1.4.0-alpha.1', path)).toBeNull());
    withFile(null, path => expect(versionCodeFileProblem('1.4.0-rc.2', path)).toBeNull());
  });

  it('refuses a missing file or one with more than the number', () => {
    withFile(null, path => expect(versionCodeFileProblem('1.3.0', path)).toMatch(/1003000999/));
    withFile('versionCode=1003000999\n', path => expect(versionCodeFileProblem('1.3.0', path)).toMatch(/1003000999/));
  });

  it('fails the command line with --check-file when the file disagrees', () => {
    withFile('1003000999\n', path => {
      const script = fileURLToPath(new URL('../../../scripts/android-version.mjs', import.meta.url));
      const run = (version: string) => spawnSync(process.execPath, [script, version, '--check-file', path], { encoding: 'utf8' });
      expect(run('1.3.0').status).toBe(0);
      const wrong = run('1.4.0');
      expect(wrong.status).toBe(1);
      expect(wrong.stdout).toBe('');
      expect(wrong.stderr).toMatch(/1004000999/);
      for (const args of [['--check-file'], ['--check-file', '--json']]) {
        const missing = spawnSync(process.execPath, [script, '1.3.0', ...args], { encoding: 'utf8' });
        expect(missing.status).toBe(1);
        expect(missing.stderr).toContain('--check-file needs a path');
      }
    });
  });

  // F-Droid's update check reads this file in each stable tag, and skips
  // prerelease tags, so the committed number is always a stable release's.
  it('holds a stable release\'s code in the repository, by its shape alone', () => {
    const code = readFileSync(new URL('../../../android/version-code.txt', import.meta.url), 'utf8');
    expect(code).toMatch(/^\d+999\n$/);
  });
});
