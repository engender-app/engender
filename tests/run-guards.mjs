import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, globSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { execute, reproCommand, writeLedger, writeSummary } from '../scripts/check-process.mjs';

/** @typedef {{ name: string, tier: string, holds: string, args?: string[], build?: string, diagnostics?: string[], quarantine?: string }} Guard */

/** A quarantined guard still runs and reports, but its failure does not fail the job. Its ticket says why and what ends it.
 * @param {Guard[]} guards */
export function validateRoster(guards) {
  for (const guard of guards) {
    if ('quarantine' in guard && (typeof guard.quarantine !== 'string' || guard.quarantine.trim() === '')) {
      throw new Error(`Guard "${guard.name}": the quarantine entry needs a ticket path.`);
    }
  }
}

/** @typedef {{ guards: Record<string, number>, builds: Record<string, number> }} Timings */

/** @param {Guard[]} guards @param {string} tier @param {string | undefined} [shard] @param {Timings} [timings] */
export function selectGuards(guards, tier, shard, timings) {
  if (!['dev', 'built'].includes(tier)) throw new Error(`Invalid tier: ${tier}. Use dev or built.`);
  const selected = guards.filter((guard) => guard.tier === tier);
  if (!shard) return selected;
  const [part, total] = shard.split('/').map(Number);
  if (!/^\d+\/\d+$/.test(shard) || part < 1 || part > total || total > selected.length) throw new Error(`Invalid shard: ${shard}. Use N/M with no empty groups.`);
  const measured = timings ?? JSON.parse(readFileSync(new URL('./guard-durations.json', import.meta.url), 'utf8'));
  for (const guard of selected) {
    if (!isDuration(measured.guards[guard.name])) throw new Error(`Missing duration for guard: ${guard.name}`);
  }
  const groups = Array.from({ length: total }, () => ({ seconds: 0, builds: new Set(), names: new Set() }));
  for (const guard of [...selected].sort((a, b) => measured.guards[b.name] - measured.guards[a.name])) {
    const build = buildOf(guard);
    if (build && !isDuration(measured.builds[build])) throw new Error(`Missing duration for build: ${build}`);
    const cost = (/** @type {typeof groups[number]} */ group) => group.seconds + (build && !group.builds.has(build) ? measured.builds[build] : 0);
    const group = groups.reduce((best, candidate) => cost(candidate) < cost(best) ? candidate : best);
    group.seconds = cost(group) + measured.guards[guard.name];
    if (build) group.builds.add(build);
    group.names.add(guard.name);
  }
  // Preserve roster order so production runs after demo in each job's build directory.
  return selected.filter((guard) => groups[part - 1].names.has(guard.name));
}

/** A positive number of seconds; `[18.46] > 0` passes a plain comparison and then concatenates. @param {unknown} seconds */
const isDuration = (seconds) => typeof seconds === 'number' && seconds > 0;

/** The build a guard needs: none for the dev tier, demo unless the roster says otherwise for the built tier. @param {Guard} guard */
const buildOf = (guard) => guard.tier === 'built' ? guard.build ?? 'demo' : null;

/** One guard by name, whichever tier it is in; runGuards then prepares the build its tier needs. @param {Guard[]} guards @param {string} name */
export function selectGuard(guards, name) {
  const guard = guards.find((candidate) => candidate.name === name);
  if (!guard) throw new Error(`Unknown guard "${name}". Guards:\n${listGuards(guards).join('\n')}`);
  return [guard];
}

/** One line per guard: name, tier, and the build it runs against. @param {Guard[]} guards */
export function listGuards(guards) {
  const width = Math.max(0, ...guards.map((guard) => guard.name.length));
  return guards.map((guard) => `${guard.name.padEnd(width)}  ${guard.tier.padEnd(5)}  ${buildOf(guard) ?? '-'}`);
}

/* What each kind of build is asked for. Builds share build/, so the roster
   keeps each kind's guards together: demo, then the hosted demo, then
   production. */
const BUILD_ENV = {
  demo: { VITE_DEMO: '1' },
  'public-demo': { VITE_DEMO: '1', ENGENDER_PUBLIC_DEMO: '1' },
  production: { VITE_DEMO: '0' }
};

/* The slowest guard took 478s on CI (2026-12-02). A hung guard fails its
   attempt at this limit instead of holding the shard until the job timeout. */
export const GUARD_ATTEMPT_TIMEOUT_MS = 15 * 60 * 1000;

/** The commands that rerun one guard the way CI did: the build it needs, then the guard.
 * @param {Guard} guard */
export function guardReproCommand(guard) {
  const build = buildOf(guard);
  const env = build ? BUILD_ENV[/** @type {keyof typeof BUILD_ENV} */ (build)] : undefined;
  const run = reproCommand({ command: 'node', args: [`tests/guards/${guard.name}.mjs`, ...(guard.args ?? [])] });
  return env ? `${reproCommand({ command: 'npm', args: ['run', 'build'], env })} && ${run}` : run;
}

