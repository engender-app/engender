import { spawnSync } from 'node:child_process';
import { copyFileSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { execute } from '../../../scripts/check-process.mjs';
import { GUARD_ATTEMPT_TIMEOUT_MS, listGuards, runGuards, selectGuard, selectGuards } from '../../run-guards.mjs';

describe('guard runner', () => {
  const guards = [
    { name: 'first', tier: 'dev', holds: 'first invariant' },
    { name: 'second', tier: 'dev', holds: 'second invariant' },
    { name: 'third', tier: 'dev', holds: 'third invariant' }
  ];

  it('selects one guard by name in either tier and names the roster for an unknown one', () => {
    const roster = [...guards, { name: 'shot', tier: 'built', build: 'production', holds: 'a built invariant' }];
    expect(selectGuard(roster, 'second')).toEqual([roster[1]]);
    expect(selectGuard(roster, 'shot')).toEqual([roster[3]]);
    expect(() => selectGuard(roster, 'nope')).toThrow(/Unknown guard "nope"[\s\S]*first[\s\S]*shot/);
  });

  it('lists every guard with its tier and the build it needs, from the roster', () => {
    const roster = [...guards, { name: 'shot', tier: 'built', build: 'production', holds: 'x' }, { name: 'plain', tier: 'built', holds: 'y' }];
    const lines = listGuards(roster);
    expect(lines).toHaveLength(roster.length);
    expect(lines[0]).toMatch(/^first\s+dev\s+-$/);
    expect(lines[3]).toMatch(/^shot\s+built\s+production$/);
    expect(lines[4]).toMatch(/^plain\s+built\s+demo$/);
  });

  it('CLI --list prints the real roster and runs nothing', () => {
    const result = spawnSync(process.execPath, ['tests/run-guards.mjs', '--list'], { encoding: 'utf8' });
    const roster = JSON.parse(readFileSync(new URL('../../guards.json', import.meta.url), 'utf8'));
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n')).toHaveLength(roster.length);
    for (const guard of roster) expect(result.stdout).toContain(guard.name);
  });

  it('CLI --only rejects an unknown guard with the list, a clashing tier and a shard', () => {
    const run = (...args: string[]) => spawnSync(process.execPath, ['tests/run-guards.mjs', ...args], { encoding: 'utf8' });
    const unknown = run('--only', 'no-such-guard');
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('Unknown guard "no-such-guard"');
    expect(unknown.stderr).toContain('gate-flag-check');
    const clash = run('--only', 'gate-flag-check', '--tier', 'built');
    expect(clash.status).toBe(1);
    expect(clash.stderr).toContain('is in tier dev');
    const sharded = run('--only', 'gate-flag-check', '--shard', '1/2');
    expect(sharded.status).toBe(1);
    expect(sharded.stderr).toContain('cannot be sharded');
    expect(run('--only', '--blocked').stderr).toContain('Usage:');
  });

  it('runs every guard, retries failures once and retains both attempt results', async () => {
    const calls: string[] = [];
    const output: string[] = [];
    const results = await runGuards(guards, {
      run: async (_command: string, args: string[]) => {
        const name = args[0];
        calls.push(name);
        return name.includes('first') || (name.includes('second') && calls.filter((v) => v === name).length === 1) ? 1 : 0;
      },
      log: (line: string) => output.push(line)
    });
    expect(calls).toEqual(['tests/guards/first.mjs', 'tests/guards/first.mjs', 'tests/guards/second.mjs', 'tests/guards/second.mjs', 'tests/guards/third.mjs']);
    expect(results.map((row) => row.passed)).toEqual([false, true, true]);
    expect(results.map((row) => row.outcome)).toEqual(['failed', 'recovered', 'passed']);
    expect(results.map((row) => row.attempts.map((attempt) => attempt.code))).toEqual([[1, 1], [1, 0], [0]]);
    expect(results.every((row) => row.durationMs >= 0)).toBe(true);
    expect(output.join('\n')).toContain('FAIL first');
    expect(output.join('\n')).toContain('RECOVERED second');
    expect(output.join('\n')).toContain('PASS third');
  });


  it('CLI retries a failure, still executes the next guard and exits nonzero', () => {
    const root = mkdtempSync(join(tmpdir(), 'guard-runner-'));
    try {
      mkdirSync(join(root, 'tests/guards'), { recursive: true });
      mkdirSync(join(root, 'scripts'));
      copyFileSync(new URL('../../run-guards.mjs', import.meta.url), join(root, 'tests/run-guards.mjs'));
      copyFileSync(new URL('../../../scripts/check-process.mjs', import.meta.url), join(root, 'scripts/check-process.mjs'));
      writeFileSync(join(root, 'tests/guards.json'), JSON.stringify(guards.slice(0, 2)));
      writeFileSync(join(root, 'tests/guards/first.mjs'), 'process.exit(1);');
      writeFileSync(join(root, 'tests/guards/second.mjs'), 'console.log("later guard ran");');
      const result = spawnSync(process.execPath, ['tests/run-guards.mjs', '--tier', 'dev'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' }
      });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('Guard: first, attempt 2/2');
      expect(result.stdout).toContain('later guard ran');
      expect(result.stdout).toContain('FAIL first');
      expect(result.stdout).toContain('PASS second');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    { failure: 'FAIL synthetic case', caseName: 'FAIL synthetic case' },
    {
      failure: '[demo-light] passing-first p1: 10 frames, 0 style / 0 render yank(s)\n' +
        '[demo-light] doses-sheet p1: 10 frames, 1 style / 0 render yank(s)\n  style position edge @10ms - moved 8px\n' +
        Array.from({ length: 20 }, (_, i) => `[demo-light] passing-${i} p1: 10 frames, 0 style / 0 render yank(s)`).join('\n') +
        '\ngate FAILED: 1 style yank(s) across the scenes run - see the report above.',
      caseName: '[demo-light] doses-sheet p1'
    }
  ])('CLI identifies $caseName and preserves both recovered attempts', ({ failure, caseName }) => {
    const root = mkdtempSync(join(tmpdir(), 'guard-recovery-'));
    try {
      mkdirSync(join(root, 'tests/guards'), { recursive: true });
      mkdirSync(join(root, 'scripts'));
      mkdirSync(join(root, '.claude/shots'), { recursive: true });
      writeFileSync(join(root, '.claude/shots/unchanged.txt'), 'unrelated old evidence');
      copyFileSync(new URL('../../run-guards.mjs', import.meta.url), join(root, 'tests/run-guards.mjs'));
      copyFileSync(new URL('../../../scripts/check-process.mjs', import.meta.url), join(root, 'scripts/check-process.mjs'));
      writeFileSync(join(root, 'tests/guards.json'), JSON.stringify([
        { ...guards[0], diagnostics: ['.claude/shots/*'] }, guards[1]
      ]));
      writeFileSync(join(root, 'tests/guards/first.mjs'), `
        import { existsSync, writeFileSync } from 'node:fs';
        const first = !existsSync('attempted');
        writeFileSync('attempted', 'yes');
        writeFileSync('.claude/shots/report.json', first ? 'failed case evidence' : 'recovered case evidence');
        console.log(first ? ${JSON.stringify(failure)} : 'PASS synthetic case');
        console.error(first ? 'first attempt stderr' : 'second attempt stderr');
        process.exit(first ? 1 : 0);
      `);
      writeFileSync(join(root, 'tests/guards/second.mjs'), 'console.log("independent guard ran");');
      spawnSync('git', ['init', '-q', root]);
      spawnSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Fixture']);
      const revision = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
      const result = spawnSync(process.execPath, ['tests/run-guards.mjs', '--tier', 'dev'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_SHA: 'incorrect-event-sha', GITHUB_STEP_SUMMARY: join(root, 'summary.md') }
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('RECOVERED first');
      expect(result.stdout).toContain('PASS second');
      const summary = readFileSync(join(root, 'summary.md'), 'utf8');
      expect(summary).toContain('| first | recovered |');
      expect(summary).toContain('| second | passed |');
      expect(summary).toContain(revision);
      expect(summary).toContain(caseName);
      expect(summary).not.toContain('passing-');
      expect(summary).toMatch(/first\/attempt-1\/output\.log/);
      expect(summary).toMatch(/attempt 1: exit 1, [0-9.]+s/);
      expect(summary).toMatch(/attempt 2: exit 0, [0-9.]+s/);
      const attempts = globSync('ci-logs/guards/*/first/attempt-*/result.json', { cwd: root }).sort();
      expect(attempts).toHaveLength(2);
      for (const [index, path] of attempts.entries()) {
        const attempt = JSON.parse(readFileSync(join(root, path), 'utf8'));
        expect(attempt).toMatchObject({ name: 'first', revision, attempt: index + 1, code: index === 0 ? 1 : 0 });
        expect(Date.parse(attempt.finishedAt)).toBeGreaterThanOrEqual(Date.parse(attempt.startedAt));
        expect(attempt.durationMs).toBeGreaterThanOrEqual(0);
        const directory = join(root, path, '..');
        expect(readFileSync(join(directory, 'output.log'), 'utf8')).toContain(index === 0 ? 'first attempt stderr' : 'second attempt stderr');
        expect(readFileSync(join(directory, 'diagnostics/.claude/shots/report.json'), 'utf8')).toBe(index === 0 ? 'failed case evidence' : 'recovered case evidence');
        expect(globSync('**/unchanged.txt', { cwd: directory })).toEqual([]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('builds each required bundle once and keeps the production recovery guard separate', async () => {
    const calls: { args: string[]; demo?: string }[] = [];
    await runGuards([
      { name: 'demo-one', tier: 'built', holds: 'one' },
      { name: 'demo-two', tier: 'built', holds: 'two', args: ['--gate'] },
      { name: 'device-recovery', tier: 'built', holds: 'recovery', build: 'production' }
    ], {
      run: async (_command: string, args: string[], env: NodeJS.ProcessEnv) => {
        calls.push({ args, demo: env.VITE_DEMO });
        return 0;
      }, log: () => {}
    });
    expect(calls).toEqual([
      { args: ['run', 'build'], demo: '1' },
      { args: ['tests/guards/demo-one.mjs'], demo: undefined },
      { args: ['tests/guards/demo-two.mjs', '--gate'], demo: undefined },
      { args: ['run', 'build'], demo: '0' },
      { args: ['tests/guards/device-recovery.mjs'], demo: undefined }
    ]);
  });

  it('builds the hosted demo with the public flag on top of the demo flag', async () => {
    const builds: NodeJS.ProcessEnv[] = [];
    await runGuards([{ name: 'public-demo-check', tier: 'built', holds: 'public', build: 'public-demo' }], {
      run: async (_command: string, args: string[], env: NodeJS.ProcessEnv) => {
        if (args[0] === 'run') builds.push(env);
        return 0;
      }, log: () => {}
    });
    expect(builds).toEqual([{ VITE_DEMO: '1', ENGENDER_PUBLIC_DEMO: '1' }]);
  });

  it('records a failed build for its guards and still tries the production build', async () => {
    const calls: string[][] = [];
    const results = await runGuards([
      { name: 'demo', tier: 'built', holds: 'demo' },
      { name: 'recovery', tier: 'built', holds: 'recovery', build: 'production' }
    ], {
      run: async (_command: string, args: string[], env: NodeJS.ProcessEnv) => {
        calls.push(args);
        return env.VITE_DEMO === '1' ? 1 : 0;
      }, log: () => {}
    });
    expect(calls).toEqual([['run', 'build'], ['run', 'build'], ['tests/guards/recovery.mjs']]);
    expect(results.map((row) => row.passed)).toEqual([false, true]);
    expect(results[0].buildFailed).toBe(true);
    expect(results[0].outcome).toBe('blocked');
    expect(results[0].attempts).toEqual([]);
  });

  it('gives every guard attempt a time limit', async () => {
    const limits: unknown[] = [];
    await runGuards([{ name: 'hangs', tier: 'dev', holds: 'hangs' }], {
      run: async (...args: unknown[]) => { limits.push(args[5]); return 0; }, log: () => {}
    });
    expect(GUARD_ATTEMPT_TIMEOUT_MS).toBe(15 * 60 * 1000);
    expect(limits).toEqual([GUARD_ATTEMPT_TIMEOUT_MS]);
  });

  /* On 2026-12-03 a guard hung in teardown after a failure and held its CI
     shard for 31 minutes. Its Chromium and vite server are grandchildren that
     keep the output pipes open, so stopping only the direct child is not
     enough: the whole process group has to go. */
  it('stops a hung command and the grandchildren holding its output', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'guard-timeout-'));
    const logFile = join(directory, 'output.log');
    writeFileSync(logFile, '');
    const hang = "require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }); setInterval(() => {}, 1000)";
    const started = performance.now();
    const code = await execute(process.execPath, ['-e', hang], {}, directory, logFile, 1000);
    expect(performance.now() - started).toBeLessThan(10000);
    expect(code).not.toBe(0);
    expect(readFileSync(logFile, 'utf8')).toContain('timed out after 1s');
    rmSync(directory, { recursive: true, force: true });
  });

  it('names every guard blocked by job setup without executing it', async () => {
    const output: string[] = [];
    const results = await runGuards(guards, {
      blocked: true,
      run: async () => { throw new Error('A blocked guard must not execute'); },
      log: (line: string) => output.push(line)
    });
    expect(results.every((row) => row.outcome === 'blocked' && !row.passed && row.attempts.length === 0)).toBe(true);
    for (const guard of guards) expect(output.join('\n')).toContain(`BLOCKED ${guard.name}`);
  });

  it('balances measured duration rather than guard count and retains roster order', () => {
    const measured = [
      { name: 'short-one', tier: 'dev', holds: 'one' },
      { name: 'short-two', tier: 'dev', holds: 'two' },
      { name: 'long', tier: 'dev', holds: 'three' }
    ];
    const timings = { guards: { 'short-one': 20, 'short-two': 30, long: 100 }, builds: {} };
    expect(selectGuards(measured, 'dev', '1/2', timings).map((guard) => guard.name)).toEqual(['long']);
    expect(selectGuards(measured, 'dev', '2/2', timings).map((guard) => guard.name)).toEqual(['short-one', 'short-two']);
  });

  it('refuses an unmeasured guard instead of dropping its coverage', () => {
    expect(() => selectGuards(guards, 'dev', '1/2', { guards: { first: 30 }, builds: {} }))
      .toThrow('Missing duration for guard: second');
  });

  /* guard-durations.json held recovery-key-replacement-check as [18.46] from
     2026-10-16 to 2026-12-18. `[18.46] > 0` is true, so the check let it in,
     and adding it turned its shard's projected seconds into a string. */
  it('refuses a duration that is not a number', () => {
    const timings = { guards: { first: 30, second: [20], third: 10 }, builds: {} };
    expect(() => selectGuards(guards, 'dev', '1/2', timings as never))
      .toThrow('Missing duration for guard: second');
    const built = guards.map((guard) => ({ ...guard, tier: 'built' }));
    const textBuild = { guards: { first: 30, second: 20, third: 10 }, builds: { demo: '5' } };
    expect(() => selectGuards(built, 'built', '1/2', textBuild as never))
      .toThrow('Missing duration for build: demo');
  });

  it('partitions each tier without missing or repeating a guard', () => {
    const built = guards.map((guard) => ({ ...guard, tier: 'built' }));
    const timings = { guards: { first: 30, second: 20, third: 10 }, builds: { demo: 5 } };
    expect([...selectGuards(built, 'built', '1/2', timings), ...selectGuards(built, 'built', '2/2', timings)]).toEqual(built);
    expect(() => selectGuards(built, 'built', '0/2')).toThrow('Invalid shard');
    expect(() => selectGuards(built, 'unknown')).toThrow('Invalid tier');
  });
});
