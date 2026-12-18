import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { collectLedgers, formatReport, summarize } from '../../../scripts/flake-report.mjs';
import { validateRoster } from '../../run-guards.mjs';

const source = (path: string) => new URL(`../../../${path}`, import.meta.url);

/** A throwaway repo copy holding the real runner and the given guards. */
function fixture(roster: object[], bodies: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'flake-ledger-'));
  mkdirSync(join(root, 'tests/guards'), { recursive: true });
  mkdirSync(join(root, 'scripts'));
  copyFileSync(source('tests/run-guards.mjs'), join(root, 'tests/run-guards.mjs'));
  copyFileSync(source('scripts/check-process.mjs'), join(root, 'scripts/check-process.mjs'));
  writeFileSync(join(root, 'tests/guards.json'), JSON.stringify(roster));
  for (const [name, body] of Object.entries(bodies)) writeFileSync(join(root, `tests/guards/${name}.mjs`), body);
  return root;
}

const runner = (root: string, ...args: string[]) => spawnSync(process.execPath, ['tests/run-guards.mjs', '--tier', 'dev', ...args], {
  cwd: root, encoding: 'utf8',
  env: { ...process.env, GITHUB_STEP_SUMMARY: join(root, 'summary.md'), GITHUB_RUN_ID: '4242', GITHUB_RUN_ATTEMPT: '2', CI_LEDGER_DIR: join(root, 'ledger') }
});

const flaky = `
  import { existsSync, writeFileSync } from 'node:fs';
  const first = !existsSync('attempted');
  writeFileSync('attempted', 'yes');
  process.exit(first ? 1 : 0);`;
const broken = 'process.exit(1);';
const fine = 'console.log("PASS");';

