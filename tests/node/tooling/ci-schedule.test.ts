/* ci.yml also runs weekly on the default branch. A scheduled run exists to run
   every tier again on a tree that already passed, so the "Already verified"
   lookup must never reuse for it. The lookup script is cut out of the workflow
   and run against a stub `gh` that claims every record exists. */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const uncommented = workflow.replace(/^\s*#.*$/gm, '');

function lookupScript(): string {
  const start = workflow.indexOf('      - id: look');
  const run = workflow.indexOf('        run: |\n', start) + '        run: |\n'.length;
  const end = workflow.indexOf('\n\n', run);
  return workflow.slice(run, end).split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n');
}

function lookup(event: string, releaseRef = ''): string {
  const root = mkdtempSync(join(tmpdir(), 'ci-schedule-'));
  try {
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'bin/gh'), '#!/bin/sh\necho 1\n');
    chmodSync(join(root, 'bin/gh'), 0o755);
    const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
    const output = join(root, 'out');
    writeFileSync(output, '');
    const run = spawnSync('bash', ['-e', '-c', lookupScript()], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'o/r', EVENT: event, RELEASE_REF: releaseRef }
    });
    expect(run.status, run.stderr).toBe(0);
    return /reuse=(\w+)/.exec(readFileSync(output, 'utf8'))![1];
  } finally { rmSync(root, { recursive: true, force: true }); }
}

describe('scheduled ci.yml', () => {
  it('has one weekly cron trigger and its own concurrency group', () => {
    expect(uncommented.match(/^ {2}schedule:\n {4}- cron: '([^']+)'$/m)?.[1]).toMatch(/^\d+ \d+ \* \* \d$/);
    expect(uncommented).toContain("github.event_name == 'schedule' && '-weekly'");
  });

  it('does not reuse a verified tree on a schedule, though it does for a push', () => {
    expect(lookup('push')).toBe('true');
    expect(lookup('schedule')).toBe('false');
  });

  it('gates every tier on the reuse flag alone', () => {
    for (const job of ['browser', 'guards', 'benchmark', 'node', 'android', 'webkit']) {
      expect(workflow.slice(workflow.indexOf(`\n  ${job}:\n`), workflow.indexOf(`\n  ${job}:\n`) + 600), job).toMatch(/if: needs\.verified\.outputs\.reuse != 'true'/);
    }
  });
});
