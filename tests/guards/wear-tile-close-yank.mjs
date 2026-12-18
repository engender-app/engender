/* The Home wear-timer tile's own close animation, isolated (bug report:
   "the wearing live panel closes in 1 frame, no animation").

   The wear-timer is the only kind in the today tier by default, so stopping
   it (data-wear-stop) usually empties `todayTiles` in the same tick that
   removes the tile itself - the outer `{#if todayTiles.length > 0}` wrapper
   in +page.svelte and the inner `{#each tiles as tile (tile.key)}` both lose
   their one item at once. `Tile.svelte`'s own `transition:collapse|global`
   is meant to survive that regardless of which ancestor block is also being
   torn down; this probe checks whether it actually does.

   The block under the tier must also hold still in the frame the tile's node is removed
   (the tier's margin used to finish 16px short, so the agenda landed 16px low there), and
   the ready letter snoozed from its sheet must leave the dose card beside it at the height
   it had (a line held 15.5px too much and dropped it in the removal frame). The gated run
   holds at 390x844 and at 1280x900.

   Run against a demo build:
     VITE_DEMO=1 npm run build
     node tests/guards/wear-tile-close-yank.mjs [--runs 5] [--viewport 390x844[,1280x900]] [--out <abs dir>]
   Exits 1 on any finding. */
import { preview } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, settlePage } from '../browser-harness.mjs';
import { FILL_EVERY_FEATURE_EXPRESSION, INIT_HIDE_DEMO_SCRIPT, RESET_PERSONA_EXPRESSION, parseSweepViewport } from '../yank-sweep-core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const RUNS = Number(flag('runs', '5'));
/* One viewport, or several separated by commas: the gated run holds at the phone floor and at
   the desktop width, where tiles share a line and a collapse follows the layout axis. */
const viewports = flag('viewport', '390x844').split(',').map(parseSweepViewport);
/* The sampler is armed by a sessionStorage flag its own init script reads
   once, at document load - so the flag has to be set before the navigation
   that will show the tile, and the window has to cover settle time, the
   click, and the close, not just the click. */
const WINDOW_MS = 6000;
/* Whole pixels the block under the tier may move in the removal frame: its last collapse
   frame is already within a pixel of it, and 2px is under any visible step. */
const LANDING_PX = 2;
const baseOut = resolve(flag('out', resolve(here, '../../.claude/wear-tile-close')));

