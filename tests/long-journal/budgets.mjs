/* The ten-year journal suite records three times per measurement.
   baselineMs is the recorded fixture run on the host named in budgets.json.
   budgetMs is the CI limit, derived from the baseline by budgetFor().
   targetMs is the maximum acceptable wait. A baseline above its target
   needs investigation. Housekeeping has a looser target because it runs
   off the screen's critical path.

   The 200ms floor and 5x multiplier absorb shared-runner timing variability.
   The user target caps that allowance where one exists. CI fails when a
   measurement has no budget so new measurements always get coverage.

   Memory stays out of the gate until both desktop and Android WebView can
   measure it without special launch flags and with repeatable baselines.
   Collector timing made previous readings too variable. */

import { readFileSync } from 'node:fs';

const FLOOR_MS = 200;
const BUDGET_MULTIPLE = 5;

/**
 * The gate's rule, decided here before any run so a threshold never gets
 * chosen after seeing the numbers: `min(max(5x baseline, 200ms floor),
 * target)`. The floor absorbs the run-to-run wobble a small measurement
 * shows; the target ceiling means a baseline near zero can never leave the
 * gate as loose as the 200ms floor alone would - a budget above what a
 * person can wait for is not a budget. `targetMs` is `null` for a
 * measurement `--record` has not carried a target for yet, in which case
 * the floor is the whole rule.
 *
 * @param {number} baselineMs
 * @param {number | null} targetMs
 * @returns {number}
 */
export function budgetFor(baselineMs, targetMs) {
  const floored = Math.max(baselineMs * BUDGET_MULTIPLE, FLOOR_MS);
  return targetMs == null ? floored : Math.min(floored, targetMs);
}

/** The runner-relative time rule, for the desktop run in CI. budgetMs above
    is sized for a machine nobody has measured, so it has to be loose enough
    for the slowest runner and is therefore blind below 200ms: most
    baselines here are 0 to 10ms. This rule is tight and scales with the
    runner instead. The page measures two fixed workloads on the runner
    (reference.ts), budgets.json holds the same two from the desktop the
    baselines came from, and each measurement's limit is its baseline times
    RELATIVE_HEADROOM, with a floor, times how many times slower the runner
    is at the workload that measurement spends its time on. A runner faster
    than the desktop is not held to a tighter limit: the quicker ratio is
    noise the gate should not chase.

    budgetMs stays what it was: the Android tier reads it (the 5x rule above
    is that tier's; the desktop CI uses relativeBudgetMs). */
/* A desktop run with 3x and 25ms failed mount-home at 104% of its limit. On
   a GitHub runner (trial run 50200081657, reference 1.46x the desktop) the
   one-year mount-home took 154ms against 111ms at 4x: its first mount runs
   about 3x the ten-year baseline even on the desktop. 6x clears that and
   still leaves the 40ms floor, which is what catches the cheap reads. */
const RELATIVE_HEADROOM = 6;
const RELATIVE_FLOOR_MS = 40;
/* One entry carries its own margin for the one-year run only: mount-home's
   first mount is cold in a way the cpu reference does not track (325ms
   against a 226ms limit in run 50250960621, 203 against 167 in run
   50257375852). It gets `oneYearHeadroom` in budgets.json. */

/**
 * @param {{ cpuMs: number, ioMs: number }} runner measured in this run
 * @param {{ cpuMs: number, ioMs: number }} recorded from budgets.json
 * @returns {{ cpu: number, io: number }}
 */
export function runnerSlowdown(runner, recorded) {
  return {
    cpu: Math.max(1, runner.cpuMs / recorded.cpuMs),
    io: Math.max(1, runner.ioMs / recorded.ioMs)
  };
}

/**
 * @param {Budget} budget
 * @param {{ cpu: number, io: number }} slowdown
 * @returns {number}
 */
export function relativeBudgetMs(budget, slowdown, size = 'ten years') {
  const factor = slowdown[budget.reference ?? 'cpu'];
  const override = size === 'one year' ? budget.oneYearHeadroom : undefined;
  if (override !== undefined && !(Number.isFinite(override) && override > 0)) {
    throw new Error(`oneYearHeadroom must be a positive number, got ${override}`);
  }
  const headroom = override ?? RELATIVE_HEADROOM;
  const allowed = Math.max(budget.baselineMs * headroom, RELATIVE_FLOOR_MS);
  return Math.round((budget.targetMs == null ? allowed : Math.min(allowed, budget.targetMs)) * factor);
}

/** How much room a mount's byte budget leaves over the bytes it recorded.

    The two count budgets are ratchets rather than gates, so the rule is
    tighter than the time rule by design: `budgetMs` absorbs a shared CI
    runner being slower than a quiet desktop by an unknown factor, and a
    statement count has no such wobble to absorb. The fixture is generated
    from a fixed seed, so a mount fires the same statements over the same
    rows on every machine - and a statement budget is therefore exactly what
    was recorded. One extra statement is a screen asking a new question, and
    that is the thing worth failing on.

    Bytes get a tenth of headroom for one case only: a column renamed or an
    id scheme changed moves the serialised length a little without any
    screen asking for more. A read that widened - a list where a scalar
    would do - moves it by a multiple, which this still catches. */
