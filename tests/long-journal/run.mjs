/* Run the one- and ten-year benchmark with npm run benchmark:long-journal.
   Its separate job keeps about 90 seconds and 390 MB of fixture work
   outside the correctness tier. Default mode gates timing and scaling.
   --record prints values for budgets.json without enforcing budgets. */
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
import { createReporter, launchChromium } from '../browser-harness.mjs';
import { readyAttr, resultGlobal } from '../probe-handshake.mjs';
import { breaches, budgetFor, budgets, mb, mountBudgetsFor, overTarget, relativeBudgetMs, runnerSlowdown } from './budgets.mjs';

const NAME = 'long-journal';

const here = dirname(fileURLToPath(import.meta.url));
const recording = process.argv.includes('--record');
const { fail, finish } = createReporter();

/* Original workers have closed by publication. Resource entries below cannot
   recover their WASM compilation or OPFS timings.
   The replay uses the remaining ten-year fixture and does not replace a score. */
async function captureBootDiagnostics(page, result, browser) {
  const scoredBoots = [result.oneYear, result].map((run) => ({
    entries: run.summary.entries,
    window: run.bootWindow,
    ms: run.measurements.find((measurement) => measurement.name === 'boot-ready').ms
  }));
  const report = {
    scoredBoots, browser: browser.version(), source: process.env.GITHUB_SHA ?? null,
    host: { node: process.version, cpus: cpus().length, cpuModel: cpus()[0]?.model, freeMemory: freemem(), totalMemory: totalmem(), loadAverage: loadavg() },
    limits: 'Environment is captured after measurement. WASM compilation and OPFS stages are unavailable; replay cannot establish the earlier one-year cause.'
  };
  let timeout;
  let expired = false;
  const capture = async () => {
    const document = await page.evaluate(async (windows) => {
      const overlaps = (entry) => windows.some((window) =>
        entry.startTime <= window.readyAt && entry.startTime + Math.max(0, entry.duration) >= window.startedAt);
      const longTasks = await new Promise((resolve) => {
        const entries = [];
        let droppedEntriesCount = null;
        const observer = new PerformanceObserver((list, _observer, options) => {
          entries.push(...list.getEntries());
          droppedEntriesCount = options?.droppedEntriesCount ?? null;
        });
        try { observer.observe({ type: 'longtask', buffered: true }); }
        catch (error) { resolve({ unavailable: String(error) }); return; }
        setTimeout(() => {
          observer.disconnect();
          resolve({
            retainedCount: entries.length, droppedEntriesCount,
            limits: 'Only retained buffered tasks are available; unknown or nonzero drops cannot rule out earlier tasks.',
            entries: entries.filter(overlaps).slice(0, 64).map((entry) => ({ start: entry.startTime, duration: entry.duration }))
          });
        }, 100);
      });
      return {
        timeOrigin: performance.timeOrigin, userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory, longTasks,
        resources: performance.getEntriesByType('resource').filter(overlaps).slice(0, 64).map((entry) => ({
          path: new URL(entry.name).pathname, start: entry.startTime, duration: entry.duration,
          responseStart: entry.responseStart, responseEnd: entry.responseEnd,
          initiator: entry.initiatorType, transferSize: entry.transferSize
        }))
      };
    }, scoredBoots.map((run) => run.window));
    if (expired) return;
    report.document = document;
    const replay = await page.evaluate(async (root) => {
      const [{ boot }, { createEncryptedWebSqlite }, { PROBE_DATA_KEY }] = await Promise.all([
        import(`/@fs${root}/src/lib/data/sqlite/boot.ts`),
        import(`/@fs${root}/src/lib/data/sqlite/mc-driver.ts`),
        import(`/@fs${root}/tests/browser-tier/fresh-origin.ts`)
      ]);
      const sqlite = createEncryptedWebSqlite('long-journal.sqlite3', PROBE_DATA_KEY);
      const operations = [];
      const timed = async (method, run) => {
        const started = performance.now();
        try { return await run(); }
        finally { operations.push({ method, duration: performance.now() - started }); }
      };
      const driver = { ...sqlite.driver };
      for (const method of ['exec', 'query', 'getUserVersion']) {
        driver[method] = (...args) => timed(method, () => sqlite.driver[method](...args));
      }
      const fileOps = {
        ...sqlite.fileOps,
        cleanupPreMigrationCopy: () => timed('cleanupPreMigrationCopy', () => sqlite.fileOps.cleanupPreMigrationCopy())
      };
      const started = performance.now();
      try {
        const reopened = await boot({ createDriver: () => driver, fileOps });
        return {
          fixture: 'remaining ten-year journal; browser and Vite caches retained',
          ms: performance.now() - started, phase: reopened.phase,
          error: reopened.phase === 'error' ? String(reopened.error) : null, operations
        };
      } finally { await sqlite.driver.close().catch(() => {}); }
    }, resolve(here, '../..'));
    if (!expired) report.replay = replay;
  };
  try {
    const deadline = new Promise((_resolve, reject) => {
      timeout = setTimeout(() => {
        expired = true;
        reject(new Error('Boot diagnostics exceeded 10 seconds'));
      }, 10_000);
    });
    await Promise.race([capture(), deadline]);
  } catch (error) { report.error = String(error); }
  finally { clearTimeout(timeout); }
  mkdirSync('ci-logs', { recursive: true });
  const output = `ci-logs/long-journal-boot-${Date.now()}-${process.pid}.json`;
  writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(`Boot diagnostic replay: ${output}`);
}

