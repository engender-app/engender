import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium, settlePage } from '../browser-harness.mjs';

const server = await createServer({ server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(10000);

const sessions = () =>
  page.evaluate(async () => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    return (await journal.taper.getSessions()).map((s) => ({ epochDay: s.epochDay, note: s.note }));
  });
const undo = async () => {
  await page.locator('[data-toast] [data-toast-action]').click();
};
const waitChecked = (key, on) =>
  page.waitForFunction(([k, v]) => document.querySelector(`[data-row-main="${k}"]`)?.getAttribute('aria-checked') === String(v), [key, on]);
const todayMain = page.locator('[data-row-main="dilation-today"]');
const todayNote = page.locator('[data-row-action="dilation-today"]');

try {
  await settlePage(page, base, '/health/dilation', 'light');
  const today = await page.evaluate(async () => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    const day = todayEpochDay();
    const procedureId = await journal.procedures.upsertProcedure({
      name: 'Tick test',
      surgeryEpochDay: day - 10,
      kind: 'vaginoplasty'
    });
    await journal.taper.upsertTaper({ procedureId, startEpochDay: day - 3, stages: [{ everyNDays: 1, days: 30 }] });
    return day;
  });
  await page.goto(`${base}/health/dilation`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });

  // One tap logs today's session, says so, and offers undo; no sheet opens.
  await todayMain.waitFor();
  assert.equal(await todayMain.getAttribute('aria-checked'), 'false', 'an open session is announced as not done');
  await todayMain.click();
  await page.locator('[data-toast][data-toast-kind="saved"]').waitFor();
  assert.deepEqual(await sessions(), [{ epochDay: today, note: '' }], 'one tap writes one session');
  await waitChecked('dilation-today', true);
  assert.equal(await page.locator('[data-sheet]').count(), 0, 'the tap opens no sheet');

  // Undo clears it.
  await undo();
  await waitChecked('dilation-today', false);
  assert.deepEqual(await sessions(), [], 'undo removes the session');

  // The note control still reaches the note and saves it as a done session.
  await todayNote.click();
  await page.locator('input[name="dilation-session-note"]').fill('went fine');
  await page.locator('[data-save-dilation-session]').click();
  await waitChecked('dilation-today', true);
  assert.deepEqual(await sessions(), [{ epochDay: today, note: 'went fine' }], 'the note control saves a session with its note');

  // Tapping a done row takes it back, with undo that restores note and all.
  await todayMain.click();
  await waitChecked('dilation-today', false);
  assert.deepEqual(await sessions(), [], 'tapping a done row clears it');
  await undo();
  await waitChecked('dilation-today', true);
  assert.deepEqual(await sessions(), [{ epochDay: today, note: 'went fine' }], 'undo puts the note back');

  // A past day's row ticks that day, and the screen answers the same on a return visit.
  const past = page.locator(`[data-row-main="${today - 1}"]`);
  await past.click();
  await waitChecked(today - 1, true);
  // An Undo left over from a tick does not throw away a note added since.
  await page.locator(`[data-row-main="${today - 2}"]`).click();
  await waitChecked(today - 2, true);
  await page.locator(`[data-row-action="${today - 2}"]`).click();
  await page.locator('input[name="dilation-session-note"]').fill('kept');
  await page.locator('[data-save-dilation-session]').click();
  await page.locator('[data-sheet]').waitFor({ state: 'detached' });
  // The newest toast with an Undo is the one this tick raised.
  await page.evaluate(() => {
    const toasts = [...document.querySelectorAll('[data-toast]')].filter((t) => t.querySelector('[data-toast-action]'));
    toasts.sort((a, b) => Number(b.getAttribute('data-toast-id')) - Number(a.getAttribute('data-toast-id')));
    toasts[0].querySelector('[data-toast-action]').click();
  });
  await page.waitForTimeout(500);
  assert.ok((await sessions()).some((s) => s.epochDay === today - 2 && s.note === 'kept'), 'a stale Undo keeps a session that has a note');

  // Leaving by the screen's own back link and coming back through the router, without a reload, keeps the ticks.
  await page.locator('a[href="/health/surgery"]').first().click();
  await page.waitForFunction(() => location.pathname === '/health/surgery');
  await page.evaluate(() => {
    const a = document.createElement('a');
    a.href = '/health/dilation';
    a.dataset.probeReturn = '';
    document.body.append(a);
    a.click();
    a.remove();
  });
  await page.waitForFunction(() => location.pathname === '/health/dilation');
  await waitChecked(today - 1, true);
  await waitChecked('dilation-today', true);

  // A cold load reads the same.
  await page.goto(`${base}/health/dilation`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  await waitChecked(today - 1, true);
  // A day that expects two sessions: the row tapped is the row that changes.
  await page.evaluate(async (day) => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    for (const s of await journal.taper.getSessions()) if (s.epochDay === day) await journal.taper.deleteSession(s.id);
    const taper = await journal.taper.getTaper();
    await journal.taper.upsertTaper({ id: taper.id, procedureId: taper.procedureId, startEpochDay: taper.startEpochDay, stages: [{ everyNDays: 1, timesPerDay: 2, days: 30 }] });
  }, today);
  await page.goto(`${base}/health/dilation`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  const second = page.locator('[data-row-main="dilation-today-1"]');
  await second.waitFor();
  const checked = (key) => page.locator(`[data-row-main="${key}"]`).getAttribute('aria-checked');
  const countToday = async () => (await sessions()).filter((s) => s.epochDay === today).length;

  // The second row is not a tick target while the first is open.
  assert.equal(await second.getAttribute('aria-disabled'), 'true', 'a later open row is not a tick target');
  await second.click({ force: true });
  await page.waitForTimeout(400);
  assert.equal(await countToday(), 0, 'tapping the second row while the first is open logs nothing');
  assert.equal(await checked('dilation-today'), 'false');
  assert.equal(await checked('dilation-today-1'), 'false');

  // The first row ticks itself, and the second stays open.
  await todayMain.click();
  await waitChecked('dilation-today', true);
  assert.equal(await checked('dilation-today-1'), 'false', 'ticking the first row leaves the second open');

  // Now the second is the target; the first is held once the second is ticked.
  assert.notEqual(await second.getAttribute('aria-disabled'), 'true');
  await second.click();
  await waitChecked('dilation-today-1', true);
  assert.equal(await todayMain.getAttribute('aria-disabled'), 'true', 'a ticked row with a ticked row after it is held');
  assert.equal(await checked('dilation-today'), 'true');

  // Unticking the second leaves the first ticked, in place.
  await second.click();
  await waitChecked('dilation-today-1', false);
  assert.equal(await checked('dilation-today'), 'true', 'unticking the second row leaves the first ticked');
  assert.equal(await countToday(), 1);
  console.log('PASS: a dilation session ticks in one tap, undoes, keeps its note control, and says its state');
} finally {
  await browser.close();
  await server.close();
}
