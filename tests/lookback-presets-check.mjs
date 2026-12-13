/* The four stretch presets on Look back and on a reading screen. Each sets the stretch it
   names (the rail's ends or the reading's own dates), the rail's ends travel there instead
   of cutting, and a stretch chosen on a reading is the one the door shows on the way back.

   node tests/lookback-presets-check.mjs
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

const railSpan = () =>
  page.locator('[data-span-timeline]').evaluate((el) => [Number(el.dataset.spanStart), Number(el.dataset.spanEnd)]);
const iso = (day) => new Date(day * 86400000).toISOString().slice(0, 10);

try {
  await settlePage(page, base, '/care', 'light');
  /* A journal long enough that the four stretches differ. */
  const today = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    const today = todayEpochDay();
    await j.entries.upsertEntry({ epochDay: today - 900, mood: 4, note: 'The first day of the journal' });
    for (let i = 1; i < 40; i++) await j.entries.upsertEntry({ epochDay: today - i * 11, mood: 3, note: `Day ${i}` });
    return today;
  });
  const yearStart = await page.evaluate(() => {
    const d = new Date(new Date().getFullYear(), 0, 1);
    return Math.round((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
  });
  /* Where the rail begins, asked the way the door asks it: the earliest of the journal's
     bounds, the milestones and the eras the demo journal already holds. */
  const railStart = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { vocabulary } = await import('/src/lib/data/vocabulary/vocabulary.ts');
    const { historyStart } = await import('/src/lib/data/lookBackSpan.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    return historyStart(
      { bounds: await j.eras.getJournalBounds(), milestones: vocabulary.milestones, eras: await j.eras.getEras() },
      todayEpochDay()
    );
  });
  const expected = {
    d30: [today - 29, today],
    d90: [today - 89, today],
    year: [Math.max(railStart, yearStart), today],
    all: [railStart, today]
  };

  /* ---- The door: each preset sets the span the rail holds ---------------- */
  await settlePage(page, base, '/stats', 'light');
  await page.waitForSelector('[data-span-presets]');
  assert.deepEqual(await railSpan(), expected.d30, 'the door opens on the last 30 days');
  assert.equal(
    await page.locator('[data-span-presets] [data-segment="d30"]').getAttribute('aria-checked'),
    'true',
    'the 30-day preset says it is the chosen one'
  );

  for (const key of ['all', 'd90', 'year', 'd30']) {
    const before = await railSpan();
    await page.locator(`[data-span-presets] [data-segment="${key}"]`).click();
    /* The rail's ends travel: the handle that has to move is seen between its two places
       before it lands, rather than only at either end. */
    const seen = await page.evaluate(
      ({ key, before, after }) =>
        new Promise((resolve) => {
          const handle = document.querySelector('[data-span-handle="start"]');
          const at = [];
          const t0 = performance.now();
          const tick = () => {
            at.push(Math.round(handle.getBoundingClientRect().x));
            if (performance.now() - t0 < 900) requestAnimationFrame(tick);
            else resolve([...new Set(at)].length);
          };
          requestAnimationFrame(tick);
        }),
      { key, before, after: expected[key] }
    );
    await page.waitForFunction(
      ([s, e]) => {
        const el = document.querySelector('[data-span-timeline]');
        return Number(el.dataset.spanStart) === s && Number(el.dataset.spanEnd) === e;
      },
      expected[key]
    );
    assert.deepEqual(await railSpan(), expected[key], `${key} sets the span it names`);
    assert.equal(
      await page.locator(`[data-span-presets] [data-segment="${key}"]`).getAttribute('aria-checked'),
      'true',
      `${key} is marked chosen`
    );
    if (before[0] !== expected[key][0]) assert.ok(seen > 3, `${key}: the start handle travelled (${seen} distinct places)`);
    await page.waitForTimeout(700);
  }

  /* A span dragged to its own two days leaves no preset chosen. */
  await page.locator('[data-span-handle="start"]').focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(800);
  assert.equal(await page.locator('[data-span-presets] [aria-checked="true"]').count(), 0, 'a custom stretch leaves nothing chosen');

  /* ---- A reading: the same presets, and the stretch goes back with you --- */
  await page.locator('[data-span-presets] [data-segment="d90"]').click();
  await page.waitForTimeout(900);
  const href = await page.locator('[data-reading="day-by-day"]').getAttribute('href');
  const url = new URL(href, base);
  assert.equal(url.searchParams.get('from'), iso(expected.d90[0]), 'the reading opens at the door stretch');
  await page.locator('[data-reading="day-by-day"]').click();
  await page.waitForSelector('[data-reading-span]');
  await page.waitForSelector('[data-span-presets]');
  assert.equal(
    await page.locator('[data-span-presets] [data-segment="d90"]').getAttribute('aria-checked'),
    'true',
    'the reading shows the stretch it was opened at'
  );

  for (const key of ['all', 'year', 'd30']) {
    await page.locator(`[data-span-presets] [data-segment="${key}"]`).click();
    await page.waitForFunction(
      ([from, to]) => {
        const q = new URL(location.href).searchParams;
        return q.get('from') === from && q.get('to') === to;
      },
      [iso(expected[key][0]), iso(expected[key][1])]
    );
    assert.equal(
      await page.locator(`[data-span-presets] [data-segment="${key}"]`).getAttribute('aria-checked'),
      'true',
      `reading: ${key} is marked chosen`
    );
    await page.waitForTimeout(500);
  }
  await page.locator('[data-span-presets] [data-segment="all"]').click();
  await page.waitForFunction(([from]) => new URL(location.href).searchParams.get('from') === from, [iso(expected.all[0])]);
  await page.waitForTimeout(600);

  /* Back to the door, which stayed mounted: the stretch chosen on the reading is its span. */
  await page.goBack();
  await page.waitForSelector('[data-span-timeline]');
  await page.waitForTimeout(1200);
  assert.deepEqual(await railSpan(), expected.all, 'the door shows the stretch chosen on the reading');
  assert.equal(
    await page.locator('[data-span-presets] [data-segment="all"]').getAttribute('aria-checked'),
    'true',
    'and marks that preset'
  );

  assert.deepEqual(errors, [], 'no page errors');
  console.log('lookback presets: ok');
} finally {
  await browser.close();
  await server.close();
}