const server = await createServer({
  configFile: `${here}/long-journal.vite.config.ts`,
  server: { port: 0 }
});
await server.listen();
const port = server.config.server.port;

const browser = await launchChromium();
console.log(`Runtime: Chromium ${browser.version()}, Node ${process.version}, ${cpus()[0]?.model}`);
const context = await browser.newContext();
const page = await context.newPage();
const startupEvents = [];
const workerIds = new WeakMap();
let nextWorkerId = 0;
let startupEventCount = 0;
const startupStartedAt = performance.now();
const retainStartupEvent = (kind, detail, workerId) => {
  startupEventCount++;
  startupEvents.push({ at: performance.now() - startupStartedAt, kind, detail: String(detail).slice(0, 4096),
    ...(workerId === undefined ? {} : { workerId }) });
  if (startupEvents.length > 128) startupEvents.shift();
};
context.on('requestfailed', (request) =>
  retainStartupEvent('request-failed', `${request.method()} ${request.url()} ${request.failure()?.errorText}`));
context.on('response', (response) => {
  if (response.status() >= 400) retainStartupEvent('http-error', `${response.status()} ${response.url()}`);
});
page.on('framenavigated', (frame) => {
  if (frame === page.mainFrame()) retainStartupEvent('navigation', frame.url());
});
page.on('worker', (worker) => {
  // URLs repeat across fixture connections; IDs pair each close with its start.
  const id = ++nextWorkerId;
  workerIds.set(worker, id);
  retainStartupEvent('worker-started', worker.url(), id);
  worker.on('close', () => retainStartupEvent('worker-closed', worker.url(), id));
});
page.on('console', (message) => {
  if (message.type() === 'error' || message.type() === 'warning') {
    retainStartupEvent(`console-${message.type()}`, message.text());
  }
  if (message.type() === 'error') console.log('  browser error:', message.text());
});

async function captureStartupFailure(error) {
  const report = {
    error: String(error).slice(0, 4096), browser: browser.version(), source: process.env.GITHUB_SHA ?? null,
    host: { node: process.version, cpus: cpus().length, cpuModel: cpus()[0]?.model, freeMemory: freemem(), totalMemory: totalmem(), loadAverage: loadavg() },
    eventCount: startupEventCount, events: [...startupEvents], workers: page.workers().slice(-128).map((worker) => ({ id: workerIds.get(worker), url: worker.url() })),
    limits: 'Events retain the last 128 observations. Worker IDs are stable within this run. Resources are document entries, not worker timings. Generation counters cover entry writes and photo creation; other fixture operations are not counted. A final stage locates unfinished work but does not establish its cause.'
  };
  let timeout;
  try {
    report.document = await Promise.race([
      page.evaluate((readyAttribute) => ({
        url: location.href, readyState: document.readyState,
        ready: document.body.hasAttribute(readyAttribute),
        stage: document.body.getAttribute('data-long-journal-stage'),
        fixtureDays: document.body.getAttribute('data-long-journal-days'),
        capturedAt: performance.now(), progress: window.__longJournalProgress ?? null,
        timeOrigin: performance.timeOrigin, userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory,
        crossOriginIsolated,
        resources: performance.getEntriesByType('resource').slice(-128).map((entry) => ({
          path: new URL(entry.name).pathname, start: entry.startTime, duration: entry.duration,
          responseStart: entry.responseStart, responseEnd: entry.responseEnd,
          initiator: entry.initiatorType, transferSize: entry.transferSize
        }))
      }), readyAttr(NAME)),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Startup failure snapshot exceeded 5 seconds')), 5_000);
      })
    ]);
  } catch (error) { report.snapshotError = String(error); }
  finally { clearTimeout(timeout); }
  mkdirSync('ci-logs', { recursive: true });
  const output = `ci-logs/long-journal-startup-${Date.now()}-${process.pid}.json`;
  writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(`Startup failure diagnostics: ${output}`);
}