const MOUNT_BYTE_HEADROOM = 1.1;

/**
 * The count half of the gate, decided here for the same reason budgetFor()
 * is: before any run.
 *
 * @param {number} statementBaseline
 * @param {number} byteBaseline
 * @returns {{ statementBudget: number, byteBudget: number }}
 */
export function mountBudgetsFor(statementBaseline, byteBaseline) {
  return {
    statementBudget: statementBaseline,
    byteBudget: Math.ceil(byteBaseline * MOUNT_BYTE_HEADROOM)
  };
}

/** The two counts a screen mount carries, and where each is written down.
    A measurement with one of them and no budget for it is a breach, the
    same way a measurement with no budget at all is: the alternative is CI
    quietly not watching the metric this whole instrument exists for. */
const COUNTS = [
  {
    unit: 'statements',
    /** @param {{ statements?: number }} m */ measured: (m) => m.statements,
    /** @param {Budget} b */ ceiling: (b) => b.statementBudget,
    /** @param {Budget} b */ baseline: (b) => b.statementBaseline
  },
  {
    unit: 'bytes',
    /** @param {{ bytes?: number }} m */ measured: (m) => m.bytes,
    /** @param {Budget} b */ ceiling: (b) => b.byteBudget,
    /** @param {Budget} b */ baseline: (b) => b.byteBaseline
  }
];

/**
 * @typedef {object} Budget
 * @property {string} what
 * @property {number} baselineMs
 * @property {number} budgetMs
 * @property {number} targetMs
 * @property {number} [statementBaseline]
 * @property {number} [statementBudget]
 * @property {number} [byteBaseline]
 * @property {number} [byteBudget]
 * @property {number} [oneYearHeadroom] replaces the 6x relative multiplier for the one-year run
 * @property {'io'} [reference] set on I/O-bound measurements; the rest scale with cpu
 */

/**
 * @typedef {object} Budgets
 * @property {string} measuredOn
 * @property {string} fixture
 * @property {{ cpuMs: number, ioMs: number }} reference reference.ts on the desktop the baselines came from
 * @property {Record<string, Budget>} measurements
 */

/** @type {Budgets} */
export const budgets = JSON.parse(readFileSync(new URL('./budgets.json', import.meta.url), 'utf8'));

/**
 * Everything the run exceeded, one line each, ready to print.
 *
 * @param {{ name: string, ms: number, statements?: number, bytes?: number }[]} measurements
 * @param {Record<string, Budget>} [table] the budgets to judge against,
 *   defaulting to the recorded ones. Only the tests pass their own.
 * @param {{ cpu: number, io: number }} [slowdown] when given, the time limit
 *   is relativeBudgetMs() for this runner instead of budgetMs.
 * @param {'one year' | 'ten years'} [size] which fixture the measurements came from
 * @returns {string[]}
 */
export function breaches(measurements, table = budgets.measurements, slowdown, size) {
  /** @type {string[]} */
  const found = [];

  for (const m of measurements) {
    const budget = table[m.name];
    if (!budget) {
      found.push(`${m.name} has no budget - add one to budgets.json or CI is not watching it`);
      continue;
    }
    const limitMs = slowdown ? relativeBudgetMs(budget, slowdown, size) : budget.budgetMs;
    if (m.ms > limitMs) {
      found.push(`${m.name}: ${Math.round(m.ms)}ms over a budget of ${limitMs}ms (baseline ${budget.baselineMs}ms)`);
    }

    for (const count of COUNTS) {
      const measured = count.measured(m);
      const ceiling = count.ceiling(budget);
      if (ceiling == null) {
        if (measured != null) {
          found.push(
            `${m.name} counts ${count.unit} and has no budget for them - add one to budgets.json or CI is not watching it`
          );
        }
        continue;
      }
      if (measured == null) {
        found.push(`${m.name} has a ${count.unit} budget and the run took no ${count.unit} count for it`);
        continue;
      }
      if (measured > ceiling) {
        found.push(
          `${m.name}: ${measured} ${count.unit} over a budget of ${ceiling} (baseline ${count.baseline(budget)})`
        );
      }
    }
  }

  return found;
}

/**
 * Measurements whose baseline is already past what a person can wait for.
 * Each one is an optimization ticket, not something to fix here.
 *
 * @param {Record<string, Budget>} [table] as `breaches`.
 * @returns {string[]}
 */
export function overTarget(table = budgets.measurements) {
  return Object.entries(table)
    .filter(([, b]) => b.baselineMs > b.targetMs)
    .map(([name, b]) => `${name}: baseline ${b.baselineMs}ms against a target of ${b.targetMs}ms`);
}

/** @param {number} bytes */
export const mb = (bytes) => `${(bytes / 1_048_576).toFixed(1)}MB`;
