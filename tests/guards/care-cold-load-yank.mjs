/* Sample cold /care from the first frame, including under CPU throttling
   so the journal read can finish after first paint. The dose days grid's
   cells hold their x, content below the skeleton waits for the grid, and
   today's ring, a row's drug name and the hosted row first paint below 0.5
   opacity. The navigation pill stays within the tab's width even on first
   placement. The grid keeps its top and height once drawn, and once its last
   animation has ended its pixels never change again: the today ring
   re-rasterized a pixel off when its animation's layer was dropped.

   VITE_DEMO=1 npm run build
   node tests/guards/care-cold-load-yank.mjs [--runs 5] [--cpu 1,4] [--viewport 390x844[,1280x900]] [--out <abs dir>]
   Run each CPU rate --runs times. Exit 1 on any finding. */
import { preview } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, settlePage } from '../browser-harness.mjs';
import { decodePng, grayFrame } from '../png-decode.mjs';
import { FILL_EVERY_FEATURE_EXPRESSION, INIT_HIDE_DEMO_SCRIPT, RESET_PERSONA_EXPRESSION, parseSweepViewport } from '../yank-sweep-core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const RUNS = Number(flag('runs', '5'));
const CPUS = flag('cpu', '1,4').split(',').map(Number);
const VIEWPORTS = flag('viewport', '390x844').split(',').map(parseSweepViewport);
const WINDOW_MS = 2400;
/* A grid that settles late on a loaded runner is still measured: sampling runs
   on until it settles, up to this, then for the same tail as before. At 4x CPU
   on a GitHub runner the 1280px grid first drew at 1170-1310ms and had not
   settled by 2400ms in 6 of 10 runs (trial run 50219882071), which failed the
   guard as "never drew, settled or cast the grid". */
const MAX_WINDOW_MS = 8000;
/* The sampler reads on a rAF and the cast stamps the compositor's frame, so the
   repaint after the last animation can be stamped a frame or two before the
   sampler sees the animation list empty. The last frames of the ring's ease are
   under 0.4% from their end state, far below the luma threshold. */
const SETTLE_SLACK_MS = 64;
const outDir = resolve(flag('out', resolve(here, '../../.claude/care-cold-load')));
await mkdir(outDir, { recursive: true });

/* Installed before any of the app's own scripts, and armed only by the
   probe's own flag, so the persona setup loads are not sampled. */
const SAMPLER = `(() => {
  if (sessionStorage.getItem('care-probe') !== '1') return;
  const frames = [];
  window.__careFrames = frames;
  const t0 = performance.now();
  const tick = (now) => {
    const rail = document.querySelector('[data-care-dose-days]');
    const railLeft = rail ? rail.getBoundingClientRect().left : null;
    const mood = document.querySelector('[data-chart-card="interval-mood"]');
    const hosted = document.querySelector('[data-hub-host="care"]');
    /* Painted opacity is the product of every ancestor's. */
    const seen = (el) => {
      if (!el) return null;
      let o = 1;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
      return Math.round(o * 1000) / 1000;
    };
    const pill = document.querySelector('[data-nav-pill="bar"]');
    const tab = document.querySelector('.app-nav [aria-current="page"]');
    const pillBox = pill && pill.getBoundingClientRect();
    const marks = {};
    const railBox = rail && rail.getBoundingClientRect();
    if (rail) {
      for (const row of rail.querySelectorAll('[data-care-dose-row]')) {
        [...row.querySelectorAll('[data-care-dose-day]')].forEach((el, column) => {
          const box = el.getBoundingClientRect();
          marks[row.dataset.careDoseRow + ':' + column] = {
            x: Math.round((box.left - railLeft) * 10) / 10,
            y: Math.round((box.top - railBox.top) * 10) / 10,
            o: Number(getComputedStyle(el).opacity)
          };
        });
      }
    }
    /* The wall-clock moment the grid stopped animating: every transition and
       animation under it finished, it is fully opaque, and the splash has faded out. */
    const splash = document.getElementById('splash');
    if (rail && window.__careSettledAt === undefined && rail.getAnimations({ subtree: true }).length === 0 &&
        seen(rail) === 1 && (!splash || getComputedStyle(splash).opacity === '0')) window.__careSettledAt = Date.now();
    frames.push({
      at: Math.round(now - t0),
      rail: !!rail,
      railLeft: railBox ? railBox.left : null,
      railW: railBox ? railBox.width : null,
      railTop: railBox ? Math.round(railBox.top * 10) / 10 : null,
      railH: railBox ? Math.round(railBox.height * 10) / 10 : null,
      skeleton: !!document.querySelector('.screen .skeleton-block'),
      mood: mood ? Math.round(mood.getBoundingClientRect().top) : null,
      hosted: hosted ? Math.round(hosted.getBoundingClientRect().top) : null,
      seen: {
        heading: seen(document.querySelector('[data-care-today-ring]')),
        lane: seen(document.querySelector('.dose-days-drug')),
        hosted: seen(hosted)
      },
      pill: pill && tab ? { w: pillBox.width, tab: tab.getBoundingClientRect().width, o: Number(getComputedStyle(pill).opacity) } : null,
      marks
    });
    const settledFor = window.__careSettledAt === undefined ? -1 : Date.now() - window.__careSettledAt;
    if (now - t0 < ${WINDOW_MS} || (settledFor < 0 && now - t0 < ${MAX_WINDOW_MS}) || (settledFor >= 0 && settledFor < 400 * Number(sessionStorage.getItem('care-cpu') ?? 1)))
      requestAnimationFrame(tick);
    else window.__careDone = true;
  };
  requestAnimationFrame(tick);
})()`;

