/* Tap Log a dose and Next dose on Care and sample every frame of the arrival at
   the dose log. The dose log opens its editor sheet for `?add=1`. A view
   transition paints the arriving screen as a named snapshot above the app
   frame, where the sheet and its scrim are hosted, so a sheet attached while
   the transition runs is drawn under the dose log's own list, the two
   overlapping, until the transition ends. The sheet waits for the screen to
   be still: no frame has a sheet attached while the transition's `data-nav`
   mark is on the document, and the sheet's rise starts after the mark clears.

   VITE_DEMO=1 npm run build
   node tests/guards/care-dose-arrival-yank.mjs [--runs 6] [--viewport 390x844[,1280x900]] [--out <abs dir>]
   Exit 1 on any run with a sheet frame inside the transition, or with no sheet at all. */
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
const RUNS = Number(flag('runs', '6'));
const VIEWPORTS = flag('viewport', '390x844').split(',').map(parseSweepViewport);
const LINKS = ['[data-care-log]', '[data-care-next-dose]'];
const WINDOW_MS = 2000;
const outDir = resolve(flag('out', resolve(here, '../../.claude/care-dose-arrival')));
await mkdir(outDir, { recursive: true });

/* Armed by the probe's own flag, so the persona setup loads are not sampled. */
const SAMPLER = `(() => {
  if (sessionStorage.getItem('arrival-probe') !== '1') return;
  const frames = [];
  window.__arrivalFrames = frames;
  const t0 = performance.now();
  const tick = (now) => {
    const sheet = document.querySelector('[data-sheet]');
    frames.push({
      at: Math.round(now - t0),
      route: location.pathname,
      nav: document.documentElement.dataset.nav ?? null,
      sheet: !!sheet,
      sheetTop: sheet ? Math.round(sheet.getBoundingClientRect().top) : null
    });
    if (now - t0 < ${WINDOW_MS}) requestAnimationFrame(tick);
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

  for (const link of LINKS) for (let run = 0; run < RUNS; run += 1) {
    await page.goto(`${base}/care`, { waitUntil: 'load' });
    await page.waitForSelector(link, { timeout: 15000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => sessionStorage.setItem('arrival-probe', '1'));
    /* A client-side tap: the sampler is installed at document start, so it has
       to be restarted for this page's tap. */
    await page.evaluate(SAMPLER);
    await page.click(link);
    await page.waitForTimeout(WINDOW_MS + 200);
    const frames = await page.evaluate(() => window.__arrivalFrames ?? []);
    await page.evaluate(() => sessionStorage.removeItem('arrival-probe'));
    const clicked = frames[0]?.at ?? 0;
    const overlap = frames.filter((f) => f.sheet && f.nav);
    const firstSheet = frames.find((f) => f.sheet);
    const lastNav = [...frames].reverse().find((f) => f.nav);
    const size = `${VIEWPORT.width}x${VIEWPORT.height}`;
    runs.push({
      viewport: size, link, run, frames: frames.length,
      overlapFrames: overlap.length,
      overlapMs: overlap.length ? overlap[overlap.length - 1].at - overlap[0].at : 0,
      firstSheetAt: firstSheet ? firstSheet.at - clicked : null,
      lastNavAt: lastNav ? lastNav.at - clicked : null
    });
    const r = runs[runs.length - 1];
    console.log(`${size} ${link} run ${run + 1}: ${r.frames} frames, ${r.overlapFrames} sheet frame(s) inside the transition (${r.overlapMs}ms), sheet first at +${r.firstSheetAt}ms, transition last at +${r.lastNavAt}ms`);
    await writeFile(`${outDir}/run-${size}-${link.replace(/\W+/g, '')}-${run + 1}.frames.json`, JSON.stringify(frames));
  }
  await page.close();
}
await browser.close();
await app.close();

const failed = runs.filter((r) => r.overlapFrames > 0 || r.firstSheetAt === null || r.lastNavAt === null).length;
await writeFile(`${outDir}/report.json`, JSON.stringify({ viewports: VIEWPORTS, runs, errors }, null, 2));
if (errors.length) console.log('page errors:', errors);
console.log(`\n${failed} of ${runs.length} run(s) with a finding; ${outDir}/report.json`);
if (failed || errors.length) process.exitCode = 1;
