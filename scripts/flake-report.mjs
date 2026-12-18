/* The flake ledger's report: per check, how often it ran, recovered on a
   second attempt and failed, over the last N completed runs of ci.yml.
   Each guard and browser job uploads a `ledger-*` artifact kept 90 days (see
   scripts/check-process.mjs writeLedger); this reads them back through `gh`.
     node scripts/flake-report.mjs [--runs 20] [--since 2026-12-01] [--branch main] [--json] */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

/** @typedef {{ kind: string, name: string, outcome: string, attempts: number[] }} LedgerRecord */
/** @typedef {{ runId: string, job: string, runAttempt?: number | null, records: LedgerRecord[] }} Ledger */

/** gh api, JSON by default and raw bytes for an artifact zip. @param {string} path @param {boolean} [binary] */
export async function gh(path, binary = false) {
  const run = spawnSync('gh', ['api', path], { maxBuffer: 256 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`gh api ${path} failed: ${run.stderr?.toString().trim() || run.error?.message}`);
  return binary ? run.stdout : JSON.parse(run.stdout.toString());
}

/** Ledger files of the last `runs` completed ci.yml runs, newest first.
 * @param {{ gh?: typeof gh, runs?: number, since?: string, branch?: string }} options
 * @returns {Promise<Ledger[]>} */
export async function collectLedgers({ gh: api = gh, runs = 20, since, branch } = {}) {
  if (runs > 100) throw new Error('--runs is capped at 100.');
  const query = `per_page=100&status=completed${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`;
  const listed = (await api(`repos/{owner}/{repo}/actions/workflows/ci.yml/runs?${query}`)).workflow_runs;
  const chosen = listed
    .filter((/** @type {{ conclusion: string, created_at: string }} */ run) => ['success', 'failure'].includes(run.conclusion) && (!since || run.created_at >= since))
    .slice(0, runs);
  /** @type {Ledger[]} */
  const ledgers = [];
  for (const run of chosen) {
    const { artifacts } = await api(`repos/{owner}/{repo}/actions/runs/${run.id}/artifacts?per_page=100`);
    for (const artifact of artifacts.filter((/** @type {{ name: string, expired: boolean }} */ a) => a.name.startsWith('ledger-') && !a.expired)) {
      const files = unzipSync(new Uint8Array(await api(`repos/{owner}/{repo}/actions/artifacts/${artifact.id}/zip`, true)));
      for (const [name, bytes] of Object.entries(files)) if (name.endsWith('.json')) ledgers.push(JSON.parse(strFromU8(bytes)));
    }
  }
  return ledgers;
}

/** One row per check, worst recovery rate first. A blocked check never ran, so it is not a run.
 * A re-run leaves a ledger per attempt; only the last attempt of each job in a run counts.
 * @param {Ledger[]} allLedgers */
export function summarize(allLedgers) {
  /** @type {Map<string, Ledger>} */
  const latest = new Map();
  for (const ledger of allLedgers) {
    const key = `${ledger.runId}/${ledger.job}`;
    if ((latest.get(key)?.runAttempt ?? 0) <= (ledger.runAttempt ?? 0)) latest.set(key, ledger);
  }
  const ledgers = [...latest.values()];
  /** @type {Map<string, { name: string, kind: string, runs: number, recovered: number, failed: number, rate: number }>} */
  const rows = new Map();
  for (const ledger of ledgers) {
    for (const record of ledger.records) {
      if (!['passed', 'recovered', 'failed'].includes(record.outcome)) continue;
      const row = rows.get(record.name) ?? { name: record.name, kind: record.kind, runs: 0, recovered: 0, failed: 0, rate: 0 };
      row.runs += 1;
      if (record.outcome === 'recovered') row.recovered += 1;
      if (record.outcome === 'failed') row.failed += 1;
      rows.set(record.name, row);
    }
  }
  for (const row of rows.values()) row.rate = row.recovered / row.runs;
  return [...rows.values()].sort((a, b) => b.rate - a.rate || b.failed - a.failed || a.name.localeCompare(b.name));
}

/** @param {ReturnType<typeof summarize>} rows */
export function formatReport(rows) {
  const width = Math.max(5, ...rows.map((row) => row.name.length));
  const line = (/** @type {string[]} */ cells) => `${cells[0].padEnd(width)}  ${cells[1].padEnd(7)}  ${cells[2].padStart(4)}  ${cells[3].padStart(9)}  ${cells[4].padStart(6)}  ${cells[5].padStart(8)}`;
  return [line(['check', 'kind', 'runs', 'recovered', 'failed', 'recovery']),
    ...rows.map((row) => line([row.name, row.kind, String(row.runs), String(row.recovered), String(row.failed), `${(row.rate * 100).toFixed(1)}%`]))].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (/** @type {string} */ flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  try {
    const runs = Number(value('--runs') ?? 20);
    if (!Number.isInteger(runs) || runs < 1) throw new Error('Usage: node scripts/flake-report.mjs [--runs N] [--since YYYY-MM-DD] [--branch <name>] [--json]');
    const ledgers = await collectLedgers({ runs, since: value('--since'), branch: value('--branch') });
    const rows = summarize(ledgers);
    const runCount = new Set(ledgers.map((ledger) => ledger.runId)).size;
    if (args.includes('--json')) console.log(JSON.stringify({ runs: runCount, checks: rows }, null, 2));
    else console.log(`${runCount} runs with a ledger\n\n${formatReport(rows)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