const browser = await launchChromium();
const app = await preview({ root: resolve(here, '../..'), preview: { port: 0 } });
const base = `http://localhost:${app.httpServer.address().port}`;
const errors = [];
const runs = [];
for (const VIEWPORT of VIEWPORTS) {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.addInitScript(INIT_HIDE_DEMO_SCRIPT);
  await page.addInitScript(SAMPLER);

  await settlePage(page, base, '/', 'light');
  if (!(await page.evaluate(RESET_PERSONA_EXPRESSION))) throw new Error('the persona reset never reached Home');
  await page.evaluate(FILL_EVERY_FEATURE_EXPRESSION);
  await page.waitForTimeout(1500);

  const cdp = await page.context().newCDPSession(page);
  for (const CPU of CPUS) for (let run = 0; run < RUNS; run += 1) {
    await page.evaluate((rate) => { sessionStorage.setItem('care-probe', '1'); sessionStorage.setItem('care-cpu', String(rate)); }, CPU);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    /* Frames at the viewport's own size: the sweep's cast is 390px wide. */
    const shots = [];
    const onShot = (ev) => {
      shots.push({ at: ev.metadata.timestamp * 1000, data: ev.data });
      cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
    };
    cdp.on('Page.screencastFrame', onShot);
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height, everyNthFrame: 1 });
    await page.goto(`${base}/care`, { waitUntil: 'commit', timeout: 40000 });
    await page.waitForFunction(() => window.__careDone === true, null, { timeout: MAX_WINDOW_MS * 2 + 400 * CPU });
    await page.waitForTimeout(400 * CPU);
    const frames = await page.evaluate(() => window.__careFrames ?? []);
    const settledAt = await page.evaluate(() => window.__careSettledAt ?? null);
    await cdp.send('Page.stopScreencast');
    cdp.off('Page.screencastFrame', onShot);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.evaluate(() => sessionStorage.removeItem('care-probe'));

    /* Below the gate before the grid: any frame that lays out the mood card
       or the hosted row while the grid is not there yet. */
    const early = frames.filter((f) => !f.rail && (f.mood !== null || f.hosted !== null));
    /* A cell's worst single-frame step across the grid. */
    const jumps = [];
    const keys = [...new Set(frames.flatMap((f) => Object.keys(f.marks)))];
    for (const key of keys) {
      let worst = { step: 0 };
      for (let i = 1; i < frames.length; i += 1) {
        const a = frames[i - 1].marks[key];
        const b = frames[i].marks[key];
        if (!a || !b) continue;
        const step = Math.abs(b.x - a.x);
        if (step > worst.step) worst = { step: Math.round(step * 10) / 10, at: frames[i].at, o: b.o };
      }
      jumps.push({ key, ...worst });
    }
    /* The grid's own top and height, and each cell's y inside it, once drawn. */
    const drawn = frames.filter((f) => f.rail);
    let boxStep = 0;
    for (let i = 1; i < drawn.length; i += 1) {
      boxStep = Math.max(boxStep, Math.abs(drawn[i].railTop - drawn[i - 1].railTop), Math.abs(drawn[i].railH - drawn[i - 1].railH));
      for (const key of Object.keys(drawn[i].marks)) {
        const a = drawn[i - 1].marks[key];
        if (a) boxStep = Math.max(boxStep, Math.abs(drawn[i].marks[key].y - a.y));
      }
    }
    boxStep = Math.round(boxStep * 10) / 10;
    /* Pixels of the grid in every frame after it settled, against the last frame:
       a pixel moving by more than a re-rasterized edge's worth of luma. */
    const last = shots.length ? grayFrame(decodePng(Buffer.from(shots[shots.length - 1].data, 'base64'))) : null;
    const lastRail = drawn[drawn.length - 1];
    const lateRepaint = { frames: 0, worst: 0, at: null, compared: 0 };
    if (last && settledAt && lastRail) {
      const lastPng = decodePng(Buffer.from(shots[shots.length - 1].data, 'base64'));
    const width = lastPng.width;
      const [x0, y0, x1, y1] = [Math.floor(lastRail.railLeft), Math.floor(lastRail.railTop), Math.min(width, Math.ceil(lastRail.railLeft + lastRail.railW)), Math.min(lastPng.height, Math.ceil(lastRail.railTop + lastRail.railH))];
      for (const shot of shots) {
        if (!(shot.at >= settledAt - SETTLE_SLACK_MS)) continue;
      lateRepaint.compared += 1;
        const gray = grayFrame(decodePng(Buffer.from(shot.data, 'base64')));
        let changed = 0;
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (Math.abs(gray[y * width + x] - last[y * width + x]) > 40) changed += 1;
        if (changed > lateRepaint.worst) { lateRepaint.worst = changed; lateRepaint.at = Math.round(shot.at - settledAt); }
        if (changed >= 20) lateRepaint.frames += 1;
      }
    }
    const firstRail = frames.find((f) => f.rail)?.at ?? null;
    const worstJump = Math.max(0, ...jumps.map((j) => j.step));
    /* Each arrival's opacity on the first frame it exists. */
    const arrivals = {};
    /* `hosted` is sampled but not required: Meds draws its Cycle link only
       with cycle tracking on. */
    for (const key of ['heading', 'lane']) arrivals[key] = frames.find((f) => f.seen[key] !== null)?.seen[key] ?? null;
    const hostedArrival = frames.find((f) => f.seen.hosted !== null)?.seen.hosted;
    if (hostedArrival !== undefined) arrivals.hosted = hostedArrival;
    const popped = Object.entries(arrivals).filter(([, o]) => o === null || o >= 0.5);
    /* The widest the pill was ever painted past its tab, at any opacity. */
    const pillOver = Math.max(0, ...frames.filter((f) => f.pill && f.pill.o > 0).map((f) => f.pill.w - f.pill.tab));
    const size = `${VIEWPORT.width}x${VIEWPORT.height}`;
    const label = `${size} ${CPU}x run ${run + 1}`;
    runs.push({ viewport: size, cpu: CPU, run, frames: frames.length, firstRail, early: early.length, worstJump, boxStep, settled: settledAt !== null, lateRepaint, arrivals, pillOver, jumps });
    console.log(
      `${label}: ${frames.length} frames, grid at ${firstRail}ms, ` +
        `${early.length} frame(s) with content below the gate before the grid, ` +
        `worst cell step ${worstJump}px over ${keys.length} cells, grid box/y step ${boxStep}px, ` +
        `${lateRepaint.frames} frame(s) repainting the settled grid (worst ${lateRepaint.worst}px at +${lateRepaint.at}ms), ` +
        `first-frame opacity ${JSON.stringify(arrivals)}, pill up to ${Math.round(pillOver)}px wider than its tab`
    );
    for (const [key, o] of popped) console.log(`  ${key} arrived at opacity ${o}`);
    for (const j of jumps.filter((j) => j.step >= 2))
      console.log(`  ${j.key}: ${j.step}px in one frame at ${j.at}ms (opacity ${j.o})`);
    await writeFile(`${outDir}/run-${size}-${CPU}x-${run + 1}.frames.json`, JSON.stringify(frames));
  }

  await page.close();
}
await browser.close();
await app.close();

const railless = runs.filter((r) => r.firstRail === null || !r.settled || r.lateRepaint.compared === 0).length;
const failed = runs.filter(
  (r) => r.early > 0 || r.worstJump >= 2 || r.boxStep >= 1 || r.lateRepaint.frames > 0 || r.pillOver > 2 || Object.values(r.arrivals).some((o) => o === null || o >= 0.5)
).length;
await writeFile(`${outDir}/report.json`, JSON.stringify({ viewports: VIEWPORTS, cpus: CPUS, runs, errors }, null, 2));
if (errors.length) console.log('page errors:', errors);
if (railless) console.log(`${railless} run(s) never drew, settled or cast the grid - not a measurement`);
console.log(`\n${failed} of ${runs.length} run(s) with a finding; ${outDir}/report.json`);
if (failed || railless || errors.length) process.exitCode = 1;
