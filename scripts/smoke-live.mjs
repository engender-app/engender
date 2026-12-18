/* Does the deployed app run? deploy-web.sh proves the served bytes match the
   release and Live integrity repeats that hourly, but neither opens the page.
   This does: it loads a live origin in Chromium and requires that the app
   boots to a first screen, that its service worker reaches `activated`, and
   that no CSP violation, uncaught error or console error is logged on the way.

   Usage: node scripts/smoke-live.mjs <origin> [--rollback <command>]
   On failure it prints the problems, writes them and the rollback command to
   the job summary, and exits 1. It never rolls back: that stays a person's call. */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { resolveChromiumPath } from '../tests/chromium-path.mjs';

/** Boot states that are a screen the user can act on. `booting` is not done
    and `error` is the app's own failure notice. */
export const FIRST_SCREEN_STATES = ['needs-setup', 'needs-unlock', 'needs-authentication', 'needs-device-recovery', 'ready'];

/** @param {{ boot: string | null, worker: string | null, violations: string[], errors: string[] }} seen
 *  @returns {string[]} */
export function problemsIn(seen) {
  const problems = [];
  if (!seen.boot) problems.push('the app never published a boot state');
  else if (!FIRST_SCREEN_STATES.includes(seen.boot)) problems.push(`the app stopped at boot state "${seen.boot}", not a first screen`);
  if (seen.worker !== 'activated') problems.push(`the service worker is ${seen.worker ?? 'not registered'}, not activated`);
  for (const violation of [...new Set(seen.violations)]) problems.push(`CSP violation: ${violation}`);
  const errors = [...new Set(seen.errors)];
  for (const error of errors.slice(0, 5)) problems.push(`error: ${error}`);
  if (errors.length > 5) problems.push(`${errors.length - 5} more distinct errors`);
  return problems;
}

/** @param {string[]} problems @param {string} origin @param {string | null} rollback */
export function summaryFor(problems, origin, rollback) {
  const lines = [`### Live smoke failed: ${origin}`, '', ...problems.map((problem) => `- ${problem}`), ''];
  lines.push('The release is deployed and was **not** rolled back.');
  if (rollback) lines.push('', 'To go back to the previous release, on the VPS:', '', '```', rollback, '```');
  return `${lines.join('\n')}\n`;
}

/** @param {string} origin @param {{ settleMs?: number }} [options] */
export async function smoke(origin, { settleMs = 60000 } = {}) {
  const browser = await chromium.launch({ executablePath: resolveChromiumPath(), headless: true, args: ['--disable-crash-reporter', '--disable-breakpad'] });
  try {
    const page = await (await browser.newContext()).newPage();
    /** @type {string[]} */ const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.addInitScript(() => {
      // @ts-expect-error read back below
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        // @ts-expect-error read back below
        window.__violations.push(`${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`);
      });
    });
    await page.goto(origin, { waitUntil: 'load', timeout: settleMs });
    const states = FIRST_SCREEN_STATES.map((state) => `[data-boot="${state}"]`).join(', ');
    await page.waitForSelector(states, { timeout: settleMs }).catch(() => {});
    const workerState = () => page.evaluate(async () => (await navigator.serviceWorker?.getRegistration())?.active?.state ?? null);
    for (const end = Date.now() + settleMs; Date.now() < end && (await workerState()) !== 'activated';) await page.waitForTimeout(500);
    const seen = await page.evaluate(() => ({
      boot: document.querySelector('[data-boot]')?.getAttribute('data-boot') ?? null,
      // @ts-expect-error set by the init script
      violations: /** @type {string[]} */ (window.__violations)
    }));
    return { ...seen, worker: await workerState(), errors };
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const origin = args[0];
  const at = args.indexOf('--rollback');
  const rollback = at === -1 ? null : args[at + 1] ?? null;
  if (!origin || origin.startsWith('--')) {
    console.error('Usage: node scripts/smoke-live.mjs <origin> [--rollback <command>]');
    process.exit(2);
  }
  const seen = await smoke(origin);
  const problems = problemsIn(seen);
  if (problems.length === 0) {
    console.log(`${origin}: booted (${seen.boot}), service worker activated, no CSP violation or error.`);
  } else {
    console.error(`${origin}: live smoke failed`);
    for (const problem of problems) console.error(`  ${problem}`);
    for (const problem of problems) console.error(`::error title=Live smoke failed::${origin}: ${problem}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryFor(problems, origin, rollback));
    process.exit(1);
  }
}