/* Fail on pageerror during probe setup. An import error otherwise waits
   behind the five-minute allowance for generating the ten-year fixture.
   The continuous walkthrough collects page errors across its flows. */
let onPageError;
page.on('pageerror', (error) => {
  retainStartupEvent('pageerror', error.stack ?? error.message);
  onPageError?.(error);
});

console.log('Generating one year and ten years of Journal and measuring both. Around 90 seconds.\n');
const startedAt = performance.now();

let result;
try {
  const failure = new Promise((_resolve, reject) => {
    onPageError = reject;
  });
  await Promise.race([
    (async () => {
      await page.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector(`body[${readyAttr(NAME)}]`, { state: 'attached', timeout: 5 * 60_000 });
    })(),
    failure
  ]);
  result = await page.evaluate((key) => window[key], resultGlobal(NAME));
  if (!result?.error && (process.argv.includes('--diagnostics') || (!recording &&
    [result.oneYear, result].some((run) => run.measurements.some((measurement) =>
      measurement.name === 'boot-ready' && measurement.ms > budgets.measurements['boot-ready'].budgetMs))))) {
    try { await captureBootDiagnostics(page, result, browser); }
    catch (error) { console.log(`Boot diagnostics failed: ${error}`); }
  }
} catch (error) {
  result = { error: error?.message ?? String(error) };
} finally {
  onPageError = undefined;
  if (result?.error) {
    try { await captureStartupFailure(result.error); }
    catch (error) { console.log(`Startup failure diagnostics failed: ${error}`); }
  }
  await browser.close();
  await server.close();
}

if (result?.error) {
  fail('the benchmark ran', result.error);
  finish('');
  process.exit(1);
}

const { summary, measurements, generatedInMs, photoBytes, oneYear, scaling, reference } = result;

console.log(`One-year fixture: ${oneYear.summary.entries} entries, ${oneYear.summary.photos} photos (${mb(oneYear.photoBytes)}), written in ${(oneYear.generatedInMs / 1000).toFixed(1)}s.`);
console.log(`Size ratio: ${scaling.sizeRatio.toFixed(2)}x entries; time-growth limit ${scaling.limit.toFixed(2)}x. Desktop elapsed ${((performance.now() - startedAt) / 1000).toFixed(1)}s.`);

console.log(
  `Fixture: ${summary.entries} entries over ${summary.lastEpochDay - summary.firstEpochDay + 1} days ` +
    `(${summary.daysWithEntries} with entries), ${summary.photos} photos (${mb(photoBytes)}), ` +
    `${summary.labResults} lab results, ${summary.milestones} milestones, ` +
    `${summary.regionEuphoriaEntries} region-euphoria entries, ${summary.hairStagings} hair stagings, ` +
    `${summary.doseEvents} dose events. ` +
    `Written in ${(generatedInMs / 1000).toFixed(0)}s.`
);
console.log('Desktop query timing is not Android frame or decode performance.\n');

const pad = (text, width) => String(text).padEnd(width);
const kb = (bytes) => `${(bytes / 1024).toFixed(1)}KB`;
const widest = Math.max(...measurements.map((m) => m.what.length));