const SAMPLER = `(() => {
  if (sessionStorage.getItem('wear-close-probe') !== '1') return;
  const frames = [];
  window.__wearCloseFrames = frames;
  const t0 = performance.now();
  const tick = (now) => {
    const tile = document.querySelector('[data-live-tile="wear-timer"]');
    const grid = document.querySelector('[data-live-tile-grid]');
    const wrapper = grid ? grid.parentElement : null;
    /* What follows the tier, remembered while the tile is there and read again after the
       tile's node is gone: the room the tier gave back must be the room the page loses. */
    if (tile && wrapper) window.__wearNext = wrapper.nextElementSibling;
    const next = window.__wearNext && window.__wearNext.isConnected ? window.__wearNext : null;
    const seenOpacity = (el) => {
      if (!el) return null;
      let o = 1;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
      return Math.round(o * 1000) / 1000;
    };
    frames.push({
      at: Math.round(now - t0),
      tile: !!tile,
      tileOpacity: seenOpacity(tile),
      tileHeight: tile ? Math.round(tile.getBoundingClientRect().height) : null,
      grid: !!grid,
      wrapperPosition: wrapper ? getComputedStyle(wrapper).position : null,
      wrapperHeight: wrapper ? Math.round(wrapper.getBoundingClientRect().height) : null,
      wrapperCss: wrapper ? wrapper.style.cssText : null,
      nextTop: next ? Math.round(next.getBoundingClientRect().top * 10) / 10 : null
    });
    if (now - t0 < ${WINDOW_MS}) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const browser = await launchChromium();
const app = await preview({ root: resolve(here, '../..'), preview: { port: 0 } });
const base = `http://localhost:${app.httpServer.address().port}`;
const errors = [];
let failed = 0;
for (const viewport of viewports) {
  const outDir = viewports.length > 1 ? `${baseOut}/${viewport.width}x${viewport.height}` : baseOut;
  await mkdir(outDir, { recursive: true });
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.addInitScript(INIT_HIDE_DEMO_SCRIPT);
  await page.addInitScript(SAMPLER);

  await settlePage(page, base, '/', 'light');
  if (!(await page.evaluate(RESET_PERSONA_EXPRESSION))) throw new Error('the persona reset never reached Home');

  const runs = [];
  for (let run = 0; run < RUNS; run += 1) {
    // Full fixture reseeds a running wear session on its own (fullFixture.ts:
    // one binder session, started 9h ago, durationMs: null) alongside a full
    // grid and fold - so stopping it here can hit the fold-promotion swap
    // path in collapse(), not just the empty-tier case the first probe run
    // covered.
    await page.evaluate(FILL_EVERY_FEATURE_EXPRESSION);

    // Armed before the navigation that will show the tile: the sampler's own
    // init script reads this flag once, at document load.
    await page.evaluate(() => sessionStorage.setItem('wear-close-probe', '1'));
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    await page.waitForSelector('[data-wear-stop]', { timeout: 10000 });
    await page.waitForTimeout(500); // clear of Home's own screen-arrival window

    await page.click('[data-wear-stop]');
    await page.waitForTimeout(1200);
    const frames = await page.evaluate(() => window.__wearCloseFrames ?? []);
    await page.evaluate(() => sessionStorage.removeItem('wear-close-probe'));

    const lastTrueIdx = frames.reduce((acc, f, i) => (f.tile ? i : acc), -1);
    if (lastTrueIdx < 0) throw new Error(`run ${run + 1}: the wear tile never appeared`);
    const presentFrames = frames.slice(0, lastTrueIdx + 1).filter((f) => f.wrapperHeight !== null);

    // The bug: the tier wrapper going `position: fixed` (dissolveAt, meant only
    // for an actual grid tile caught in a fold swap) while the tile it holds is
    // still on screen. Pinned like that, the wrapper gives up no room in
    // normal flow, so whatever is below it snaps into place in a single frame
    // instead of following the wrapper's own height down.
    const pinnedWhilePresent = presentFrames.some((f) => f.wrapperPosition === 'fixed');

    // A real collapse settles the wrapper's height down across several
    // sampled frames rather than jumping straight from its resting height to
    // (near) zero between two consecutive samples.
    let worstStep = 0;
    for (let i = 1; i < presentFrames.length; i += 1) {
      const a = presentFrames[i - 1].wrapperHeight;
      const b = presentFrames[i].wrapperHeight;
      worstStep = Math.max(worstStep, Math.abs(a - b));
    }
    const restingHeight = Math.max(...presentFrames.map((f) => f.wrapperHeight), 0);
    const snapped = restingHeight > 0 && worstStep >= restingHeight * 0.5;
    // The step the block under the tier takes in the frame the tile's node is removed. The
    // tier's margin has to finish where the neighbours will meet, or the agenda lands a
    // margin's worth low in that one frame (16px, measured, in the 1280x900 persona run).
    const after = frames[lastTrueIdx + 1];
    const before = frames[lastTrueIdx];
    const landing =
      before?.nextTop != null && after?.nextTop != null ? Math.round(Math.abs(after.nextTop - before.nextTop) * 10) / 10 : null;
    // A block that cannot be read is a finding, not a pass.
  const lands = landing === null || landing > LANDING_PX;
    const animated = !pinnedWhilePresent && !snapped && !lands;

    runs.push({ run, frames: frames.length, restingHeight, worstStep, landing, pinnedWhilePresent, animated });
    console.log(
      `run ${run + 1}: ${frames.length} frames, wrapper height ${restingHeight}px -> 0, worst single-frame step ${worstStep}px` +
        `, block below lands ${landing === null ? 'n/a' : landing + 'px'} in the removal frame` +
        (pinnedWhilePresent ? ' - wrapper went position:fixed while the tile was still present' : '') +
        (lands ? ' - THE BLOCK UNDER THE TIER JUMPED when the tile was removed' : '') +
        (pinnedWhilePresent || snapped ? ' - NO ANIMATION, cut in place' : '')
    );
    await writeFile(`${outDir}/run-${run + 1}.frames.json`, JSON.stringify(frames));
  }

  /* The other close Home has: the ready letter snoozed from its sheet, leaving the dose card to
     take its width. The sheet closes over the same frames, so the sweep's rows cannot see the
     card's edge; the card's own height is read here. A line holds the letter's height for the
     travel, and the card must not lose the difference in the frame the letter's node goes. */
  const letterRuns = [];
  const LETTER_SAMPLER = `(() => {
    window.__letterFrames = [];
    const t0 = performance.now();
    const tick = (now) => {
      const letter = document.querySelector('[data-live-tile="ready-letter"]');
      const dose = document.querySelector('[data-live-tile="dose-panel"]');
      const box = dose ? dose.getBoundingClientRect() : null;
      window.__letterFrames.push({ at: Math.round(now - t0), letter: !!letter, doseHeight: box ? Math.round(box.height * 10) / 10 : null, doseWidth: box ? Math.round(box.width * 10) / 10 : null });
      if (now - t0 < 2500) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`;
  for (let run = 0; run < RUNS; run += 1) {
    await page.evaluate(FILL_EVERY_FEATURE_EXPRESSION);
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    await page.waitForSelector('[data-letter-dismiss]', { timeout: 10000 });
    await page.evaluate(() => document.querySelector('[data-letter-dismiss]').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await page.click('[data-letter-dismiss]');
    await page.waitForSelector('[data-letter-snooze]');
    await page.waitForTimeout(800);
    await page.evaluate(LETTER_SAMPLER);
    await page.click('[data-letter-snooze]');
    await page.waitForTimeout(1800);
    const frames = await page.evaluate(() => window.__letterFrames ?? []);
    const lastLetter = frames.reduce((acc, f, i) => (f.letter ? i : acc), -1);
    if (lastLetter < 0 || lastLetter + 1 >= frames.length) throw new Error(`letter run ${run + 1}: the ready letter never left`);
    const before = frames[lastLetter];
    const after = frames[lastLetter + 1];
    const step = Math.round(Math.abs(after.doseHeight - before.doseHeight) * 10) / 10;
    const jumps = !Number.isFinite(step) || step > LANDING_PX;
    letterRuns.push({ run, frames: frames.length, step, jumps });
    console.log(
      `letter run ${run + 1}: ${frames.length} frames, dose card ${before.doseWidth}px wide -> ${after.doseWidth}px, height step in the removal frame ${step}px` +
        (jumps ? ' - THE CARD BESIDE THE LETTER JUMPED when the letter was removed' : '')
    );
    await writeFile(`${outDir}/letter-run-${run + 1}.frames.json`, JSON.stringify(frames));
  }

  await page.close();
  const slipped = runs.filter((r) => !r.animated).length + letterRuns.filter((r) => r.jumps).length;
  failed += slipped;
  await writeFile(`${outDir}/report.json`, JSON.stringify({ viewport, runs, letterRuns, errors }, null, 2));
  console.log(`${viewport.width}x${viewport.height}: ${slipped} of ${runs.length + letterRuns.length} run(s) with no animation or a jump; ${outDir}/report.json`);
}
await browser.close();
await app.close();
if (errors.length) console.log('page errors:', errors);
if (failed || errors.length) process.exitCode = 1;
