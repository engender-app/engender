import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

/* Change dose from the regimen editor: the running episode ends the day before and a new one
   opens on the chosen day with the schedule and reminders carried over. Closing the change
   writes nothing, saving says so with an Undo that restores the single episode, and Care
   reads the two episodes as one course on a cold load and on a return visit. */

const server = await createServer({ cacheDir: '.svelte-kit/regimen-change-vite', server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const base = server.resolvedUrls.local[0];

async function navigate(path) {
  await page.evaluate((path) => {
    const link = document.createElement('a');
    link.href = path;
    document.body.append(link);
    link.click();
    link.remove();
  }, path);
  await page.waitForURL((url) => url.pathname === path);
}
const stored = () => page.evaluate(async () => {
  const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
  const j = bootState.journal;
  return {
    episodes: await j.regimen.getEpisodes(),
    schedules: await j.doses.getSchedules(),
    reminders: await j.reminders.getReminders()
  };
});
const today = () => page.evaluate(async () => (await import('/src/lib/data/epochDay.ts')).todayEpochDay());
const gone = () => page.waitForSelector('[data-sheet]', { state: 'detached' });

try {
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  const day = await today();
  await page.evaluate(async (day) => {
    const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
    const j = bootState.journal;
    const id = await j.regimen.upsertEpisode({ drug: 'Ester check', drugClass: 'hrt', ester: 'valerate', dose: 4, doseUnit: 'mg', route: 'oral', interval: 'every 2 days', startEpochDay: day - 30, endEpochDay: null, endReason: null });
    await j.doses.upsertSchedule({ episodeId: id, recurrence: { kind: 'everyNDays', everyNDays: 2 }, dosesPerDay: 1, doseAmounts: [{ dose: 4, doseUnit: 'mg' }], autoLogFromEpochDay: null, reminderTimes: ['09:00'] });
  }, day);

  const openChange = async () => {
    await page.locator('[data-episode]', { hasText: 'Ester check' }).click();
    await page.locator('[data-change-dose]').click();
    await page.locator('#change-dose').waitFor();
  };

  await navigate('/care/regimen');
  await openChange();
  assert.match(await page.locator('[data-change-current]').innerText(), /4 mg/);
  assert.equal(await page.locator('#change-dose').inputValue(), '4');
  await page.waitForSelector('#regimen-dose', { state: 'detached' });
  await page.locator('#change-dose').fill('6');
  await page.locator('[data-close-change]').click();
  await page.locator('[data-discard-record]').click();
  await gone();
  let now = await stored();
  assert.equal(now.episodes.length, 1);
  assert.equal(now.episodes[0].endEpochDay, null);
  assert.equal(now.episodes[0].dose, 4);
  console.log('PASS closing a change writes nothing');

  await openChange();
  await page.locator('#change-dose').fill('0');
  await page.locator('#change-dose').fill('');
  assert.equal(await page.locator('[data-save-change]').isDisabled(), true);
  await page.locator('#change-dose').fill('6');
  assert.equal(await page.locator('[data-save-change]').isDisabled(), false);
  await page.locator('[data-save-change]').click();
  await gone();
  await page.locator('[data-toast]', { hasText: 'changed to 6 mg' }).waitFor();
  now = await stored();
  assert.equal(now.episodes.length, 2);
  const [first, second] = now.episodes;
  assert.equal(first.endEpochDay, day - 1);
  assert.equal(second.startEpochDay, day);
  assert.equal(second.endEpochDay, null);
  assert.equal(second.dose, 6);
  assert.equal(second.drug, 'Ester check');
  const next = now.schedules.find((s) => s.episodeId === second.id);
  assert.deepEqual(next.recurrence, { kind: 'everyNDays', everyNDays: 2 });
  assert.deepEqual(next.doseAmounts, [{ dose: 6, doseUnit: 'mg' }]);
  assert.deepEqual(now.reminders.filter((r) => r.autoSource === `dose:${second.id}`).map((r) => r.time), ['09:00']);
  assert.equal(now.reminders.filter((r) => r.autoSource === `dose:${first.id}`).length, 0);
  console.log('PASS saving ends the old episode the day before and carries the schedule and reminders');

  await page.locator('[data-toast-action]').click();
  await page.waitForFunction(async () => {
    const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
    return (await bootState.journal.regimen.getEpisodes()).length === 1;
  });
  now = await stored();
  assert.equal(now.episodes[0].dose, 4);
  assert.equal(now.episodes[0].endEpochDay, null);
  assert.equal(now.schedules.length, 1);
  assert.deepEqual(now.reminders.filter((r) => r.autoSource === `dose:${now.episodes[0].id}`).map((r) => r.time), ['09:00']);
  console.log('PASS undo restores the single episode');
  await openChange();
  await page.locator('#change-dose').fill('6');
  await page.locator('[data-save-change]').click();
  await gone();

  /* Care lists the course once, at the new dose, on a return visit as on a cold load. */
  await navigate('/care');
  await page.locator('[data-care-med]').first().waitFor().catch(() => {});
  const care = await page.locator('body').innerText();
  assert.match(care, /6 mg/);
  assert.doesNotMatch(care, /4 mg/);
  await navigate('/care/regimen');
  await page.locator('[data-episode]').first().waitFor();
  assert.equal(await page.locator('[data-episode]').count(), 2);
  console.log('PASS Care and the regimen list read both episodes');

  assert.deepEqual(errors, []);
} catch (error) {
  console.error('Route', page.url(), 'Page errors', errors, await page.locator('body').innerText());
  throw error;
} finally {
  await browser.close();
  await server.close();
}
