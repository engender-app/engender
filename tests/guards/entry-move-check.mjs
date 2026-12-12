/* Run against the demo build: VITE_DEMO=1 npm run build && node tests/guards/entry-move-check.mjs.
   Node tests own what a move changes in the journal (entryMove.test.ts); this guard proves the
   editor's wiring: the change sheet writes the stored entry without touching unsaved edits,
   the date line follows, Undo puts it back, a later Save keeps the moved day, and the move
   alone does not make Back ask about discarding. */
import assert from 'node:assert/strict';
import { dateValue, fillDate, fillTime, launchChromium, previewBuild, settlePage } from '../browser-harness.mjs';

const app = await previewBuild(process.cwd());
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const errors = [];
const line = (page) => page.locator('[data-screen-subtitle]').first().innerText();
const earlier = (iso, days) => new Date(Date.parse(iso) - days * 86_400_000).toISOString().slice(0, 10);

try {
  for (const language of ['en', 'pl']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: language, timezoneId: 'Europe/Warsaw' });
    page.on('pageerror', (error) => errors.push(error.stack));
    await page.addInitScript((value) => localStorage.setItem('PARAGLIDE_LOCALE', value), language);
    await settlePage(page, base, '/entry/3', 'light');
    await page.waitForFunction(() => document.querySelector('[data-entry-move]:not([disabled])'));
    const original = await line(page);

    const note = page.locator('textarea').first();
    const typed = `${await note.inputValue()} moved`;
    await note.fill(typed);

    await page.locator('[data-entry-move]').click();
    const stored = await dateValue(page.locator('#entry-move-day'));
    assert.equal(await page.locator('[data-entry-move-save]').isDisabled(), true, 'nothing changed, nothing to save');
    const target = earlier(stored, 9);
    await fillDate(page, '#entry-move-day', target);
    await fillTime(page, '#entry-move-time', '21:40');
    await page.locator('[data-entry-move-save]').click();
    await page.locator('[data-entry-move-save]').waitFor({ state: 'detached' });
    await page.waitForFunction((before) => document.querySelector('[data-screen-subtitle]')?.textContent !== before, original);
    assert.match(await line(page), /21:40/, 'the date line shows the new time');
    assert.equal(await note.inputValue(), typed, 'an unsaved edit stays as typed');
    assert.equal(await page.locator('[data-toast]').count(), 1, 'the change says it worked');

    await page.locator('[data-toast] button').click();
    await page.waitForFunction((before) => document.querySelector('[data-screen-subtitle]')?.textContent === before, original);
    assert.equal(await note.inputValue(), typed, 'Undo leaves the unsaved edit alone');

    await page.locator('[data-entry-move]').click();
    await fillDate(page, '#entry-move-day', target);
    await fillTime(page, '#entry-move-time', '21:40');
    await page.locator('[data-entry-move-save]').click();
    await page.locator('[data-entry-move-save]').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: language === 'en' ? /save entry/i : /zapisz wpis/i }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/entry/'));
    await page.goto(`${base}/entry/3`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => /21:40/.test(document.querySelector('[data-screen-subtitle]')?.textContent ?? ''));

    await page.locator('[data-entry-move]').click();
    await fillDate(page, '#entry-move-day', earlier(target, 1));
    await fillTime(page, '#entry-move-time', '08:00');
    await page.locator('[data-entry-move-save]').click();
    await page.locator('[data-entry-move-save]').waitFor({ state: 'detached' });
    await page.goBack();
    await page.waitForURL((url) => !url.pathname.startsWith('/entry/'));
    assert.equal(await page.locator('[data-sheet]').count(), 0, 'a move on its own leaves nothing to discard');
    await page.close();
  }
  assert.deepEqual(errors, [], 'no browser errors');
  console.log('PASS entry day and time change, undo, save and leave in English and Polish');
} finally {
  await browser.close();
  await app.httpServer.close();
}