for (const m of measurements) {
  const budget = budgets.measurements[m.name];
  const against = budget ? `  budget ${budget.budgetMs}ms` : '  NO BUDGET';
  const pair = scaling.measurements.find((pair) => pair.name === m.name);
  console.log(`  ${pad(m.what, widest)}  1y ${pair.oneYearMs.toFixed(2)}ms  10y ${pair.tenYearMs.toFixed(2)}ms  ${pair.ratio.toFixed(2)}x${recording ? '' : against}`);
  console.log(`  ${pad('', widest)}  ${m.detail}`);
  /* A screen mount's own line, because time is the least of what it says:
     the statements are round trips through a serialising boundary and the
     bytes are what that boundary carries. */
  if (m.statements != null) {
    const small = oneYear.measurements.find((measurement) => measurement.name === m.name);
    const counts = `1y ${small?.statements} statements, ${kb(small?.bytes)}; 10y ${m.statements} statements, ${kb(m.bytes)} across the driver seam`;
    const ceilings =
      budget?.statementBudget != null ? `  budget ${budget.statementBudget} statements, ${kb(budget.byteBudget)}` : '';
    console.log(`  ${pad('', widest)}  ${counts}${recording ? '' : ceilings}`);
  }
}
console.log('');

const referenceLine = (run) => `cpu ${run.reference.cpuMs.toFixed(0)}ms, io ${run.reference.ioMs.toFixed(0)}ms`;
console.log(`Runner reference, one year: ${referenceLine(oneYear)}; ten years: ${referenceLine(result)}.`);

if (recording) {
  console.log(`budgets.json "reference" (the ten-year page's, best of 3): ${JSON.stringify({ cpuMs: Math.round(reference.cpuMs), ioMs: Math.round(reference.ioMs) })}\n`);
  /* budgetFor()'s rule, for the reason budgets.mjs sets out: a 5x time
     budget with a 200ms floor, capped at the target. Computed from the
     rounded baseline rather than the raw measurement, so the file
     reproduces its own rule when someone checks it. */
  console.log('budgets.json measurements, with budgetFor()\'s rule:\n');
  console.log(
    JSON.stringify(
      Object.fromEntries(
        measurements.map((m) => {
          const baselineMs = Math.round(m.ms);
          const targetMs = budgets.measurements[m.name]?.targetMs ?? null;
          return [
            m.name,
            {
              what: m.what,
              baselineMs,
              budgetMs: budgetFor(baselineMs, targetMs),
              targetMs,
              // Only a screen mount carries these, and mountBudgetsFor()'s
              // rule is applied here for the same reason budgetFor()'s is.
              ...(m.statements == null
                ? {}
                : {
                    statementBaseline: m.statements,
                    byteBaseline: m.bytes,
                    ...mountBudgetsFor(m.statements, m.bytes)
                  })
            }
          ];
        })
      ),
      null,
      2
    )
  );
  process.exit(0);
}

/* Each size is judged against the speed its own page measured, on this
   runner, a minute before the measurements. */
const judged = [
  { size: 'one year', list: oneYear.measurements, runner: oneYear.reference },
  { size: 'ten years', list: measurements, runner: reference }
];
/* A reference this far off the desktop is a broken runner or a broken
   reference; every limit would widen with it and the gate would pass on
   anything. */
const MAX_PLAUSIBLE_SLOWDOWN = 10;
for (const { size, list, runner } of judged) {
  const slowdown = runnerSlowdown(runner, budgets.reference);
  console.log(`${size}: this runner is ${slowdown.cpu.toFixed(2)}x the desktop at cpu work and ${slowdown.io.toFixed(2)}x at file I/O.`);
  if (Math.max(slowdown.cpu, slowdown.io) > MAX_PLAUSIBLE_SLOWDOWN) {
    fail(`${size} runner reference`, `${slowdown.cpu.toFixed(1)}x cpu, ${slowdown.io.toFixed(1)}x io: over ${MAX_PLAUSIBLE_SLOWDOWN}x, so the limits are not trusted`);
  }
  for (const line of breaches(list, undefined, slowdown, size)) fail(`${size} within budget`, line);
  // Where each limit sits against what was measured, for tuning from real runs.
  for (const m of list) {
    const budget = budgets.measurements[m.name];
    if (!budget) continue;
    const limit = relativeBudgetMs(budget, slowdown, size);
    if (m.ms >= limit / 2) console.log(`::notice title=${size} ${m.name}::${Math.round(m.ms)}ms of ${limit}ms (${((m.ms / limit) * 100).toFixed(0)}%), baseline ${budget.baselineMs}ms`);
  }
}
for (const line of scaling.breaches) fail('within scaling limit', line);

const past = overTarget();
if (past.length) {
  console.log('Baselines already past what a person can wait for. Each of these has a ticket:');
  for (const line of past) console.log(' ', line);
}

const failures = finish('BOTH SIZES ARE WITHIN BUDGET AND SCALING LIMIT');
process.exit(failures ? 1 : 0);
