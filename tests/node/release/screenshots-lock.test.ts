import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

  it('reads only the English and Polish catalogues, the languages the shots are taken in', () => {
    expect(SCREENSHOT_INPUTS.filter((input) => input.startsWith('messages'))).toEqual(['messages/en.json', 'messages/pl.json']);
    freshRepo();
    const before = inputDigests(repo);
    commit({ 'messages/glossary/de.tbx': '<martif/>', 'messages/de.json': '{}' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual([]);
    commit({ 'messages/pl.json': '{}' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual(['messages/pl.json']);
  });

  it('does not go stale when a pack gains a language the shots are not taken in', () => {
    freshRepo();
    const before = inputDigests(repo);
    commit({ 'src/lib/data/packs/pl/fr.json': '{}', 'src/lib/data/packs/pl/zh_Hans.json': '{}' });
    expect(staleInputs(parseLock(formatLock(before)), inputDigests(repo))).toEqual([]);
    for (const name of ['pl.json', 'en.json', 'pack.json']) {
      const previous = inputDigests(repo);
      commit({ [`src/lib/data/packs/pl/${name}`]: '{}' });
      expect(staleInputs(parseLock(formatLock(previous)), inputDigests(repo)), name).toEqual(['src']);
    }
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

describe('node scripts/screenshots.mjs --check', () => {
  const script = fileURLToPath(new URL('../../../scripts/screenshots.mjs', import.meta.url));

  /** A repo whose lock was written, then one catalogue string changed. */
  function staleRepo() {
    freshRepo();
    commit({ 'messages/en.json': '{"a":"one"}' });
    writeFileSync(join(repo, 'screenshots.lock'), formatLock(inputDigests(repo)));
    commit({});
    commit({ 'messages/en.json': '{"a":"two"}' });
  }

  /** Runs the check with the event context CI passes in and nothing else of the runner's env. */
  function runCheck(env: Record<string, string>) {
    const summary = `${repo}-summary.md`;
    const run = spawnSync('node', [script, '--check'], {
      cwd: repo,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', GITHUB_REPOSITORY: 'engender-app/engender', GITHUB_STEP_SUMMARY: summary, ...env }
    });
    let summaryText = '';
    try {
      summaryText = readFileSync(summary, 'utf8');
      rmSync(summary);
    } catch {
      /* no summary written */
    }
    return { status: run.status, out: run.stdout + run.stderr, summary: summaryText };
  }

  it('passes when the shots are fresh', () => {
    freshRepo();
    writeFileSync(join(repo, 'screenshots.lock'), formatLock(inputDigests(repo)));
    expect(runCheck({ GITHUB_EVENT_NAME: 'push' }).status).toBe(0);
  });

  it('warns and passes on a pull request from a fork', () => {
    staleRepo();
    const run = runCheck({ GITHUB_EVENT_NAME: 'pull_request', PR_HEAD_REPO: 'someone/engender' });
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^::warning .*::/m);
    expect(run.out).toContain('messages/en.json');
    expect(run.summary).toContain('messages/en.json');
  });

  it('fails on a pull request from this repository', () => {
    staleRepo();
    expect(runCheck({ GITHUB_EVENT_NAME: 'pull_request', PR_HEAD_REPO: 'engender-app/engender' }).status).toBe(1);
  });

  it('fails on a push to main', () => {
    staleRepo();
    expect(runCheck({ GITHUB_EVENT_NAME: 'push' }).status).toBe(1);
  });

  it('fails on a release, which runs the check as a called workflow', () => {
    staleRepo();
    for (const event of ['workflow_dispatch', 'release']) {
      expect(runCheck({ GITHUB_EVENT_NAME: event }).status, event).toBe(1);
    }
  });

  /** A repo whose lock was written, then one commit (the merge commit CI checks out on a
      pull request) that changes these files. */
  function changedRepo(files: Record<string, string>) {
    freshRepo();
    writeFileSync(join(repo, 'screenshots.lock'), formatLock(inputDigests(repo)));
    commit({});
    commit(files);
  }
  const pack = { GITHUB_EVENT_NAME: 'pull_request', PR_HEAD_REPO: 'engender-app/engender', PR_HEAD_REF: 'pack/fr-issue-60' };

  it('warns and passes on a pack pull request that changes only pack files', () => {
    changedRepo({ 'src/lib/data/packs/fr/pack.json': '{}', 'src/lib/data/packs/fr/fr.json': '{}' });
    const run = runCheck(pack);
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^::warning .*::/m);
    expect(run.summary).toContain('src');
  });

  it('fails on a pack pull request that also changes a file outside the packs', () => {
    changedRepo({ 'src/lib/data/packs/fr/fr.json': '{}', 'src/app.ts': 'two' });
    expect(runCheck(pack).status).toBe(1);
  });

  it('fails on a pull request that changes only pack files from a branch that is not a pack branch', () => {
    changedRepo({ 'src/lib/data/packs/fr/pack.json': '{}' });
    expect(runCheck({ ...pack, PR_HEAD_REF: 'fr-steps' }).status).toBe(1);
  });

  const weblate = { ...pack, PR_HEAD_REF: 'weblate-engender-app' };

  it('warns and passes on a Weblate pull request that changes only translations', () => {
    changedRepo({ 'src/lib/data/packs/pl/fr.json': '{}', 'messages/pl.json': '{}', 'messages/zh-Hans.json': '{}', 'messages/glossary/zh_Hans.tbx': '<martif/>' });
    const run = runCheck(weblate);
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^::warning .*::/m);
  });

  it('fails on a Weblate pull request that changes the English source, a pack structure or code', () => {
    for (const file of ['messages/en.json', 'src/lib/data/packs/pl/pack.json', 'src/app.ts']) {
      changedRepo({ 'messages/pl.json': '{}', [file]: '{"a":1}' });
      expect(runCheck(weblate).status, file).toBe(1);
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('fails on a translation change from a branch Weblate does not push to', () => {
    changedRepo({ 'messages/pl.json': '{}' });
    expect(runCheck({ ...weblate, PR_HEAD_REF: 'fix-polish' }).status).toBe(1);
  });

  it('fails when the pull request names no head repository', () => {
    staleRepo();
    expect(runCheck({ GITHUB_EVENT_NAME: 'pull_request' }).status).toBe(1);
  });

  it('fails off CI, where there is no event', () => {
    staleRepo();
    expect(runCheck({}).status).toBe(1);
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
    expect(jobs.builds).toMatch(/^    needs: \[screenshots, wasm, verified\]$/m);
    for (const name of ['node', 'android', 'browser', 'guards']) {
      expect(jobs[name], name).toMatch(/^    needs: \[screenshots, wasm, verified, builds\]$/m);
    }
    expect(jobs.benchmark).toMatch(/^    needs: \[screenshots, wasm, verified\]$/m);
    expect(jobs.results).toMatch(/^    needs: \[screenshots, /m);
  });

  it('runs only the build and the node job on a Weblate translation pull request', () => {
    expect(jobs.verified).toContain('node scripts/translation-pull-request.mjs');
    expect(jobs.verified).toMatch(/^          fetch-depth: 2$/m);
    const skipped = Object.keys(jobs).filter((name) => jobs[name].includes("needs.verified.outputs.translations != 'true'\n    runs-on"));
    expect(skipped).toEqual(['android', 'browser', 'guards', 'benchmark', 'webkit', 'firefox']);
    expect(jobs.results).toContain("const SKIPPED_FOR_TRANSLATIONS = ['android', 'browser', 'guards', 'benchmark', 'webkit'];");
  });

  it('records no verified tree for a run that skipped tiers, so the push to main runs them', () => {
    const records = jobs.results.match(/^      - if: .*$/gm) ?? [];
    expect(records).toHaveLength(2);
    for (const condition of records) expect(condition).toContain("needs.verified.outputs.translations != 'true'");
  });

  it('hands the check the pull request head repository, so a fork can be told from this repo', () => {
    expect(jobs.screenshots).toContain('PR_HEAD_REPO: ${{ github.event.pull_request.head.repo.full_name }}');
  });

  it('hands the check the head branch and the parent of the merge commit, so a pack pull request can be told apart', () => {
    expect(jobs.screenshots).toContain('PR_HEAD_REF: ${{ github.head_ref }}');
    expect(jobs.screenshots).toMatch(/^          fetch-depth: 2$/m);
  });
});