describe('flake ledger written by the guard runner', () => {
  it('records a guard that fails then passes as recovered, with both exit codes and the run id', () => {
    const root = fixture([
      { name: 'flaky', tier: 'dev', holds: 'x' }, { name: 'steady', tier: 'dev', holds: 'y' }
    ], { flaky, steady: fine });
    try {
      const result = runner(root);
      expect(result.status).toBe(0);
      const ledger = JSON.parse(readFileSync(join(root, 'ledger/guards-dev.json'), 'utf8'));
      expect(ledger).toMatchObject({ schema: 1, job: 'guards-dev', runId: '4242', runAttempt: 2 });
      expect(ledger.records).toEqual([
        { kind: 'guard', name: 'flaky', outcome: 'recovered', attempts: [1, 0] },
        { kind: 'guard', name: 'steady', outcome: 'passed', attempts: [0] }
      ]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('quarantine', () => {
  const roster = [
    { name: 'sick', tier: 'dev', holds: 'x', quarantine: '.scratch/v151/ci/02-flake.md' },
    { name: 'well', tier: 'dev', holds: 'y' }
  ];

  it('keeps the job green when only a quarantined guard fails, and lists it with its ticket', () => {
    const root = fixture(roster, { sick: broken, well: fine });
    try {
      const result = runner(root);
      expect(result.status).toBe(0);
      const summary = readFileSync(join(root, 'summary.md'), 'utf8');
      expect(summary).toContain('Quarantined guards that failed');
      expect(summary).toContain('| sick | .scratch/v151/ci/02-flake.md |');
      const ledger = JSON.parse(readFileSync(join(root, 'ledger/guards-dev.json'), 'utf8'));
      expect(ledger.records[0]).toMatchObject({ name: 'sick', outcome: 'failed', quarantine: '.scratch/v151/ci/02-flake.md' });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('still turns the job red when a guard that is not quarantined fails', () => {
    const root = fixture(roster, { sick: broken, well: broken });
    try {
      const result = runner(root);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('FAIL well');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('turns the job red when a quarantined guard is blocked, not failed', () => {
    const root = fixture(roster, { sick: fine, well: fine });
    try {
      expect(runner(root, '--blocked').status).toBe(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('refuses a quarantine entry without a ticket path', () => {
    for (const quarantine of ['', '  ', true, 7]) {
      expect(() => validateRoster([{ name: 'a', tier: 'dev', holds: 'x', quarantine } as never]), String(quarantine)).toThrow(/quarantine.*ticket path/);
    }
    expect(() => validateRoster(roster)).not.toThrow();
    const root = fixture([{ name: 'a', tier: 'dev', holds: 'x', quarantine: '' }], { a: fine });
    try {
      const result = runner(root);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/quarantine.*ticket path/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('is a roster field the real roster only uses with a ticket path', () => {
    const real = JSON.parse(readFileSync(source('tests/guards.json'), 'utf8'));
    expect(() => validateRoster(real)).not.toThrow();
  });
});

describe('browser ledger wrapper', () => {
  const wrap = (code: number, name = 'update-handover') => {
    const root = mkdtempSync(join(tmpdir(), 'ledger-run-'));
    try {
      const result = spawnSync(process.execPath, [new URL('../../../scripts/ledger-run.mjs', import.meta.url).pathname, name, process.execPath, '-e', `console.log('check output'); process.exit(${code})`], {
        cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_RUN_ID: '77', CI_LEDGER_DIR: join(root, 'ledger') }
      });
      return { result, ledger: JSON.parse(readFileSync(join(root, `ledger/${name}.json`), 'utf8')) };
    } finally { rmSync(root, { recursive: true, force: true }); }
  };

  it('records a failing check by name with its exit code and passes the code on', () => {
    const { result, ledger } = wrap(3);
    expect(result.status).toBe(3);
    expect(result.stdout).toContain('check output');
    expect(ledger.records).toEqual([{ kind: 'browser', name: 'update-handover', outcome: 'failed', attempts: [3] }]);
    expect(ledger.runId).toBe('77');
  });

  it('records a passing check', () => {
    const { result, ledger } = wrap(0);
    expect(result.status).toBe(0);
    expect(ledger.records[0]).toMatchObject({ outcome: 'passed', attempts: [0] });
  });
});

describe('flake report', () => {
  const file = (runId: string, records: { kind: string, name: string, outcome: string, attempts: number[] }[]) => ({ schema: 1, job: 'j', revision: 'abc', runId, runAttempt: 1, records });
  const ledgers = [
    file('1', [{ kind: 'guard', name: 'a', outcome: 'passed', attempts: [0] }, { kind: 'guard', name: 'b', outcome: 'recovered', attempts: [1, 0] }]),
    file('2', [{ kind: 'guard', name: 'a', outcome: 'recovered', attempts: [1, 0] }, { kind: 'guard', name: 'b', outcome: 'recovered', attempts: [1, 0] }]),
    file('3', [{ kind: 'guard', name: 'a', outcome: 'failed', attempts: [1, 1] }, { kind: 'browser', name: 'c', outcome: 'failed', attempts: [1] }]),
    file('4', [{ kind: 'guard', name: 'a', outcome: 'blocked', attempts: [] }])
  ];

  it('counts runs, recoveries and failures per check, worst first, and leaves blocked runs out', () => {
    const rows = summarize(ledgers);
    expect(rows).toEqual([
      { name: 'b', kind: 'guard', runs: 2, recovered: 2, failed: 0, rate: 1 },
      { name: 'a', kind: 'guard', runs: 3, recovered: 1, failed: 1, rate: 1 / 3 },
      { name: 'c', kind: 'browser', runs: 1, recovered: 0, failed: 1, rate: 0 }
    ]);
    const text = formatReport(rows);
    expect(text).toMatch(/b\s+guard\s+2\s+2\s+0\s+100\.0%/);
    expect(text).toContain('recovery');
    expect(text).toMatch(/a\s+guard\s+3\s+1\s+1\s+33\.3%/);
  });

  it('counts only the last attempt of a re-run job', () => {
    const rows = summarize([
      { ...file('5', [{ kind: 'guard', name: 'a', outcome: 'failed', attempts: [1, 1] }]), runAttempt: 1 },
      { ...file('5', [{ kind: 'guard', name: 'a', outcome: 'passed', attempts: [0] }]), runAttempt: 2 }
    ]);
    expect(rows).toEqual([{ name: 'a', kind: 'guard', runs: 1, recovered: 0, failed: 0, rate: 0 }]);
  });

  it('reads ledger artifacts of the last N completed runs through gh, newest first, and honours --since', async () => {
    const zip = (name: string, body: object) => Buffer.from(zipSync({ [name]: strToU8(JSON.stringify(body)) }));
    const calls: string[] = [];
    const gh = async (path: string, binary = false) => {
      calls.push(path);
      if (path.includes('/workflows/ci.yml/runs')) return { workflow_runs: [
        { id: 30, conclusion: 'success', created_at: '2026-12-17T10:00:00Z' },
        { id: 20, conclusion: 'cancelled', created_at: '2026-12-16T10:00:00Z' },
        { id: 10, conclusion: 'failure', created_at: '2026-12-10T10:00:00Z' }
      ] };
      if (path.endsWith('/runs/30/artifacts?per_page=100')) return { artifacts: [{ id: 301, name: 'ledger-guards-dev-1', expired: false }, { id: 302, name: 'wasm', expired: false }] };
      if (path.endsWith('/runs/10/artifacts?per_page=100')) return { artifacts: [{ id: 101, name: 'ledger-x', expired: true }] };
      if (path.endsWith('/artifacts/301/zip')) { expect(binary).toBe(true); return zip('guards-dev.json', file('30', [{ kind: 'guard', name: 'a', outcome: 'recovered', attempts: [1, 0] }])); }
      throw new Error(`unexpected ${path}`);
    };
    const found = await collectLedgers({ gh, runs: 5, since: '2026-12-11' });
    expect(found.map((f: { runId: string }) => f.runId)).toEqual(['30']);
    expect(calls.some((c) => c.includes('/artifacts/302'))).toBe(false);
    expect(calls.some((c) => c.includes('/runs/10/'))).toBe(false);
  });
});
