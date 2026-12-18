/* Drag a Look back span handle with a real pointer and sample every frame.
   The dates under the rail cut (DIRECTION: a date cuts): while a finger
   holds the handle, and on a release, a band tap and a key press, exactly
   one reading node is painted, at full opacity, and it is the same node
   from the first frame to the last. The tap and the key must change the
   dates, or the run measured nothing.

   VITE_DEMO=1 npm run build
   node tests/guards/span-handle-drag-yank.mjs [--runs 6] [--viewport 390x844,1280x900] [--motion normal,reduce] [--out <abs dir>]
   Each viewport and motion setting is its own set of runs. Exit 1 on any
   finding, or when a tap or key left the dates as they were. */
import { preview } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, settlePage } from '../browser-harness.mjs';
import { FILL_EVERY_FEATURE_EXPRESSION, INIT_HIDE_DEMO_SCRIPT, RESET_PERSONA_EXPRESSION } from '../yank-sweep-core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const RUNS = Number(flag('runs', '6'));
const VIEWPORTS = flag('viewport', '390x844').split(',').map((v) => v.split('x').map(Number));
const MOTIONS = flag('motion', 'normal').split(',');
const STEPS = 9;
const STEP_MS = 70;
const outDir = resolve(flag('out', resolve(here, '../../.claude/span-handle-drag')));
await mkdir(outDir, { recursive: true });

/* Armed by `window.__readingOn`. A reading counts as painted above this
   product of its own and its ancestors' opacity. */
