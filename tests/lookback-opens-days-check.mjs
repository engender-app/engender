/* A point on Look back's day-by-day chart opens that day, and a segment of the mood strip lists the
   entries at that mood within the stretch. Both work with a pointer and without one, and Back from
   the day returns to the reading with its stretch, cold and on the mounted door's return visit.

   node tests/lookback-opens-days-check.mjs
   Included in the browser tier. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium, settlePage } from './browser-harness.mjs';

const PHONE = { width: 390, height: 844 };

const server = await createServer({
  server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChromium();
const page = await browser.newPage({ viewport: PHONE });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const iso = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
/* Whether the thing is what the person sees: after a Back the screen that left is still painted
   for the length of its transition, and a click then lands on it. */
const onTop = (selector, timeout = 20000) =>
  page.waitForFunction((selector) => {
    const el = document.querySelector(selector);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }, selector, { timeout });
/* A Back. What this ticket owns is where history lands (the reading, with its stretch), which is
   asserted on the address. Drawing the screen that lands is the router's: the Vite dev server
   sometimes leaves the view transition of a Back unfinished with the old screen still painted
   (the base does it too, with no chart involved), so when the reading is not on top after 6 s the
   page is reloaded at the address Back landed on and the run goes on from there. The production
   build is checked for the drawn Back separately. */
let stalls = 0;
async function back(selector) {
  await page.goBack();
  const landed = page.url();
  await onTop(selector, 6000).catch(async () => {
    stalls++;
    await page.reload();
    await onTop(selector);
  });
  return landed;
}
const dayOf = (url) => Number(new URL(url).pathname.split('/').pop());

try {
  await settlePage(page, base, '/care', 'light');
  /* The dev server bundles a route's dependencies the first time it is asked for, and a Back that
     lands on a page it has just reloaded for that stalls. Visit the three screens once first. */
  for (const warm of ['/day/today', '/stats', '/stats/day-by-day']) await settlePage(page, base, warm, 'light');
  /* Twelve days with a mood each, in the last 30 days emptied of the demo journal's entries so
     each day's mood is the marker's own: 2 on three of them, 4 on four, 3 on five. The door's
     own stretch is those 30 days. */
  const moods = [2, 4, 3, 3, 4, 2, 3, 4, 3, 2, 4, 3];
  const seeded = await page.evaluate(async (moods) => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    const end = todayEpochDay();
    for (const entry of await j.entries.entriesBetween(end - 29, end)) await j.entries.deleteEntry(entry.id);
    for (let i = 0; i < moods.length; i++) {
      await j.entries.upsertEntry({ epochDay: end - 1 - i, mood: moods[i], note: `Marker ${i}` });
    }
    return { end, newest: end - 1, second: end - 2 };
  }, moods);
  const span = { from: iso(seeded.end - 29), to: iso(seeded.end) };
  const reading = `/stats/day-by-day?from=${span.from}&to=${span.to}`;

  /* ---- The chart: a pointer ------------------------------------------------ */
  await settlePage(page, base, reading, 'light');
  const chart = page.locator('[data-chart="area"]').first();
  await chart.waitFor();
  await page.waitForTimeout(1500);
  const box = await chart.locator('.kit-area-plot-wrap').boundingBox();
  /* The newest reading sits at the right end of the plot, the oldest at the left. */
  await page.mouse.click(box.x + box.width - 8, box.y + box.height / 2);
  await page.waitForURL(/\/day\/\d+/);
  assert.equal(dayOf(page.url()), seeded.newest, 'the newest point opens its own day');
  const backUrl = new URL(await back('[data-chart="area"]'));
  assert.equal(backUrl.pathname, '/stats/day-by-day', 'Back returns to the reading');
  assert.equal(backUrl.searchParams.get('from'), span.from, 'with its stretch (from)');
  assert.equal(backUrl.searchParams.get('to'), span.to, 'with its stretch (to)');

  /* ---- The chart: no pointer ------------------------------------------------ */
  await page.waitForTimeout(1500);
  await page.locator('[data-chart="area"]').first().focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  const said = await page.locator('[data-chart-readout]').first().textContent();
  assert.match(said ?? '', /Open/i, 'the readout says what Enter opens');
  assert.match((await page.locator('[data-chart="area"]').first().getAttribute('aria-valuetext')) ?? '', /Open/i, 'a screen reader is told what Enter opens');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/day\/\d+/);
  assert.equal(dayOf(page.url()), seeded.second, 'the keyboard opens the day it is on');

  /* ---- The mood strip: a pointer, on a cold load and on the mounted door ---- */
  for (const visit of ['cold', 'return']) {
    if (visit === 'cold') await settlePage(page, base, '/stats', 'light');
    else {
      await page.locator('[data-reading="day-by-day"]').click();
      await page.waitForSelector('[data-chart="area"]');
      await back('[data-strip-step="3"]');
    }
    await onTop('[data-strip-step="3"]');
    await page.waitForTimeout(1200);
    assert.match((await page.locator('[data-strip-step="3"]').getAttribute('aria-label')) ?? '', /Show the entries/, `${visit}: the segment says what it opens`);
    await page.locator('[data-strip-step="3"]').click();
    const sheet = page.locator('[data-mood-sheet]');
    await sheet.waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-mood-sheet] [data-entry-row], [data-mood-sheet] a[href^="/entry/"]').length > 0);
    const text = (await sheet.textContent()) ?? '';
    const found = moods.map((mood, i) => [mood, i]).filter(([, i]) => new RegExp(`Marker ${i}\\b`).test(text));
    assert.equal(found.length, 5, `${visit}: the mood-3 segment lists its five entries`);
    assert.ok(found.every(([mood]) => mood === 3), `${visit}: and no entry at another mood`);
    await page.locator('[role="dialog"]').getByRole('button', { name: 'Done' }).click();
    await sheet.waitFor({ state: 'detached' });
  }

  /* ---- The mood strip: no pointer ------------------------------------------- */
  await page.locator('[data-strip-step="4"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('[data-mood-sheet]').waitFor();
  await page.waitForTimeout(600);
  const four = (await page.locator('[data-mood-sheet]').textContent()) ?? '';
  assert.equal(moods.filter((mood, i) => new RegExp(`Marker ${i}\\b`).test(four) && mood === 4).length, 4, 'the keyboard opens the mood-4 entries');

  assert.deepEqual(errors, [], 'no page errors');
  console.log(`lookback opens days: ok${stalls ? ` (${stalls} Back stalled in the dev server and was reloaded)` : ''}`);
} finally {
  await browser.close();
  await server.close();
}
