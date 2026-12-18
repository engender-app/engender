import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * With a time limit the command runs in its own process group, and the whole
 * group is killed when the limit passes: a browser or server it started holds
 * the output pipes open, so killing the command alone would still never close.
 * @param {string} command @param {string[]} args @param {NodeJS.ProcessEnv} env @param {string} [cwd] @param {string} [logFile] @param {number} [timeoutMs] @returns {Promise<number>} */
export function execute(command, args, env, cwd = process.cwd(), logFile, timeoutMs) {
  return new Promise((done) => {
    const child = spawn(command, args, { stdio: logFile ? ['inherit', 'pipe', 'pipe'] : 'inherit', env: { ...process.env, ...env }, cwd, detached: timeoutMs !== undefined });
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      const message = `${command} timed out after ${timeoutMs / 1000}s`;
      console.error(message);
      if (logFile) appendFileSync(logFile, message + '\n');
      try { process.kill(-(child.pid ?? 0), 'SIGKILL'); } catch { /* the group already exited */ }
    }, timeoutMs);
    /* Its own group no longer receives the terminal's Ctrl-C, so pass it on. */
    /** @param {NodeJS.Signals} signal */
    const stop = (signal) => {
      try { process.kill(-(child.pid ?? 0), signal); } catch { /* the group already exited */ }
      process.exit(130);
    };
    if (timer) { process.once('SIGINT', stop); process.once('SIGTERM', stop); }
    if (logFile) {
      child.stdout?.on('data', (chunk) => { process.stdout.write(chunk); appendFileSync(logFile, chunk); });
      child.stderr?.on('data', (chunk) => { process.stderr.write(chunk); appendFileSync(logFile, chunk); });
    }
    child.on('error', (error) => {
      console.error(error.message);
      if (logFile) appendFileSync(logFile, error.message + '\n');
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      if (signal) {
        const message = `${command} stopped by ${signal}`;
        console.error(message);
        if (logFile) appendFileSync(logFile, message + '\n');
      }
      done(code ?? 1);
    });
  });
}

/** @param {string[]} lines */
export function writeSummary(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

/** The shell line that runs one command the way CI did, for a failure summary.
 * @param {{ command: string, args: string[], env?: NodeJS.ProcessEnv, cwd?: string }} check */
export function reproCommand({ command, args, env = {}, cwd }) {
  const assignments = Object.entries(env).map(([key, value]) => `${key}=${value}`);
  const line = [...assignments, command, ...args].join(' ');
  return cwd ? `cd ${cwd} && ${line}` : line;
}

/**
 * The flake ledger's record of one CI job: every check it ran, with the exit
 * code of each attempt. A job uploads this directory as its own artifact with
 * a long retention, so scripts/flake-report.mjs can count recoveries after the
 * job's logs have expired. Outcomes: passed, recovered, failed, blocked.
 * @param {string} job
 * @param {{ kind: 'guard' | 'browser', name: string, outcome: string, attempts: number[], quarantine?: string }[]} records
 * @param {string} revision
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string} the file written */
export function writeLedger(job, records, revision, env = process.env) {
  const directory = env.CI_LEDGER_DIR || 'ci-ledger';
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${job}.json`);
  writeFileSync(file, JSON.stringify({
    schema: 1, job, revision, runId: env.GITHUB_RUN_ID ?? null, runAttempt: Number(env.GITHUB_RUN_ATTEMPT) || null,
    event: env.GITHUB_EVENT_NAME ?? null, records
  }, null, 2) + '\n');
  return file;
}
