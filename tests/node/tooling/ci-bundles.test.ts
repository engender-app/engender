import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLES, unpackBundle } from '../../../scripts/bundle.mjs';
import { runBrowserChecks, selectChecks } from '../../../scripts/run-browser-checks.mjs';
import { CI_CHECKS } from '../../../scripts/run-ci-checks.mjs';
import { zoneSensitiveSources, zoneSensitiveTests } from '../../../scripts/run-zone-tests.mjs';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const workflow = read('.github/workflows/ci.yml');
const jobs = Object.fromEntries(
  [...workflow.split('\njobs:\n')[1].matchAll(/^  ([a-z][a-z0-9-]*):\n([\s\S]*?)(?=^  [a-z][a-z0-9-]*:\n|(?![\s\S]))/gm)].map((m) => [m[1], m[2]])
);

describe('the bundles every job shares', () => {
  it('builds exactly the bundles the jobs ask for, once each', () => {
    const built = jobs.builds.match(/bundle: \[([^\]]+)\]/)![1].split(',').map((name) => name.trim());
    expect(built.sort()).toEqual(Object.keys(BUNDLES).sort());
    const asked = [...workflow.matchAll(/^ +bundle: ([a-z-]+)$/gm)].map((m) => m[1]).filter((name) => name !== undefined);
    for (const name of asked) expect(built, name).toContain(name);
  });

  it('keeps no job building for itself', () => {
    const outside = Object.entries(jobs).filter(([name, body]) => name !== 'builds' && /npm run build(\s|$)/m.test(body));
    expect(outside.map(([name]) => name)).toEqual([]);
    expect(jobs.builds).toContain('node scripts/bundle.mjs pack ${{ matrix.bundle }}');
  });

  it('gives the guard runner the same settings for the bundles it names', () => {
    const source = read('tests/run-guards.mjs');
    const table = source.slice(source.indexOf('const BUILD_ENV = {'), source.indexOf('};', source.indexOf('const BUILD_ENV = {')));
    for (const name of ['demo', 'public-demo', 'production'] as const) {
      const line = table.split('\n').find((l) => l.trim().startsWith(name === 'demo' || name === 'production' ? `${name}:` : `'${name}':`))!;
      const fromTable = Object.fromEntries([...line.matchAll(/(\w+): '([^']*)'/g)].filter((m) => m[1] !== name).map((m) => [m[1], m[2]]));
      expect(BUNDLES[name], name).toEqual(fromTable);
    }
  });

  it('puts a packed bundle back in place over whatever build/ held', () => {
    const home = mkdtempSync(join(tmpdir(), 'bundle-'));
    const previous = process.cwd();
    try {
      mkdirSync(join(home, 'build'), { recursive: true });
      mkdirSync(join(home, '.svelte-kit'), { recursive: true });
      writeFileSync(join(home, 'build/index.html'), 'packed');
      writeFileSync(join(home, '.svelte-kit/locale-graphs.json'), '{"packed":true}');
      execFileSync('tar', ['-czf', join(home, 'demo.tgz'), 'build', '.svelte-kit'], { cwd: home });
      writeFileSync(join(home, 'build/index.html'), 'stale');
      writeFileSync(join(home, 'build/leftover.js'), 'stale');
      writeFileSync(join(home, '.svelte-kit/stale-output.json'), 'stale');
      process.chdir(home);
      unpackBundle(join(home, 'demo.tgz'));
      expect(readFileSync(join(home, 'build/index.html'), 'utf8')).toBe('packed');
      expect(existsSync(join(home, 'build/leftover.js'))).toBe(false);
      expect(existsSync(join(home, '.svelte-kit/stale-output.json'))).toBe(false);
      expect(readFileSync(join(home, '.svelte-kit/locale-graphs.json'), 'utf8')).toBe('{"packed":true}');
    } finally {
      process.chdir(previous);
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('leaves a job that used an archive with the catalogues compiled and SvelteKit synced, as a build does', () => {
    const source = read('scripts/bundle.mjs');
    const use = source.slice(source.indexOf('export function useBundle'));
    expect(use).toContain("run('node', ['scripts/paraglide.mjs'])");
    expect(use).toContain("run('npx', ['svelte-kit', 'sync'])");
    expect(use.indexOf('unpackBundle(')).toBeLessThan(use.indexOf('scripts/paraglide.mjs'));
  });

  it('refuses a bundle it does not know', () => {
    const result = spawnSync(process.execPath, ['scripts/bundle.mjs', 'use', 'nope'], { cwd: new URL('.', root), encoding: 'utf8', env: { ...process.env, ENGENDER_BUNDLES: '' } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Unknown bundle "nope"');
  });
});

describe('the short browser checks', () => {
  const roster = JSON.parse(read('tests/browser-checks.json')) as { name: string, entry: string, seconds: number }[];

  it('names every check once and points at a file that exists', () => {
    expect(new Set(roster.map((check) => check.name)).size).toBe(roster.length);
    for (const check of roster) expect(existsSync(new URL(check.entry, root)), check.entry).toBe(true);
  });

  it('keeps every check the old one-job-each matrix ran', () => {
    expect(roster.map((check) => check.name).sort()).toEqual([
      'credential-change', 'hosting', 'installed-ocr', 'installed-pwa', 'journal-history', 'language-confirm', 'late-dose',
      'onboarding-language', 'photo-selection', 'protection-change', 'restore-commit', 'secret-reveal', 'settings-search',
      'stalled-reopen', 'update-handover'
    ]);
  });

  it('puts every check in exactly one shard, balanced by seconds', () => {
    const shards = ['1/2', '2/2'].map((shard) => selectChecks(roster, shard));
    expect(shards.flat().map((check) => check.name).sort()).toEqual(roster.map((check) => check.name).sort());
    const totals = shards.map((shard) => shard.reduce((sum, check) => sum + check.seconds, 0));
    expect(Math.abs(totals[0] - totals[1])).toBeLessThanOrEqual(Math.max(...roster.map((check) => check.seconds)));
  });

  it('matches the shards the workflow runs', () => {
    const shards = [...jobs.browser.matchAll(/entry: scripts\/run-browser-checks\.mjs\n\s+args: --shard (\d+\/\d+)/g)].map((m) => m[1]);
    expect(shards).toEqual(['1/2', '2/2']);
    expect(() => selectChecks(roster, '3/2')).toThrow(/Invalid shard/);
  });

  it('leaves one ledger record per check: the shard writes them itself, every other entry goes through ledger-run', () => {
    expect(read('scripts/run-browser-checks.mjs')).toContain('writeLedger(');
    const entries = jobs.browser.split('\n          - name: ').slice(1);
    for (const entry of entries) {
      const self = /ledger: self/.test(entry);
      expect(self, entry.split('\n')[0]).toBe(entry.includes('entry: scripts/run-browser-checks.mjs'));
    }
    expect(jobs.browser).toContain('node scripts/ledger-run.mjs ${{ matrix.name }} node ${{ matrix.entry }}');
  });

  it('runs the rest of a shard after one check fails and reports each outcome by name', async () => {
    const logDirectory = mkdtempSync(join(tmpdir(), 'browser-checks-'));
    try {
      const ran: string[] = [];
      const output: string[] = [];
      const checks = [{ name: 'a', entry: 'a.mjs', seconds: 1 }, { name: 'b', entry: 'b.mjs', seconds: 1 }, { name: 'c', entry: 'c.mjs', seconds: 1 }];
      const results = await runBrowserChecks(checks, {
        logDirectory, log: (line: string) => output.push(line),
        run: async (_command: string, args: string[]) => { ran.push(args[0]); return args[0] === 'b.mjs' ? 1 : 0; }
      });
      expect(ran).toEqual(['a.mjs', 'b.mjs', 'c.mjs']);
      expect(results.map((row) => row.passed)).toEqual([true, false, true]);
      expect(output.join('\n')).toMatch(/FAIL b \| \d+\.\d{2}s \| exit 1/);
      expect(output.join('\n')).toContain('1 failed, 2 passed');
    } finally {
      rmSync(logDirectory, { recursive: true, force: true });
    }
  });
});

describe('the Europe/Warsaw pass', () => {
  it('reaches the files that read the clock or format a date, and not the rest', () => {
    const sources = zoneSensitiveSources();
    expect(sources).toContain('src/lib/data/dates.ts');
    expect(sources.some((file) => file.endsWith('.test.ts'))).toBe(false);
    expect(sources).not.toContain('src/lib/data/arrays.ts');
  });

  it('selects the zone test and every test that itself reads the clock', () => {
    const selected = zoneSensitiveTests();
    expect(selected).toContain('tests/node/journal/day-format-zone.test.ts');
    const clockTests = zoneSensitiveTests(['tests'], []).filter((file) => /Date\(|Date\.now/.test(readFileSync(file, 'utf8')));
    for (const file of clockTests) expect(selected, file).toContain(file);
  });

  it('adds the tests that import such a file, through any depth of imports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zone-'));
    const previous = process.cwd();
    try {
      mkdirSync(join(dir, 'src/lib'), { recursive: true });
      writeFileSync(join(dir, 'src/lib/clock.ts'), 'export const now = () => new Date();');
      writeFileSync(join(dir, 'src/lib/middle.ts'), "import { now } from './clock';\nexport const m = now;");
      writeFileSync(join(dir, 'src/lib/top.ts'), "import { m } from '#lib/middle';\nexport const t = m;");
      writeFileSync(join(dir, 'src/lib/pure.ts'), 'export const pure = 1;');
      writeFileSync(join(dir, 'src/deep.test.ts'), "import { t } from './lib/top';");
      writeFileSync(join(dir, 'src/pure.test.ts'), "import { pure } from './lib/pure';");
      writeFileSync(join(dir, 'src/own.test.ts'), 'Date.now();');
      process.chdir(dir);
      expect(zoneSensitiveTests(['src'], zoneSensitiveSources(['src']))).toEqual(['src/deep.test.ts', 'src/own.test.ts']);
    } finally {
      process.chdir(previous);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs on the Warsaw check and the UTC check still runs everything', () => {
    const checks = CI_CHECKS.node;
    expect(checks.find((check) => check.id === 'node')?.args).toEqual(['test', '--', '--maxWorkers=2']);
    expect(checks.find((check) => check.id === 'node-warsaw')).toMatchObject({ args: ['scripts/run-zone-tests.mjs'], env: { TZ: 'Europe/Warsaw' } });
  });
});
