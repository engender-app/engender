/* What runs behind an open overlay. A scrim's backdrop blur is redrawn on
   every frame anything under it changes, so an endless loop left running
   under a sheet costs a full-screen blur per frame. Once the scrim has
   arrived, every endless animation behind it (inside the inert background)
   must be paused, and after the overlay closes each must be the same
   animation playing on from the time it was paused at, not restarted.

   Covered: Quick add over Today, the backdate
   sheet over Today, and a sheet over Settings, whose sun breathes too. Every
   frame is sampled, so a ring paused before the scrim fully covers it, or
   still paused once it starts to clear, fails. Light and dark.

   VITE_DEMO=1 npm run build
   node tests/guards/cover-loops-check.mjs [--root <built tree>] */
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, settlePage, previewBuild } from '../browser-harness.mjs';
import { INIT_HIDE_DEMO_SCRIPT } from '../yank-sweep-core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};

const browser = await launchChromium();
const app = await previewBuild(resolve(flag('root', resolve(here, '../..'))));
const base = `http://localhost:${app.httpServer.address().port}`;

let failures = 0;
function ok(cond, label, detail = '') {
  if (cond) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}${detail ? ` - ${detail}` : ''}`);
  }
}

/* Every endless animation whose element sits in the inert background, kept on
   window so the same objects can be read again after the overlay closes. */
const COLLECT_BEHIND = `(() => {
  /* A sun ring settling toward rest has a finite iteration count and is still a loop. */
  const endless = document.getAnimations().filter((animation) =>
    (animation.effect?.getComputedTiming().iterations === Infinity || animation.animationName === 'breathe') &&
    animation.effect.target?.closest?.('[inert]'));
  globalThis.__behind = endless.map((animation) => ({ animation, time: animation.currentTime }));
  return endless.map((animation) => ({
    name: animation.animationName ?? animation.id, state: animation.playState, time: animation.currentTime
  }));
})()`;

/** Waits until the scrim's own arrival has finished: the point the loops behind it may stop. */
async function untilScrimArrived(page, scrim) {
  await page.waitForSelector(scrim);
  await page.waitForFunction((selector) => {
    const element = document.querySelector(selector);
    /* At full opacity and done: right after the overlay mounts, its arrival may not
       have started yet, which also reads as no running animation. */
    return element && getComputedStyle(element).opacity === '1' &&
      !element.getAnimations().some((animation) => animation.playState === 'running');
  }, scrim, { polling: 'raf' });
  // The pause is set from the arrival's end event; give it a frame to land.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/* Every frame from before the overlay opens until after it has gone: the
   scrims' opacity and how many visible sun rings are paused. A ring paused on
   a frame where no scrim fully covers it is a stop someone could see. */
function startSampling(page) {
  return page.evaluate(() => {
    const rows = [];
    globalThis.__coverSamples = rows;
    const tick = () => {
      if (globalThis.__coverSamples !== rows) return;
      const scrims = [...document.querySelectorAll('[data-quick-add], [data-sheet-tint]')];
      const rings = [...document.querySelectorAll('[data-flag-sun] i')].filter((ring) => ring.getClientRects().length > 0);
      rows.push({
        scrim: Math.max(0, ...scrims.map((element) => Number(getComputedStyle(element).opacity))),
        paused: rings.filter((ring) => ring.getAnimations().some((animation) =>
          animation.animationName === 'breathe' && animation.playState === 'paused')).length
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const stopSampling = (page) => page.evaluate(() => {
  const rows = globalThis.__coverSamples;
  globalThis.__coverSamples = null;
  return rows;
});

async function checkCover(page, label, open, scrim, close, closed) {
  await startSampling(page);
  await open();
  await untilScrimArrived(page, scrim);
  const behind = await page.evaluate(COLLECT_BEHIND);
  ok(behind.length > 0, `${label}: something endless sits behind the overlay`, 'nothing to check');
  const running = behind.filter((loop) => loop.state === 'running');
  ok(running.length === 0, `${label}: no endless animation behind the scrim is running`,
    running.map((loop) => loop.name).join(', '));
  await page.waitForTimeout(400);
  const drift = await page.evaluate(() => globalThis.__behind
    .filter(({ animation, time }) => animation.effect.target.isConnected && animation.currentTime !== time)
    .map(({ animation, time }) => `${animation.animationName}: ${Math.round(time)} -> ${Math.round(animation.currentTime)}`));
  ok(drift.length === 0, `${label}: paused clocks hold still`, drift.join(', '));

  const closedAt = await page.evaluate(() => performance.now());
  await close();
  await page.waitForFunction(closed);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const after = await page.evaluate((since) => {
    const live = document.getAnimations();
    const budget = performance.now() - since + 20;
    /* A surface that was itself leaving as the overlay arrived (the quick-add fan under the
       backdate sheet) takes its loops with it; only what is still on the page carries on. */
    return globalThis.__behind.filter(({ animation }) => animation.effect.target.isConnected).map(({ animation, time }) => ({
      name: animation.animationName,
      same: live.includes(animation),
      time: animation.currentTime,
      held: time,
      budget
    }));
  }, closedAt);
  const replaced = after.filter((loop) => !loop.same);
  ok(replaced.length === 0, `${label}: the same animations carry on after closing`, replaced.map((loop) => loop.name).join(', '));
  const jumped = after.filter((loop) => loop.same && !(loop.time >= loop.held && loop.time - loop.held <= loop.budget));
  ok(jumped.length === 0, `${label}: each resumes from the time it was paused at`,
    jumped.map((loop) => `${loop.name}: held ${Math.round(loop.held)}, now ${Math.round(loop.time)}, at most ${Math.round(loop.held + loop.budget)}`).join('; '));
  await page.waitForTimeout(300);
  const stillPaused = await page.evaluate(() => globalThis.__behind
    .filter(({ animation }) => animation.animationName === 'breathe' && animation.playState !== 'running')
    .map(({ animation }) => animation.playState));
  ok(stillPaused.length === 0, `${label}: the sun breathes again`, stillPaused.join(', '));
  const rows = await stopSampling(page);
  const seen = rows.filter((row) => row.paused > 0 && row.scrim < 0.999);
  ok(rows.some((row) => row.paused > 0), `${label}: the sampler saw the rings paused`);
  ok(seen.length === 0, `${label}: no ring is paused on a frame the scrim does not fully cover`,
    `${seen.length} of ${rows.length} frames, scrim ${seen.map((row) => row.scrim.toFixed(2)).join(' ')}`);
}

try {
  for (const theme of ['light', 'dark']) {
    console.log(`\n${theme}`);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true });
    const page = await context.newPage();
    await page.addInitScript(INIT_HIDE_DEMO_SCRIPT);
    page.on('pageerror', (error) => ok(false, 'no page error', error.message));
    await settlePage(page, base, '/', theme);
    await page.waitForSelector('[data-home-hello]');
    await page.waitForTimeout(1500);

    await checkCover(page, 'Quick add over Today',
      () => page.locator('[data-nav-fab]').click(),
      '[data-quick-add]',
      () => page.keyboard.press('Escape'),
      () => !document.querySelector('[data-quick-add]'));

    await checkCover(page, 'backdate sheet over Today',
      async () => {
        await page.locator('[data-nav-fab]').click();
        await page.waitForSelector('[data-fan] [data-choose="another-day"]');
        await page.waitForTimeout(500);
        await page.locator('[data-fan] [data-choose="another-day"]').click();
      },
      '[data-sheet-tint]',
      () => page.keyboard.press('Escape'),
      () => !document.querySelector('[data-sheet-scrim]') && !document.querySelector('[data-quick-add]'));

    await settlePage(page, base, '/settings', theme);
    await page.waitForTimeout(1500);
    await checkCover(page, 'About sheet over Settings',
      () => page.locator('[data-list-row="about"]').click(),
      '[data-sheet-tint]',
      () => page.keyboard.press('Escape'),
      () => !document.querySelector('[data-sheet-scrim]'));
    await context.close();
  }
} finally {
  await browser.close();
  await app.close();
}
console.log(failures ? `\n${failures} failure(s)` : '\nPASS');
process.exit(failures ? 1 : 0);
