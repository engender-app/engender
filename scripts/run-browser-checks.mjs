/* The short browser checks, run in a few jobs instead of one job each. Every
   check keeps its own log under ci-logs/browser-checks/ and its own failure
   line and repro command, and one failure does not skip the rest of the
   shard. They all run against the production bundle. Seconds in
   tests/browser-checks.json are the measured verify step on CI, 2026-12-14
   (run 49371002548), and only balance the shards. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { execute, reproCommand, writeLedger, writeSummary } from './check-process.mjs';

/** @typedef {{ name: string, entry: string, args?: string[], seconds: number }} BrowserCheck */

/** Longest first onto the lightest shard. Roster order is kept inside a shard. @param {BrowserCheck[]} checks @param {string} shard */
export function selectChecks(checks, shard) {
  const [part, total] = shard.split('/').map(Number);
  if (!/^\d+\/\d+$/.test(shard) || part < 1 || part > total || total > checks.length) throw new Error(`Invalid shard: ${shard}. Use N/M with no empty groups.`);
  const groups = Array.from({ length: total }, () => ({ seconds: 0, names: new Set() }));
  for (const check of [...checks].sort((a, b) => b.seconds - a.seconds)) {
    const group = groups.reduce((best, candidate) => candidate.seconds < best.seconds ? candidate : best);
    group.seconds += check.seconds;
    group.names.add(check.name);
  }
  return checks.filter((check) => groups[part - 1].names.has(check.name));
}

/** @param {BrowserCheck[]} checks @param {{ run?: typeof execute, log?: (line: string) => void, logDirectory?: string }} [options] */
export async function runBrowserChecks(checks, { run = execute, log = console.log, logDirectory = 'ci-logs/browser-checks' } = {}) {
  mkdirSync(logDirectory, { recursive: true });
  const results = [];
  for (const check of checks) {
    log(`\nBrowser check: ${check.name}`);
    const start = performance.now();
    const code = await run(process.execPath, [check.entry, ...(check.args ?? [])], {}, process.cwd(), join(logDirectory, `${check.name}.log`));
    results.push({ name: check.name, code, passed: code === 0, durationMs: performance.now() - start });
  }
  log('\nBrowser check results:');
  for (const row of results) log(`${row.passed ? 'PASS' : 'FAIL'} ${row.name} | ${(row.durationMs / 1000).toFixed(2)}s | exit ${row.code}`);
  log(`${results.filter((row) => !row.passed).length} failed, ${results.filter((row) => row.passed).length} passed`);
  return results;
}

/** The shell line that reproduces one check, from a clean checkout. @param {BrowserCheck} check */
export const browserCheckRepro = (check) => `${reproCommand({ command: 'node', args: ['scripts/bundle.mjs', 'use', 'production'] })} && ${reproCommand({ command: 'node', args: [check.entry, ...(check.args ?? [])] })}`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    const shard = args[args.indexOf('--shard') + 1];
    if (!args.includes('--shard') || !shard) throw new Error('Usage: node scripts/run-browser-checks.mjs --shard N/M');
    const roster = JSON.parse(readFileSync(new URL('../tests/browser-checks.json', import.meta.url), 'utf8'));
    const chosen = selectChecks(roster, shard);
    const results = await runBrowserChecks(chosen);
    // One ledger record per check, as the one-job-each matrix left, so the flake report still counts them by name.
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() || 'unavailable';
    writeLedger(`checks-${shard.replace('/', 'of')}`, results.map((row) => ({ kind: 'browser', name: row.name, outcome: row.passed ? 'passed' : 'failed', attempts: [row.code ?? 1] })), revision);
    writeSummary(['| Browser check | Result | Seconds |', '| --- | --- | --- |', ...results.map((row) => `| ${row.name} | ${row.passed ? 'passed' : 'failed'} | ${(row.durationMs / 1000).toFixed(2)} |`)]);
    for (const row of results.filter((row) => !row.passed)) {
      const check = chosen.find((candidate) => candidate.name === row.name);
      if (check) writeSummary(['', `Run ${row.name} locally: \`${browserCheckRepro(check)}\``, 'A screenshot of the page at each failed check is in the logs artifact, under failure-screenshots/.']);
    }
    process.exitCode = results.some((row) => !row.passed) ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
