/* Compare: the swap between the two periods, and the preset for the stretch after side A.
   Swap exchanges the periods and every figure follows by rolling, not cutting; the new
   preset selects the stretch of equal length right after side A, and is not offered when
   that stretch would reach past today.

   node tests/compare-swap-check.mjs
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

const entryCounts = () =>
  page.locator('[data-compare-entries] .compare-roll').allTextContents().then((t) => t.map(Number));
const settled = (expected) =>
  page.waitForFunction(
    (want) => {
      const got = [...document.querySelectorAll('[data-compare-entries] .compare-roll')].map((e) => Number(e.textContent));
      return got.length === 2 && got[0] === want[0] && got[1] === want[1];
    },
    expected
  );

try {
  await settlePage(page, base, '/care', 'light');
  /* The demo journal already holds entries; these make the last 30 days, the 30 before and
     the 30 before that differ from one another. */
  const today = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    const today = todayEpochDay();
    for (let i = 0; i < 30; i++) await j.entries.upsertEntry({ epochDay: today - i, mood: 4, note: `Recent ${i}` });
    for (let i = 30; i < 40; i++) await j.entries.upsertEntry({ epochDay: today - i, mood: 2, note: `Before ${i}` });
    for (let i = 60; i < 80; i++) await j.entries.upsertEntry({ epochDay: today - i, mood: 3, note: `Older ${i}` });
    return today;
  });

  /* ---- Swap: the periods trade places and the figures roll ---------------- */
  await settlePage(page, base, '/compare', 'light');
  await page.waitForSelector('[data-compare-entries]');
  await page.waitForTimeout(1500);
  const [a0, b0] = await entryCounts();
  assert.ok(Math.abs(a0 - b0) > 5, `the two sides differ enough to see a roll (${a0}, ${b0})`);
  /* The dates a side holds: the last line of its row, wherever its title says them or not. */
  const dates = (side) => page.locator(`[data-compare-pick="${side}"]`).innerText().then((t) => t.trim().split('\n').pop().replace(/^Period [AB]: /, ''));
  const rowA = () => page.locator('[data-compare-pick="a"]').innerText();
  const rowB = () => page.locator('[data-compare-pick="b"]').innerText();
  const before = { a: await dates('a'), b: await dates('b') };

  /* A scale's change reads "+0.4" or "−0.4": signed, B against A as the screen says it. */
  const changes = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('[data-compare-scale]')]
          .map((e) => [e.dataset.compareScale, Number(e.textContent.trim().replace('\u2212', '-'))])
          .filter(([, v]) => Number.isFinite(v))
      )
    );
  const startChanges = await changes();
  const key = Object.keys(startChanges).find((k) => Math.abs(startChanges[k]) >= 0.1);
  assert.ok(key, `some scale has a change to flip (${JSON.stringify(startChanges)})`);

  const rolled = async (action, from, to) => {
    const sampling = page.evaluate(
      (key) =>
        new Promise((resolve) => {
          const seen = new Set();
          const series = [];
          const t0 = performance.now();
          const tick = () => {
            seen.add([...document.querySelectorAll('[data-compare-entries] .compare-roll')].map((e) => e.textContent).join('|'));
            const v = Number(document.querySelector(`[data-compare-scale="${key}"]`)?.textContent.trim().replace('\u2212', '-'));
            if (Number.isFinite(v) && series[series.length - 1] !== v) series.push(v);
            if (performance.now() - t0 < 900) requestAnimationFrame(tick);
            else resolve({ seen: [...seen], series });
          };
          requestAnimationFrame(tick);
        }),
      key
    );
    await action();
    const { seen, series } = await sampling;
    assert.ok(seen.length > 3, `the entry counts rolled from ${from} to ${to} (${seen.length} distinct readings: ${seen.join(' ')})`);
    return series;
  };

  await page.locator('[data-compare-swap]').waitFor();
  const series = await rolled(() => page.locator('[data-compare-swap]').click(), `${a0}|${b0}`, `${b0}|${a0}`);
  await settled([b0, a0]);
  /* Every change takes the opposite sign, and the figure counts through zero to get there. */
  const flipped = await changes();
  for (const [k, v] of Object.entries(startChanges)) {
    assert.ok(Math.abs(flipped[k] + v) < 0.011, `${k}: ${v} became ${flipped[k]} after the swap, not ${-v}`);
  }
  const sign = Math.sign(startChanges[key]);
  assert.equal(Math.sign(series[0]), sign, `the first frame still shows the old sign (${series.join(' ')})`);
  assert.equal(Math.sign(series.at(-1)), -sign, 'and the last the new one');
  assert.ok(series.length > 3, `${key} counted from ${startChanges[key]} to ${-startChanges[key]} (${series.join(' ')})`);
  /* A frame may or may not land on 0 itself, so zero readings are passed over: what counts is
     that the figure goes from one sign to the other once. */
  const signs = series.map(Math.sign).filter(Boolean);
  assert.equal(signs.filter((v, i) => i && v !== signs[i - 1]).length, 1, `the sign changes once, at zero (${series.join(' ')})`);
  assert.equal(await dates('a'), before.b, 'side A now holds the dates side B held');
  assert.equal(await dates('b'), before.a, 'side B now holds the dates side A held');
  await page.locator('[data-compare-swap]').click();
  await settled([a0, b0]);
  assert.equal(await dates('a'), before.a, 'swapping back restores side A');
  assert.equal(await dates('b'), before.b, 'and side B');

  /* ---- The stretch after: not offered while it would reach past today ----- */
  await page.locator('[data-compare-pick="b"]').click();
  await page.waitForSelector('[data-compare-sheet="b"] [data-compare-preset="preceding"]');
  assert.equal(await page.locator('[data-compare-preset="following"]').count(), 0, 'no stretch after a side that ends today');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  /* ---- The stretch after: an earlier side A has one ----------------------- */
  const iso = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
  await settlePage(
    page,
    base,
    `/compare?aStart=${iso(today - 69)}&aEnd=${iso(today - 40)}&bStart=${iso(today - 99)}&bEnd=${iso(today - 70)}`,
    'light'
  );
  await page.waitForTimeout(1500);
  const [a1, b1] = await entryCounts();
  await page.locator('[data-compare-pick="b"]').click();
  await page.locator('[data-compare-preset="following"]').waitFor();
  const sub = await page.locator('[data-compare-preset="following"]').innerText();
  const words = await page.evaluate(async ([start, end]) => {
    const { fmtDay } = await import('/src/lib/data/dates.ts');
    return [fmtDay(start, { day: 'numeric', month: 'short' }), fmtDay(end, { day: 'numeric', month: 'short', year: 'numeric' })];
  }, [today - 39, today - 10]);
  assert.ok(sub.includes(words[0]) && sub.includes(words[1]), `the preset names the 30 days after side A (${words.join(' to ')}): ${sub}`);
  await page.locator('[data-compare-preset="following"]').click();
  await page.waitForTimeout(1500);
  const [a2, b2] = await entryCounts();
  assert.equal(a2, a1, 'side A did not move');
  assert.notEqual(b2, b1, 'the figures followed side B to its new stretch');
  assert.ok((await rowB()).includes('The period after'), 'side B is labelled by the preset');

  /* Side A moves and the stretch after moves with it. */
  await page.locator('[data-compare-swap]').click();
  await settled([b2, a2]);
  assert.ok((await rowA()).includes(words[1]), 'after a swap side A holds the stretch after');

  assert.deepEqual(errors, [], 'no page errors');
  console.log('compare swap: ok');
} finally {
  await browser.close();
  await server.close();
}
