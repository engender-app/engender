/* Setup at tablet widths in portrait. Below the desktop shell's 1024px the app is the phone
   layout stretched, and Today fills the window there; setup used to stop at a 460px strip,
   so a 711dp tablet (an F-Droid tester's Redmi Pad 2) saw the welcome and every step
   between two empty bands, and the finish into Today jumped sideways by 125px. Each step's
   field fills the window, the foot sits on the screen's own inset, and the field Home
   draws after the finish is in the same place across.

   Also the welcome's language switch: 10px clear of the field's top edge, at every width.

   VITE_DEMO=1 npm run build
   node tests/guards/setup-tablet-fit.mjs [--root <built tree>] */
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, previewBuild } from '../browser-harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root = resolve(at >= 0 ? args[at + 1] : resolve(here, '../..'));
const SIZES = [
  [390, 844],
  [600, 960],
  [711, 1138],
  [800, 1280]
];

const app = await previewBuild(root);
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const failures = [];
const check = (fn) => {
  try {
    fn();
  } catch (error) {
    failures.push(error.message);
  }
};

const BOX = `(selector) => {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), right: Math.round(r.right) };
}`;

async function quiet(page) {
  await page.waitForFunction(
    () => !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity),
    null,
    { timeout: 15000 }
  );
}

try {
  for (const [width, height] of SIZES) {
    const tag = `${width}x${height}`;
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(20000);
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 30000 });
    await page.selectOption('#demo-jump', 'first-run');
    await page.waitForSelector('[data-next]');
    const hide = page.getByRole('button', { name: 'Hide this bar', exact: true });
    if (await hide.count()) await hide.click();
    await quiet(page);

    const sign = await page.evaluate(() => {
      const field = document.querySelector('[data-setup-field]');
      const head = field.querySelector('.setup-head');
      const track = head.querySelector('[data-opening="sign"]').firstElementChild;
      return {
        offset: Math.round(track.getBoundingClientRect().top - field.getBoundingClientRect().top),
        padding: parseFloat(getComputedStyle(field).paddingTop)
      };
    });
    check(() => assert.equal(sign.offset, sign.padding + 10, `${tag}: the language switch sits ${sign.offset}px under the field's top, not ${sign.padding + 10}`));

    let last = null;
    for (let step = 0; step < 12; step++) {
      await page.waitForTimeout(400);
      await quiet(page);
      const question = (await page.locator('[data-setup-question]').first().textContent())?.trim();
      const field = await page.evaluate(`(${BOX})('[data-setup-field]')`);
      const foot = await page.evaluate(`(${BOX})('[data-setup-foot]')`);
      check(() => assert.deepEqual([field.x, field.w], [0, width], `${tag} "${question}": the field spans ${field.x}..${field.right}, not the window`));
      check(() => assert.deepEqual([foot.x, foot.right], [20, width - 20], `${tag} "${question}": the foot spans ${foot.x}..${foot.right}`));
      last = field;
      if (await page.locator('[data-finish]').count()) break;
      if (await page.locator('#ob-name').count()) await page.locator('#ob-name').fill('Ola');
      const next = page.locator('[data-next]');
      if ((await next.count()) && (await next.isEnabled())) await next.click();
      else await page.locator('[data-skip-step]').click();
    }
    await page.locator('[data-finish]').click();
    await page.waitForSelector('[data-home-hello]');
    await quiet(page);
    const home = await page.evaluate(`(${BOX})('[data-home-field]')`);
    check(() => assert.deepEqual([home.x, home.w], [last.x, last.w], `${tag}: setup's last field ${last.x}+${last.w} and Home's ${home.x}+${home.w} differ, so the finish moves sideways`));
    console.log(`${tag}: checked`);
    await page.close();
  }
} finally {
  await browser.close();
  await app.close();
}
if (failures.length) {
  for (const failure of failures) console.error('FAIL', failure);
  process.exit(1);
}
console.log('PASS setup fills the window at 390, 600, 711 and 800 wide, and the finish keeps the field in place');
