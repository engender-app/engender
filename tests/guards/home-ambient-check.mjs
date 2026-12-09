/* Today goes still on its own. Seven seconds after the last touch (one breath
   of the sun) Today's loops settle: each sun ring finishes the breath it is in
   and rests at scale 1, each face holds at its next still pose with its eyes
   open, and from then on Today runs no animation and no style, layout or paint.
   A touch wakes them: the rings breathe again from rest and the faces carry on
   from the phase they held. The settle is sampled every frame, so a ring that
   stops mid-breath or an eye frozen half shut fails. Reduced motion has no
   loops to settle. Light and dark.

   VITE_DEMO=1 npm run build
   node tests/guards/home-ambient-check.mjs */
import assert from 'node:assert/strict';
import { launchChromium, settlePage } from '../browser-harness.mjs';
import { serveBuild } from '../serve-build.mjs';

const IDLE_MS = 7000;
const BREATH_MS = 7000;
const LOOPS = ['breathe', 'face-glance', 'face-blink'];

/* Every frame: each ring's scale and each eye's vertical scale, read off the
   computed matrix, so what is sampled is what the page would paint. */
const SAMPLE = `(() => {
  const rows = [];
  globalThis.__ambientSamples = rows;
  const scaleOf = (element, axis) => {
    const m = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return axis === 'y' ? m.d : m.a;
  };
  const tick = (t) => {
    if (globalThis.__ambientSamples !== rows) return;
    rows.push({
      t,
      rings: [...document.querySelectorAll('.home [data-flag-sun] i')].map((ring) => scaleOf(ring, 'x')),
      eyes: [...document.querySelectorAll('.home .mood-face.is-alive .mood-face-eye')].map((eye) => scaleOf(eye, 'y')),
      ambient: document.querySelector('.home')?.dataset.homeAmbient
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const runningInHome = () => document.getAnimations().filter((animation) =>
  animation.playState === 'running' && animation.effect?.target?.closest?.('.home')).length;

const app = await serveBuild(process.cwd());
const browser = await launchChromium();
const base = `http://localhost:${app.httpServer.address().port}`;
try {
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await settlePage(page, base, '/', theme);
    await page.waitForSelector('[data-home-hello]');
    await page.waitForTimeout(1500);
    await page.touchscreen.tap(20, 80);
    await page.evaluate(SAMPLE);
    const touched = Date.now();

    /* Idle, then a ring finishes the breath it is in: at most one breath more. */
    const still = await page.waitForFunction(() => document.getAnimations().every((animation) =>
      animation.playState !== 'running' || !animation.effect?.target?.closest?.('.home')), null, { polling: 'raf', timeout: IDLE_MS + BREATH_MS + 1500 })
      .then(() => true, () => false);
    assert(still, `Today still runs ${await page.evaluate(runningInHome)} animations ${Date.now() - touched}ms after a touch`);
    const idleAfter = Math.round(await page.evaluate(() => {
      const rows = globalThis.__ambientSamples;
      return rows.find((row) => row.ambient === 'still').t - rows[0].t;
    }));
    assert(idleAfter >= IDLE_MS - 200, `Today began to settle ${idleAfter}ms after a touch, before its ${IDLE_MS}ms`);
    await page.waitForTimeout(300);
    const settled = await page.evaluate(() => {
      const rows = globalThis.__ambientSamples;
      globalThis.__ambientSamples = null;
      return rows;
    });

    /* Rest pose: every ring at scale 1, every eye open. */
    const last = settled.at(-1);
    assert(last.rings.length > 0, 'no sun rings on Today');
    assert(last.eyes.length > 0, 'no alive faces on Today');
    for (const scale of last.rings) assert(Math.abs(scale - 1) < 1e-4, `a ring rests at scale ${scale}, not 1`);
    for (const scale of last.eyes) assert(Math.abs(scale - 1) < 1e-4, `an eye rests at ${scale}, half shut`);

    /* No ring stops in one frame: its last move before resting is no bigger
       than a fifth of the biggest move it made in a frame while breathing. */
    for (let ring = 0; ring < last.rings.length; ring++) {
      const steps = settled.slice(1).map((row, i) => Math.abs(row.rings[ring] - settled[i].rings[ring]));
      const peak = Math.max(...steps);
      const stoppedAt = steps.findLastIndex((step) => step > 0);
      assert(peak > 0, `ring ${ring} never breathed before settling`);
      assert(steps[stoppedAt] <= peak / 5,
        `ring ${ring} stopped mid-breath: its last frame moved ${steps[stoppedAt]}, its fastest ${peak}`);
    }

    /* Still: nothing animates, and the main thread neither restyles, lays out nor paints. */
    const loops = await page.evaluate(() => {
      return document.getAnimations().filter((animation) => animation.effect?.target?.closest?.('.home'))
        .map((animation) => ({ name: animation.animationName, state: animation.playState }));
    });
    assert(!loops.some((loop) => loop.state === 'running'), `still running on Today: ${JSON.stringify(loops)}`);
    const cdp = await page.context().newCDPSession(page);
    const events = [];
    cdp.on('Tracing.dataCollected', (message) => events.push(...message.value));
    const complete = new Promise((done) => cdp.once('Tracing.tracingComplete', done));
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' });
    await page.waitForTimeout(3000);
    await cdp.send('Tracing.end');
    await complete;
    const count = (name) => events.filter((event) => event.name === name && (event.ph === 'X' || event.ph === 'B')).length;
    const work = { style: count('UpdateLayoutTree'), layout: count('Layout'), paint: count('Paint') };
    assert.deepEqual(work, { style: 0, layout: 0, paint: 0 }, `Today at rest still works: ${JSON.stringify(work)} in 3s`);

    /* A touch wakes it: the rings breathe again from rest, the faces carry on from where they held. */
    const held = await page.evaluate((names) => {
      globalThis.__heldFaces = document.getAnimations().filter((animation) =>
        names.includes(animation.animationName) && animation.effect?.target?.closest?.('.home'));
      return globalThis.__heldFaces.map((animation) => animation.currentTime);
    }, LOOPS);
    await page.evaluate(SAMPLE);
    await page.touchscreen.tap(20, 80);
    await page.waitForFunction(() => document.querySelector('.home')?.dataset.homeAmbient === 'running');
    await page.waitForTimeout(1500);
    const woken = await page.evaluate(() => {
      const rows = globalThis.__ambientSamples;
      globalThis.__ambientSamples = null;
      const live = document.getAnimations();
      return {
        rows,
        breathing: live.filter((animation) => animation.animationName === 'breathe' && animation.playState === 'running').length,
        faces: globalThis.__heldFaces.map((animation) => ({ same: live.includes(animation), time: animation.currentTime }))
      };
    });
    assert.equal(woken.breathing, last.rings.length, 'not every ring breathes again after a touch');
    for (let i = 0; i < held.length; i++) {
      assert(woken.faces[i].same, 'a touch replaced a face animation');
      assert(woken.faces[i].time >= held[i], `a touch moved a face back: ${held[i]} to ${woken.faces[i].time}`);
    }
    /* Waking eases out of rest: the first frame that moves a ring moves it
       no more than a fifth of its fastest frame in the 1.5 seconds after. */
    for (let ring = 0; ring < last.rings.length; ring++) {
      const steps = woken.rows.slice(1).map((row, i) => Math.abs(row.rings[ring] - woken.rows[i].rings[ring]));
      const first = steps.find((step) => step > 0) ?? 0;
      assert(first <= Math.max(...steps) / 5, `ring ${ring} started breathing at full speed: ${first} of ${Math.max(...steps)}`);
    }
    assert(woken.rows[0].rings.every((scale) => Math.abs(scale - 1) < 1e-4), 'a ring jumped off its rest pose on the touch');

    /* Reduced motion: no loops, so nothing settles or wakes. */
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction((names) => !document.getAnimations().some((animation) => names.includes(animation.animationName)), LOOPS);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate((names) => document.getAnimations().filter((animation) =>
      names.includes(animation.animationName)).length, LOOPS), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => document.getAnimations().some((animation) => animation.animationName === 'breathe'));
    await page.close();
    console.log(`PASS ${theme}: settles ${idleAfter}ms after a touch at rest pose, no work at rest, a touch wakes it from rest, reduced motion`);
  }
} finally {
  await browser.close();
  await app.close();
}