const SAMPLER = `(() => {
  const frames = [];
  window.__readingFrames = frames;
  const ids = new WeakMap();
  let next = 0;
  const seen = (el) => {
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
    return Math.round(o * 1000) / 1000;
  };
  const t0 = performance.now();
  const tick = (now) => {
    if (window.__readingOn) {
      const nodes = [...document.querySelectorAll('.span-tl-reading')].map((el) => {
        if (!ids.has(el)) ids.set(el, next++);
        const b = el.getBoundingClientRect();
        return { id: ids.get(el), o: seen(el), text: el.textContent, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
      });
      frames.push({ at: Math.round(now - t0), phase: window.__readingPhase ?? '', nodes });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const browser = await launchChromium();
const app = await preview({ root: resolve(here, '../..'), preview: { port: 0 } });
const base = `http://localhost:${app.httpServer.address().port}`;
const runs = [];
const errors = [];
for (const [width, height] of VIEWPORTS) for (const motion of MOTIONS) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference' });
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.addInitScript(INIT_HIDE_DEMO_SCRIPT);
  await page.addInitScript(SAMPLER);

  await settlePage(page, base, '/', 'light');
  if (!(await page.evaluate(RESET_PERSONA_EXPRESSION))) throw new Error('the persona reset never reached Home');
  await page.evaluate(FILL_EVERY_FEATURE_EXPRESSION);
  await page.waitForTimeout(1500);

  const PAINTED = 0.05;
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const phase = (name) => page.evaluate((n) => { window.__readingPhase = n; }, name);

  for (let run = 0; run < RUNS; run += 1) {
    await page.goto(`${base}/stats`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-span-band]', { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.evaluate(() => { window.__readingFrames.length = 0; window.__readingOn = true; });
    /* Two frames sampled before the tap, so changed() has the dates as they were
       when a reduced-motion cut lands before the tap phase's first sample. */
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    /* A band tap: the dates change on the one node. */
    await phase('tap');
    /* A script click, as the yank sweep dispatches it: the bands overlap and a
       pointer click is intercepted by the one on top. */
    await page.evaluate(() => document.querySelector('[data-span-band]').click());
    await page.waitForTimeout(700);

    /* The held drag. */
    const handle = page.locator('[data-span-handle="start"]');
    const other = page.locator('[data-span-handle="end"]');
    const rail = page.locator('[data-span-timeline]');
    const hb = await handle.boundingBox();
    const ob = await other.boundingBox();
    const rb = await rail.boundingBox();
    if (!hb || !ob || !rb) throw new Error('the span handles never drew');
    const cx = hb.x + hb.width / 2;
    const cy = hb.y + hb.height / 2;
    const roomLeft = cx - rb.x;
    const roomRight = ob.x + ob.width / 2 - cx;
    const travel = (roomLeft > roomRight ? -roomLeft : roomRight) * 0.7;
    await page.mouse.move(cx, cy);
    await phase('press');
    await page.mouse.down();
    await page.waitForTimeout(120);
    await phase('hold');
    for (let i = 1; i <= STEPS; i += 1) {
      await page.mouse.move(cx + (travel * i) / STEPS, cy);
      await page.waitForTimeout(STEP_MS);
    }
    await page.waitForTimeout(150);
    await phase('release');
    await page.mouse.up();
    await page.waitForTimeout(700);

    /* A key press: the same. */
    await phase('key');
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(700);
    await phase('');

    const frames = await page.evaluate(() => { window.__readingOn = false; return window.__readingFrames.slice(); });
    const held = frames.filter((f) => f.phase === 'hold');
    const painted = (f) => f.nodes.filter((n) => n.o > PAINTED);
    const stacked = held.filter((f) => {
      const p = painted(f);
      return p.length > 1 && p.some((a, i) => p.slice(i + 1).some((b) => overlap(a, b)));
    });
    const ids = new Set(held.flatMap((f) => painted(f).map((n) => n.id)));
    const texts = new Set(held.flatMap((f) => painted(f).map((n) => n.text)));
    /* A label that is on screen during the hold but not at full opacity is
       fading in or out under the finger. */
    const faint = held.filter((f) => painted(f).some((n) => n.o < 0.95));
    const maxNodes = Math.max(0, ...held.map((f) => painted(f).length));
    const lastHeld = [...held].reverse().map((f) => painted(f).map((n) => n.text)).find((t) => t.length)?.[0];
    const settled = frames.some((f) => f.phase === 'release' && painted(f).some((n) => n.text !== lastHeld));
    const control = (name) => Math.max(0, ...frames.filter((f) => f.phase === name).map((f) => painted(f).length));
    /* The texts painted during a phase and in the frame before it, since a change with no
       count to run (reduced motion) can land before the phase's first sample. */
    const changed = (name) => {
      const at = frames.findIndex((f) => f.phase === name);
      const span = frames.filter((f, i) => f.phase === name || i === at - 1);
      return new Set(span.flatMap((f) => painted(f).map((n) => n.text))).size;
    };
    const allIds = new Set(frames.flatMap((f) => painted(f).map((n) => n.id)));
    const range = (rows) => (rows.length ? `${rows[0].at}-${rows[rows.length - 1].at}ms` : '-');
    const row = {
      viewport: `${width}x${height}`,
      motion,
      run: run + 1,
      heldFrames: held.length,
      texts: texts.size,
      nodeIds: ids.size,
      maxPaintedNodes: maxNodes,
      stackedFrames: stacked.length,
      stackedRange: range(stacked),
      faintFrames: faint.length,
      faintRange: range(faint),
      settled,
      controls: { tap: control('tap'), release: control('release'), key: control('key') },
      changes: { tap: changed('tap'), key: changed('key') },
      runNodeIds: allIds.size
    };
    runs.push(row);
    console.log(
      `${row.viewport} ${motion} run ${row.run}: ${row.heldFrames} held frames, ${row.texts} texts, ${row.nodeIds} reading node(s), up to ${row.maxPaintedNodes} painted at once, ` +
        `${row.stackedFrames} frame(s) overlapping (${row.stackedRange}), ${row.faintFrames} frame(s) below 0.95 (${row.faintRange}); ` +
        `nodes painted at tap ${row.controls.tap}, release ${row.controls.release}, key ${row.controls.key}; ${row.runNodeIds} reading node(s) over the run`
    );
    await writeFile(`${outDir}/${row.viewport}-${motion}-run-${row.run}.frames.json`, JSON.stringify(frames));
  }

  await page.close();
}

await browser.close();
await app.close();

/* A drag whose dates never changed is not a measurement, nor is a tap or a
   key that left them as they were. */
const idle = runs.filter((r) => r.texts < 3);
const blind = runs.filter((r) => r.changes.tap < 2 || r.changes.key < 2);
const failed = runs.filter(
  (r) => r.stackedFrames > 0 || r.faintFrames > 0 || r.maxPaintedNodes > 1 || r.nodeIds > 1 ||
    r.controls.tap > 1 || r.controls.release > 1 || r.controls.key > 1 || r.runNodeIds > 1
);
await writeFile(`${outDir}/report.json`, JSON.stringify({ viewports: VIEWPORTS, motions: MOTIONS, runs, errors }, null, 2));
if (errors.length) console.log('page errors:', errors);
if (idle.length) console.log(`${idle.length} run(s) changed the dates under 3 times - not a measurement`);
if (blind.length) console.log(`${blind.length} run(s) where a tap or key left the dates as they were - not a measurement`);
console.log(`\n${failed.length} of ${runs.length} run(s) with a finding over ${VIEWPORTS.map((v) => v.join('x')).join(', ')} (${MOTIONS.join(', ')}); ${outDir}/report.json`);
if (failed.length || idle.length || blind.length || errors.length) process.exitCode = 1;
