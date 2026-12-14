/* A point on Look back's day-by-day chart opens that day, and a segment of the mood strip lists the
   entries at that mood within the stretch. Both work with a pointer and without one, and Back from
   the day returns to the reading with its stretch, drawn, cold and on the mounted door's return visit.

   Runs on a demo build, the page that ships: it builds one (VITE_DEMO=1) and serves it, or takes
   --url=<base> for a demo build that is already served. The demo journal's own days are what it
   reads, so every expectation comes from what the page itself says (the readout's date, the
   segment's own day count) and none from seeded data.

   node tests/lookback-opens-days-check.mjs [--url=http://localhost:9910]
   Included in the browser tier. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { launchChromium, settlePage } from './browser-harness.mjs';
import { serveBuild } from './serve-build.mjs';

const PHONE = { width: 390, height: 844 };
const given = process.argv.find((arg) => arg.startsWith('--url='))?.slice(6);
let server = null;
let base = given;
/* Inside the browser tier the build/ on disk is the production build later checks serve, so it is
   set aside and put back. NODE_ENV is set because the tier's own dev server sets it to development,
   and a build inheriting that compiles Svelte's dev code, whose top-level await the target refuses. */
const SAVED = 'build.before-lookback';
if (!base) {
  if (existsSync('build')) renameSync('build', SAVED);
  execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', VITE_DEMO: '1' }
  });
  server = await serveBuild(process.cwd());
  base = `http://localhost:${server.httpServer.address().port}`;
}
const browser = await launchChromium();
const page = await browser.newPage({ viewport: PHONE });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

/* Whether the thing is what the person sees: after a Back the screen that left is still painted
   for the length of its transition, and a click then lands on it. */
const onTop = (selector) =>
  page.waitForFunction((selector) => {
    const el = document.querySelector(selector);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }, selector);
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleString('en', { month: 'long' }));
/* "Fri 4 Dec" from the readout is the day the Day screen's title must name. */
async function assertOpenedDay(readout, why) {
  const [, day, abbr] = readout.match(/[A-Z][a-z]{2}\.? (\d{1,2}) ([A-Z][a-z]+)/) ?? [];
  assert.ok(day, `${why}: the readout names a day (${readout})`);
  const month = MONTHS.find((name) => name.startsWith(abbr.replace(/\.$/, '')));
  await page.waitForURL(/\/day\/\d+/);
  const named = ([day, month]) => [...document.querySelectorAll('h1')].some((h) => h.textContent.includes(day) && h.textContent.includes(month));
  await page.waitForFunction(named, [day, month], { timeout: 8000 }).catch(async () => {
    assert.fail(`${why}: the day opened is ${day} ${month}, the screen says "${await page.locator('h1').allTextContents()}"`);
  });
}
const text = async (locator) => ((await locator.textContent()) ?? '').replace(/\s+/g, ' ');

try {
  const range = await (async () => {
    await settlePage(page, base, '/care', 'light');
    return page.evaluate(() => {
      const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const end = new Date();
      const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 29);
      return { from: iso(start), to: iso(end) };
    });
  })();
  const reading = `/stats/day-by-day?from=${range.from}&to=${range.to}`;

  /* ---- The chart: a pointer, and Back -------------------------------------- */
  await settlePage(page, base, reading, 'light');
  await page.waitForSelector('[data-chart="area"]');
  await page.waitForTimeout(1500);
  const box = await page.locator('[data-chart="area"] .kit-area-plot-wrap').first().boundingBox();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await page.waitForSelector('[data-chart-readout]');
  const read = await text(page.locator('[data-chart-readout]').first());
  assert.match(read, /Open this day/, 'the readout says what a tap opens');
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
  await assertOpenedDay(read, 'a pointer tap');
  await page.goBack();
  await onTop('[data-chart="area"]');
  const back = new URL(page.url());
  assert.equal(back.pathname, '/stats/day-by-day', 'Back returns to the reading');
  assert.equal(back.searchParams.get('from'), range.from, 'with its stretch (from)');
  assert.equal(back.searchParams.get('to'), range.to, 'with its stretch (to)');

  /* ---- The chart: no pointer ------------------------------------------------ */
  await page.waitForTimeout(1500);
  await page.mouse.move(0, 0);
  await page.locator('[data-chart="area"]').first().focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  const said = await text(page.locator('[data-chart-readout]').first());
  assert.match(said, /Open this day/, 'the readout says what Enter opens');
  assert.match((await page.locator('[data-chart="area"]').first().getAttribute('aria-valuetext')) ?? '', /Open this day/, 'a screen reader is told what Enter opens');
  await page.keyboard.press('Enter');
  await assertOpenedDay(said, 'the keyboard');

  /* ---- The mood strip: cold, then on the mounted door's return -------------- */
  for (const visit of ['cold', 'return']) {
    if (visit === 'cold') await settlePage(page, base, '/stats', 'light');
    else {
      await page.locator('[data-reading="day-by-day"]').click();
      await page.waitForSelector('[data-chart="area"]');
      await page.goBack();
    }
    await onTop('button[data-strip-step]');
    await page.waitForTimeout(1200);
    const segment = page.locator('button[data-strip-step]').first();
    const label = (await segment.getAttribute('aria-label')) ?? '';
    assert.match(label, /Show the entries/, `${visit}: the segment says what it opens`);
    const days = Number(label.match(/· (\d+) day/)?.[1]);
    assert.ok(days > 0, `${visit}: the segment counts its days (${label})`);
    if (visit === 'cold') await segment.click();
    else {
      await segment.focus();
      await page.keyboard.press('Enter');
    }
    await page.locator('[data-mood-sheet]').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-mood-sheet] .entry-days-day').length > 0);
    await page.waitForTimeout(600);
    const groups = await page.locator('[data-mood-sheet] .entry-days-day').count();
    const capped = (await page.locator('[role="dialog"]').textContent())?.includes('most recent');
    assert.ok(groups <= days, `${visit}: no more days than the segment counts (${groups} of ${days})`);
    if (!capped) assert.equal(groups, days, `${visit}: every day the segment counts is listed`);
    await page.locator('[role="dialog"]').getByRole('button', { name: 'Done' }).click();
    await page.locator('[data-mood-sheet]').waitFor({ state: 'detached' });
  }

  assert.deepEqual(errors, [], 'no page errors');
  console.log('lookback opens days: ok');
} finally {
  await browser.close();
  await server?.close();
  if (existsSync(SAVED)) {
    rmSync('build', { recursive: true, force: true });
    renameSync(SAVED, 'build');
  }
}
