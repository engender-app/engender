import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { createReporter, launchChromium } from './browser-harness.mjs';

// Real app on the dev server. A past slot of the Schedule tab with nothing logged opens the dose
// editor on that slot's day and amount; saving fills the row, Undo empties it again. Run twice
// over, since Care's doors stay mounted: once on the first visit and once on a return to it.
const server = await createServer({ server: { port: 0, watch: null, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await launchChromium();
const { block, ok, finish } = createReporter();

const route = (page, path) => page.evaluate(async (path) => {
  const { goto } = await import('/node_modules/@sveltejs/kit/src/runtime/app/navigation/client.js');
  await goto(path);
}, path);

const storedDoses = (page) => page.evaluate(async () => {
  const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
  const { epochDayFromTimestamp } = await import('/src/lib/data/epochDay.ts');
  return (await journal.doses.getDoses(0, 100000)).map((d) => ({ day: epochDayFromTimestamp(d.timestamp), dose: d.dose, unit: d.doseUnit, drug: d.drug, status: d.status }));
});

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();

  // A twice-daily schedule (2 mg, then 3 mg) that began ten days ago; both doses are logged every day
  // except today - 3 (neither) and today - 5 (only the first).
  const { today } = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay, startOfDayTimestamp } = await import('/src/lib/data/epochDay.ts');
    const today = todayEpochDay();
    const episodeId = await j.regimen.upsertEpisode({
      drug: 'Late dose proof', ester: null, dose: 2, doseUnit: 'mg', route: 'oral', interval: 'daily',
      startEpochDay: today - 10, endEpochDay: null, endReason: null
    });
    await j.doses.upsertSchedule({
      episodeId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 2,
      doseAmounts: [{ dose: 2, doseUnit: 'mg' }, { dose: 3, doseUnit: 'mg' }], autoLogFromEpochDay: null
    });
    for (let day = today - 10; day < today; day++) {
      if (day === today - 3) continue;
      const doses = day === today - 5 ? [[8, 2]] : [[8, 2], [20, 3]];
      for (const [hour, dose] of doses) {
        await j.doses.upsertDose({ drug: 'Late dose proof', timestamp: startOfDayTimestamp(day) + hour * 3600000, route: 'oral', dose, doseUnit: 'mg', status: 'taken' });
      }
    }
    return { today };
  });
  const slot = `[data-slot="${today - 3}-0"]`;
  const logged = `[data-slot="${today - 4}-0"]`;

  async function lateDose(visit) {
    await block(visit, 3, async () => {
      await route(page, '/care/doses?view=schedule');
      await page.locator(slot).waitFor();
      assert.equal(await page.locator(logged).evaluate((el) => el.tagName), 'DIV', 'a logged slot is still a plain row');
      assert.equal(await page.locator(slot).evaluate((el) => el.tagName), 'BUTTON', 'the waiting slot is a button');
      // A dose fills the first open slot of its day: the second of two open ones waits its turn,
      // and the second of a day whose first is logged is the one to tap.
      assert.equal(await page.locator(`[data-slot="${today - 3}-1"]`).evaluate((el) => el.tagName), 'DIV', 'a later open slot is not tappable yet');
      assert.equal(await page.locator(`[data-slot="${today - 5}-1"]`).evaluate((el) => el.tagName), 'BUTTON', 'the open second slot after a logged first is');
      ok(`${visit}: the waiting slot is a button, a logged one is not, and only the next open slot of a day is`);

      await page.locator(slot).click();
      await page.locator('[data-dose-what]').waitFor();
      assert.match(await page.locator('[data-dose-what] .dose-line-amount').textContent(), /^\s*2\s*mg/);
      await page.locator('[data-dose-when]').click();
      await page.locator('#dose-day').waitFor();
      assert.equal(await page.locator('#dose-day').getAttribute('data-date-value'), await page.evaluate(async (day) => {
        const { dateInputValueFromEpochDay } = await import('/src/lib/data/epochDay.ts');
        return dateInputValueFromEpochDay(day);
      }, today - 3), "the editor is on the slot's day");
      ok(`${visit}: the editor opens on that slot's day and amount`);

      await page.locator('[data-save-dose]').click();
      await page.waitForFunction((s) => document.querySelector(s)?.tagName === 'DIV', slot);
      assert.match(await page.locator(slot).textContent(), /2\s*mg\s*·/, 'the row states the dose now in it');
      assert.equal(await page.locator('[data-slot]').first().isVisible(), true, 'still on the schedule tab');
      assert.equal((await storedDoses(page)).filter((d) => d.day === today - 3).length, 1);
      ok(`${visit}: saving fills the row, and the tab stays on the schedule`);

      await page.locator('[data-toast-kind="dose-saved"] [data-toast-action]').click();
      await page.locator(slot).waitFor();
      await page.waitForFunction((s) => document.querySelector(s)?.tagName === 'BUTTON', slot);
      assert.equal((await storedDoses(page)).filter((d) => d.day === today - 3).length, 0);
      ok(`${visit}: Undo removes the dose and the row is waiting again`);
    });
  }

  await lateDose('first visit');
  await route(page, '/care');
  await page.waitForSelector('[data-care-regimen-days]');
  await lateDose('return visit');

  assert.deepEqual(errors, [], 'no page errors');
  await context.close();
} finally { await browser.close(); await server.close(); }
finish('a waiting schedule slot logs a dose from its row, and Undo puts it back');
