import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SCREENSHOT_INPUTS,
  formatLock,
  inputDigests,
  parseLock,
  staleInputs
} from '../../../scripts/screenshots.mjs';

let repo = '';
afterEach(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
  repo = '';
});

function git(...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
}

function commit(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
}

function freshRepo() {
  repo = mkdtempSync(join(tmpdir(), 'shots-lock-'));
  git('init', '-q');
  commit({
    'src/app.ts': 'one',
    'static/favicon.svg': '<svg/>',
    'static/icons/icon-notes-192.png': 'png',
    'site-screens/static/tour.webp': 'webp',
    'fastlane/metadata/android/en-US/images/featureGraphic.png': 'png',
    'tests/unrelated.test.ts': 'test'
  });
}

describe('screenshots.lock', () => {
  it('does not go stale when only the shots change', () => {
    freshRepo();
    const before = inputDigests(repo);
    commit({
      'site-screens/static/tour.webp': 'webp 2',
      'static/icons/icon-notes-192.png': 'png 2',
      'fastlane/metadata/android/en-US/images/featureGraphic.png': 'png 2'
    });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual([]);
  });

  it('does not go stale when a file outside the inputs changes', () => {
    freshRepo();
    const before = inputDigests(repo);
    commit({ 'tests/unrelated.test.ts': 'test 2', 'README.md': 'readme' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual([]);
  });

  it('reads only the catalogues the build compiles from messages/', () => {
    const { locales } = JSON.parse(readFileSync('project.inlang/settings.json', 'utf8')) as { locales: string[] };
    expect(SCREENSHOT_INPUTS.filter((input) => input.startsWith('messages')))
      .toEqual(locales.map((locale) => `messages/${locale}.json`));
    freshRepo();
    const before = inputDigests(repo);
    commit({ 'messages/glossary/de.tbx': '<martif/>', 'messages/de.json': '{}' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual([]);
    commit({ 'messages/pl.json': '{}' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual(['messages/pl.json']);
  });

  it('does not go stale on a dependency bump alone, so a Dependabot PR passes without a reshoot', () => {
    freshRepo();
    const before = inputDigests(repo);
    commit({ 'package.json': '{"devDependencies":{"svelte":"6"}}', 'package-lock.json': '{"lockfileVersion":3}' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual([]);
  });

  it('names the input that changed', () => {
    freshRepo();
    const before = inputDigests(repo);
    commit({ 'static/favicon.svg': '<svg id="b"/>' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual(['static']);
    commit({ 'src/app.ts': 'two' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual(['src', 'static']);
  });

  it('counts every input as stale without a lock, or with a lock missing a line', () => {
    freshRepo();
    const digests = inputDigests(repo);
    expect(staleInputs(null, digests)).toEqual(SCREENSHOT_INPUTS);
    const partial = new Map(parseLock(formatLock(digests)));
    partial.delete('src');
    expect(staleInputs(partial, digests)).toEqual(['src']);
  });
});

describe('the Checks workflow', () => {
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const jobs = Object.fromEntries(
    [...ci.split('\njobs:\n')[1].matchAll(/^  ([a-z][a-z0-9-]*):\n([\s\S]*?)(?=^  [a-z][a-z0-9-]*:\n|(?![\s\S]))/gm)].map((m) => [m[1], m[2]])
  );

  it('checks the lock before anything else', () => {
    expect(jobs.screenshots).toContain('node scripts/screenshots.mjs --check');
    expect(jobs.wasm).toMatch(/^    needs: screenshots$/m);
    for (const name of ['node', 'android', 'browser', 'guards', 'benchmark']) {
      expect(jobs[name], name).toMatch(/^    needs: \[screenshots, wasm, verified\]$/m);
    }
    expect(jobs.results).toMatch(/^    needs: \[screenshots, /m);
  });
});