/**
 * @param {Guard[]} guards
 * @param {{ run?: typeof execute, log?: (line: string) => void, blocked?: boolean, evidenceDir?: string, revision?: string, bundles?: string }} options
 */
export async function runGuards(guards, { run = execute, log = console.log, blocked = false, evidenceDir, revision = 'unavailable', bundles } = {}) {
  const builds = new Map();
  const results = [];
  for (const guard of guards) {
    const start = performance.now();
    const build = buildOf(guard);
    if (!blocked && build && !builds.has(build)) {
      log(`\nBuild: ${build}`);
      const env = BUILD_ENV[/** @type {keyof typeof BUILD_ENV} */ (build)];
      if (!env) throw new Error(`Unknown guard build: ${build}`);
      // CI builds each kind once and hands the tars to every job; see scripts/bundle.mjs.
      builds.set(build, bundles ? await run(process.execPath, ['scripts/bundle.mjs', 'use', build], { ENGENDER_BUNDLES: bundles }) : await run('npm', ['run', 'build'], env));
    }
    const buildFailed = blocked || (!!build && builds.get(build) !== 0);
    const attempts = [];
    if (!buildFailed) {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        log(`\nGuard: ${guard.name}, attempt ${attempt}/2`);
        const directory = evidenceDir ? join(evidenceDir, guard.name, `attempt-${attempt}`) : undefined;
        const logFile = directory ? join(directory, 'output.log') : undefined;
        const before = directory ? diagnosticFiles(guard.diagnostics ?? []) : new Map();
        const startedAt = new Date().toISOString();
        if (directory && logFile) {
          mkdirSync(directory, { recursive: true });
          writeFileSync(logFile, `${JSON.stringify({ name: guard.name, revision, attempt, startedAt })}\n`);
        }
        const attemptStart = performance.now();
        const code = await run(process.execPath, [`tests/guards/${guard.name}.mjs`, ...(guard.args ?? [])], {}, process.cwd(), logFile, GUARD_ATTEMPT_TIMEOUT_MS);
        const result = { name: guard.name, revision, attempt, code, startedAt, finishedAt: new Date().toISOString(), durationMs: performance.now() - attemptStart };
        if (directory && logFile) {
          for (const [path, signature] of diagnosticFiles(guard.diagnostics ?? [])) {
            if (before.get(path) === signature) continue;
            const target = join(directory, 'diagnostics', isAbsolute(path) ? path.slice(1) : path);
            mkdirSync(dirname(target), { recursive: true });
            copyFileSync(path, target);
          }
          appendFileSync(logFile, `\n${JSON.stringify(result)}\n`);
          writeFileSync(join(directory, 'result.json'), JSON.stringify(result, null, 2) + '\n');
        }
        attempts.push(result);
        if (code === 0) break;
      }
    }
    const passed = !buildFailed && attempts.at(-1)?.code === 0;
    const outcome = buildFailed ? 'blocked' : !passed ? 'failed' : attempts.length > 1 ? 'recovered' : 'passed';
    results.push({ name: guard.name, passed, outcome, buildFailed, attempts, durationMs: performance.now() - start, ...(guard.quarantine ? { quarantine: guard.quarantine } : {}) });
  }
  log('\nGuard results:');
  log('Result and guard | Seconds | Attempts (exit code, seconds)');
  for (const row of results) {
    const attempts = row.buildFailed ? (blocked ? 'job setup failed; guard did not run' : 'build failed; guard did not run') : row.attempts.map((attempt) => `${attempt.code}, ${(attempt.durationMs / 1000).toFixed(2)}s`).join(' / ');
    log(`${row.outcome === 'passed' ? 'PASS' : row.outcome === 'failed' ? 'FAIL' : row.outcome.toUpperCase()} ${row.name} | ${(row.durationMs / 1000).toFixed(2)} | ${attempts}`);
  }
  log(`${results.filter((row) => !row.passed).length} failed or blocked (${results.filter(failsJob).length} fail the job), ${results.filter((row) => row.outcome === 'recovered').length} recovered, ${results.filter((row) => row.outcome === 'passed').length} passed`);
  return results;
}

/** A quarantined guard's failure is reported but does not fail the job; a blocked one never ran, so it does.
 * @param {{ passed: boolean, outcome: string, quarantine?: string }} row */
function failsJob(row) {
  return !row.passed && !(row.quarantine && row.outcome === 'failed');
}

/** @param {string[]} patterns */
function diagnosticFiles(patterns) {
  const files = new Map();
  for (const path of globSync(patterns)) {
    const stat = lstatSync(path, { bigint: true });
    if (stat.isFile()) files.set(path, `${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`);
  }
  return files;
}

