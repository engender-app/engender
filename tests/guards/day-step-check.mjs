/* A day steps to its neighbours and Back still leaves the day. Run with node. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium, untilSplashLets } from '../browser-harness.mjs';
import { clientRoute } from '../browser-tier/built-flow.mjs';

const server = await createServer({ cacheDir: '.svelte-kit/day-step-vite', server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }, plugins: [{ name: 'day-step-no-watch', configResolved(config) { config.server.watch = null; } }] });
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const settle = () => page.waitForFunction(() => !document.documentElement.dataset.nav);
const dayOf = () => Number(new URL(page.url()).pathname.split('/').pop());
const step = (which) => page.locator(`[data-day-step="${which}"]`);
async function openADay() {
  await clientRoute(page, '/calendar');
  await page.waitForSelector('[data-entry-card]');
  await page.locator('[data-cal-open]').click();
  await page.locator('[data-cal-date]').first().waitFor();
  await page.locator('[data-cal-month-body] a[href^="/day/"]:visible').first().click();
  await page.waitForURL(url => url.pathname.startsWith('/day/'));
  await page.waitForSelector('[data-start-era]');
  await settle();
}
async function stepTo(which, expected) {
  await step(which).click();
  await page.waitForURL(url => url.pathname === `/day/${expected}`);
  await page.waitForSelector('[data-day-step]');
  await settle();
}
try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  await untilSplashLets(page);
  const hideDemo = page.getByRole('button', { name: 'Hide this bar', exact: true });
  if (await hideDemo.isVisible()) await hideDemo.click();
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }

  // Cold visit: two steps back, one Back, and the person is on the Journal.
  await openADay();
  const start = dayOf();
  await stepTo('prev', start - 1);
  await stepTo('prev', start - 2);
  await stepTo('next', start - 1);
  await page.locator('[data-screen-back]').click();
  await page.waitForURL(url => url.pathname === '/calendar');
  console.log('PASS cold visit: stepped three days, one Back returns to the Journal');

  // A return visit to the same screens behaves the same.
  await openADay();
  const again = dayOf();
  await stepTo('next', again + 1);
  await stepTo('prev', again);
  await page.goBack();
  await page.waitForURL(url => url.pathname === '/calendar');
  await page.waitForSelector('[data-cal-open]');
  await settle();
  console.log('PASS return visit: the system Back also leaves the day in one press');

  // Today is the forward end: the control stays, reachable, and does nothing.
  await clientRoute(page, '/day/today');
  await page.waitForSelector('[data-day-step]');
  await settle();
  const next = step('next');
  assert.equal(await next.getAttribute('aria-disabled'), 'true', 'next is disabled on today');
  await next.focus();
  assert.ok(await next.evaluate(el => el === document.activeElement), 'a disabled control still takes focus');
  await next.press('Enter');
  assert.equal(new URL(page.url()).pathname, `/day/today`);
  assert.equal(await step('prev').getAttribute('aria-disabled'), 'false', 'previous is open on today');
  console.log('PASS today: next is disabled, still focusable and inert');
  assert.deepEqual(errors, []);
} catch (error) {
  console.log(errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
