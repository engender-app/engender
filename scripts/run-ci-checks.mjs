import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execute, reproCommand, writeSummary } from './check-process.mjs';

/** @typedef {{ id: string, name: string, command: string, args: string[], requires?: string[], cwd?: string, env?: NodeJS.ProcessEnv }} Check */

/** @type {Record<string, Check[]>} */
export const CI_CHECKS = {
  node: [
    { id: 'ai-directories', name: 'Untracked docs, assistant notes and local evidence', command: 'npm', args: ['run', 'check:ai-directories'] },
    { id: 'build', name: 'Production build', command: 'node', args: ['scripts/bundle.mjs', 'use', 'production'] },
    { id: 'types', name: 'Svelte and TypeScript', command: 'npm', args: ['run', 'check'], requires: ['build'] },
    { id: 'node', name: 'Node tier (UTC)', command: 'npm', args: ['test', '--', '--maxWorkers=2'], env: { TZ: 'UTC' }, requires: ['build'] },
    { id: 'node-warsaw', name: 'Node tier (Europe/Warsaw, date and time code)', command: 'node', args: ['scripts/run-zone-tests.mjs'], env: { TZ: 'Europe/Warsaw' }, requires: ['build'] },
    { id: 'copy', name: 'Message catalogues and user-facing literals', command: 'npm', args: ['run', 'check:copy'] },
    { id: 'packs', name: 'Pack language', command: 'npm', args: ['run', 'check:packs'] },
    { id: 'pack-keys', name: 'Pack keys kept since the last release', command: 'npm', args: ['run', 'check:pack-keys'] },
    { id: 'comments', name: 'Internal references in source comments', command: 'npm', args: ['run', 'check:comments'] },
    { id: 'licences', name: 'Dependency licences', command: 'npm', args: ['run', 'check:licences'] },
    { id: 'workflows', name: 'Workflow lint (actionlint, zizmor)', command: 'npm', args: ['run', 'check:workflows'] },
    { id: 'classes', name: 'screens.css single-consumer classes', command: 'npm', args: ['run', 'check:screens-classes'] },
    { id: 'progressive-release', name: 'Progressive release evidence', command: 'npm', args: ['run', 'check:progressive-release'] },
    { id: 'budget', name: 'First-load budget', command: 'npm', args: ['run', 'check:first-load-budget'], requires: ['build'] }
  ],
  android: [
    { id: 'build', name: 'Android production build', command: 'node', args: ['scripts/bundle.mjs', 'use', 'production'] },
    { id: 'sync', name: 'Capacitor sync', command: 'npx', args: ['cap', 'sync', 'android'], requires: ['build'] },
    { id: 'jvm', name: 'Android JVM unit tests', command: './gradlew', args: [':app:testDebugUnitTest'], cwd: 'android', requires: ['sync'] },
    { id: 'lint', name: 'Android lint', command: './gradlew', args: [':app:lintDebug'], cwd: 'android', requires: ['sync'] },
    { id: 'policy', name: 'Android dependency policy', command: 'node', args: ['scripts/check-android-dependencies.mjs'], requires: ['sync'] },
    { id: 'apk', name: 'Unsigned debug APK', command: './gradlew', args: [':app:assembleDebug'], cwd: 'android', requires: ['sync'] },
    { id: 'preserve-apk', name: 'Preserve debug APK', command: 'node', args: ['scripts/preserve-debug-apk.mjs'], requires: ['apk'] },
    { id: 'fdroid', name: 'F-Droid rebuild attempt', command: 'node', args: ['scripts/fdroid-rebuild-report.mjs'], requires: ['sync'] }
  ]
};

/** What `npm run verify` runs: the screenshots job of CI, then its node job. */
export const VERIFY_CHECKS = [
  { id: 'screenshots', name: 'Screenshots are fresh', command: 'node', args: ['scripts/screenshots.mjs', '--check'] },
  ...CI_CHECKS.node
];

/** @type {Record<string, Check[]>} */
const TIERS = { ...CI_CHECKS, verify: VERIFY_CHECKS };

/** One check by id, run on its own so without its prerequisites; every check when `only` is not given. @param {Check[]} checks @param {string | undefined} only */
export function selectChecks(checks, only) {
  if (only === undefined) return checks;
  const check = checks.find((candidate) => candidate.id === only);
  if (!check) throw new Error(`Unknown check "${only}". Checks: ${checks.map((candidate) => candidate.id).join(', ')}`);
  return [{ ...check, requires: [] }];
}

/** @param {Check[]} checks @param {{ run?: typeof execute, log?: (line: string) => void, blocked?: boolean }} options */
export async function runChecks(checks, { run = execute, log = console.log, blocked = false } = {}) {
  /** @type {{ id: string, name: string, outcome: string, code: number | null, durationMs: number, reason: string }[]} */
  const results = [];
  for (const check of checks) {
    const missing = (check.requires ?? []).filter((id) => results.find((result) => result.id === id)?.outcome !== 'passed');
    if (blocked || missing.length) {
      results.push({ id: check.id, name: check.name, outcome: 'blocked', code: null, durationMs: 0, reason: blocked ? 'job setup failed' : `prerequisites did not pass: ${missing.join(', ')}` });
      continue;
    }
    log(`\nCheck: ${check.name}`);
    const start = performance.now();
    const code = await run(check.command, check.args, check.env ?? {}, check.cwd ? resolve(check.cwd) : process.cwd());
    results.push({ id: check.id, name: check.name, outcome: code === 0 ? 'passed' : 'failed', code, durationMs: performance.now() - start, reason: '' });
  }
  log('\nCI check results:');
  for (const result of results) {
    const status = result.outcome === 'passed' ? 'PASS' : result.outcome === 'failed' ? 'FAIL' : 'BLOCKED';
    log(`${status} ${result.name} | ${(result.durationMs / 1000).toFixed(2)}s | ${result.reason || `exit ${result.code}`}`);
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const tier = args[args.indexOf('--tier') + 1];
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] ?? '' : undefined;
  try {
    if (!args.includes('--tier') || !TIERS[tier]) throw new Error('Usage: node scripts/run-ci-checks.mjs --tier node|android|verify [--only <check>] [--blocked]');
    const results = await runChecks(selectChecks(TIERS[tier], only), { blocked: args.includes('--blocked') });
    writeSummary([
      '| Check | Result | Seconds | Detail |', '| --- | --- | --- | --- |',
      ...results.map((result) => `| ${result.name} | ${result.outcome} | ${(result.durationMs / 1000).toFixed(2)} | ${result.reason || `exit ${result.code}`} |`)
    ]);
    const failed = TIERS[tier].filter((check) => results.find((result) => result.id === check.id)?.outcome === 'failed');
    if (failed.length) writeSummary(['', 'Run a failed check locally:', '', ...failed.map((check) => `- ${check.name}: \`${reproCommand(check)}\``)]);
    process.exitCode = results.some((result) => result.outcome !== 'passed') ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