/** @param {string} logFile */
function failureExcerpt(logFile) {
  const lines = stripVTControlCharacters(readFileSync(logFile, 'utf8')).trimEnd().split('\n').slice(1, -1);
  const firstFailure = lines.findIndex((line) => /\bFAIL(?:ED)?\b|\b\w*Error(?: \[[^\]]+\])?:|\bERROR\b|stopped by SIG|\b[1-9]\d* style \/ \d+ render yank\(s\)/i.test(line));
  return lines.slice(firstFailure < 0 ? -12 : firstFailure, firstFailure < 0 ? undefined : firstFailure + 12)
    .filter((line) => !/\b0 style \/ \d+ render yank\(s\)/.test(line))
    .join('\n').slice(0, 2400).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const tier = args[args.indexOf('--tier') + 1];
  const shard = args.includes('--shard') ? args[args.indexOf('--shard') + 1] : undefined;
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined;
  try {
    const usage = 'Usage: node tests/run-guards.mjs --tier dev|built [--shard N/M] [--blocked] | --only <guard> [--blocked] | --list';
    const guards = JSON.parse(readFileSync(new URL('./guards.json', import.meta.url), 'utf8'));
    validateRoster(guards);
    if (args.includes('--list')) {
      console.log(listGuards(guards).join('\n'));
      process.exit(0);
    }
    if (args.includes('--only') && (!only || only.startsWith('--'))) throw new Error(usage);
    if (only === undefined && (!args.includes('--tier') || !tier || (args.includes('--shard') && !shard))) throw new Error(usage);
    if (only !== undefined && shard) throw new Error('--only runs one guard; it cannot be sharded.');
    const chosen = only === undefined ? selectGuards(guards, tier, shard) : selectGuard(guards, only);
    if (only !== undefined && args.includes('--tier') && chosen[0].tier !== tier) throw new Error(`Guard "${only}" is in tier ${chosen[0].tier}, not ${tier}.`);
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() || 'unavailable';
    mkdirSync('ci-logs/guards', { recursive: true });
    const evidenceDir = mkdtempSync('ci-logs/guards/run-');
    const results = await runGuards(chosen, { blocked: args.includes('--blocked'), evidenceDir, revision, bundles: process.env.ENGENDER_BUNDLES });
    writeFileSync(join(evidenceDir, 'results.json'), JSON.stringify({ revision, tier: only === undefined ? tier : chosen[0].tier, shard, results }, null, 2) + '\n');
    writeLedger(`guards-${chosen[0].tier}${shard ? `-${shard.replace('/', 'of')}` : ''}`, results.map((row) => ({
      kind: 'guard', name: row.name, outcome: row.outcome, attempts: row.attempts.map((attempt) => attempt.code), ...(row.quarantine ? { quarantine: row.quarantine } : {})
    })), revision);
    writeSummary([
      `Tested revision: \`${revision}\``, '', `Attempt logs and diagnostics: \`${evidenceDir}\``, '',
      '| Guard | Result | Seconds | Attempts (exit code, seconds) |', '| --- | --- | --- | --- |',
      ...results.map((row) => `| ${row.name} | ${row.outcome} | ${(row.durationMs / 1000).toFixed(2)} | ${row.buildFailed ? (args.includes('--blocked') ? 'job setup failed; guard did not run' : 'build failed; guard did not run') : row.attempts.map((attempt) => `attempt ${attempt.attempt}: exit ${attempt.code}, ${(attempt.durationMs / 1000).toFixed(2)}s`).join('; ')} |`)
    ]);
    for (const row of results.filter((row) => !row.passed)) {
      const guard = guards.find((/** @type {Guard} */ candidate) => candidate.name === row.name);
      if (guard) writeSummary(['', `Run ${row.name} locally: \`${guardReproCommand(guard)}\``]);
    }
    for (const row of results) {
      for (const attempt of row.attempts.filter((attempt) => attempt.code !== 0)) {
        const logFile = join(evidenceDir, row.name, `attempt-${attempt.attempt}`, 'output.log');
        writeSummary([
          '', `Failed case output: ${row.name}, attempt ${attempt.attempt}`, '',
          `Full log in the artifact: \`${relative('ci-logs', logFile)}\``, '',
          '<pre>', failureExcerpt(logFile), '</pre>'
        ]);
      }
    }
    const quarantined = results.filter((row) => row.quarantine && row.outcome === 'failed');
    if (quarantined.length) {
      writeSummary(['', '### Quarantined guards that failed (the job stays green)', '', '| Guard | Ticket |', '| --- | --- |', ...quarantined.map((row) => `| ${row.name} | ${row.quarantine} |`)]);
    }
    process.exitCode = results.some(failsJob) ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
