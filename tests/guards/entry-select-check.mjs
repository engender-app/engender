/* Run with the dev server: node tests/guards/entry-select-check.mjs.
   Journal and Search let several entries be picked, by a hold or by Select with the keyboard,
   and the foot bar stars, unstars or trashes the lot: starring marks every pick, trashing
   removes every pick and one Undo brings them all back. Leaving the screen drops the picks,
   including the Journal door that stays mounted between visits. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

const server = await createServer({ server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

async function visit(href) {
  await page.evaluate((href) => {
    document.querySelector('#select-proof-link')?.remove();
    const link = document.createElement('a');
    link.href = href; link.id = 'select-proof-link'; link.textContent = 'Open';
    document.body.append(link);
  }, href);
  await page.locator('#select-proof-link').click();
  await page.evaluate(() => document.querySelector('#select-proof-link')?.remove());
}
/* The other doors stay mounted and carry rows of the same entries, so every lookup is scoped to
   the list of the screen under test. */
let scope = '.cal-days';
const row = (id) => page.locator(`${scope} [data-entry-card="${id}"]`);
const count = () => page.locator('[data-hold-select-count]');
const stars = () => page.locator(`${scope} [data-entry-card] [data-entry-star]`).count();
const gone = (id) => row(id).waitFor({ state: 'detached' });

/* Pick by holding: a still press of half a second starts picking with that row. */
async function hold(id) {
  /* A bar still leaving from the last action would answer the wait below before the hold has run. */
  await page.locator('[data-hold-select-bar]').waitFor({ state: 'detached' });
  await row(id).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  /* Still before the press: a row that is still travelling takes the pointer out from under it. */
  await page.waitForFunction(([s, id]) => {
    const top = document.querySelector(`${s} [data-entry-card="${id}"]`).getBoundingClientRect().top;
    const before = window.__holdTop;
    window.__holdTop = top;
    return before === top;
  }, [scope, id], { polling: 'raf' });
  /* A view transition hit-tests as the root alone until it finishes. */
  await page.waitForFunction(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2) !== document.documentElement);
  const box = await row(id).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.locator('[data-hold-select-bar]').waitFor();
  await page.mouse.up();
}
/* Centred first: the fixed nav and the bar would otherwise sit over an edge-scrolled row. */
async function tap(id) {
  await row(id).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await row(id).click();
}
async function pickThree(ids) {
  await hold(ids[0]);
  await tap(ids[1]);
  await tap(ids[2]);
  await page.waitForFunction(() => /3/.test(document.querySelector('[data-hold-select-count]')?.textContent ?? ''));
}

/* The three rows a test acts on, and a fourth left alone to prove only picks change. */
async function checkEntryActions(ids, where) {
  assert.equal(await stars(), 0, `${where}: nothing starts starred`);

  await pickThree(ids);
  await page.locator('[data-entry-select-star]').click();
  await page.waitForFunction((s) => document.querySelectorAll(`${s} [data-entry-card] [data-entry-star]`).length === 3, scope);
  await page.locator('[data-hold-select-bar]').waitFor({ state: 'detached' });
  await page.locator('[data-toast]').filter({ hasText: 'Starred 3 entries' }).waitFor();
  assert.equal(await row(ids[3]).locator('[data-entry-star]').count(), 0, `${where}: the entry left out stays unstarred`);

  /* The keyboard and screen-reader way: Select, then Space on a row picks it. */
  await page.locator('[data-entry-select-start]:visible').click();
  await page.waitForFunction(([s, id]) => document.activeElement === document.querySelector(`${s} [data-entry-card="${id}"]`), [scope, ids[0]]);
  assert.equal(await row(ids[0]).getAttribute('role'), 'checkbox', `${where}: picking rows are checkboxes to a screen reader`);
  await page.keyboard.press('Space');
  await row(ids[1]).focus();
  await page.keyboard.press('Space');
  assert.match(await count().innerText(), /2/);
  assert.equal(await row(ids[0]).getAttribute('aria-checked'), 'true');
  await page.locator('[data-entry-select-unstar]').click();
  await page.waitForFunction((s) => document.querySelectorAll(`${s} [data-entry-card] [data-entry-star]`).length === 1, scope);

  await pickThree(ids);
  await page.locator('[data-entry-select-trash]').click();
  await Promise.all(ids.slice(0, 3).map(gone));
  assert.equal(await row(ids[3]).count(), 1, `${where}: the entry left out stays`);
  const trashedToast = page.locator('[data-toast]').filter({ hasText: 'Moved 3 entries to trash' });
  await trashedToast.waitFor();
  await trashedToast.locator('button').click();
  await page.locator('[data-toast]').filter({ hasText: '3 entries restored' }).waitFor();
  await Promise.all(ids.slice(0, 3).map((id) => row(id).waitFor()));
  const trashed = await page.evaluate(async () => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    return (await journal.entries.trashedEntries()).length;
  });
  assert.equal(trashed, 0, `${where}: one Undo restores every trashed entry`);

  await page.evaluate(async (ids) => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    for (const id of ids) await journal.entries.setEntryStarred(id, false);
  }, ids);
  await page.waitForFunction((s) => document.querySelectorAll(`${s} [data-entry-card] [data-entry-star]`).length === 0, scope);
}

try {
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }
  const ids = await page.evaluate(async () => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    const { currentDay } = await import('/src/lib/stores/today.svelte.ts');
    const today = currentDay();
    const made = [];
    for (const [n, word] of ['alpha', 'bravo', 'charlie', 'delta'].entries()) {
      made.push(await journal.entries.upsertEntry({ epochDay: today - n, mood: 3, note: `Pick ${word}` }));
    }
    return made;
  });

  await visit('/calendar');
  await page.waitForFunction((id) => document.querySelector(`.cal-days [data-entry-card="${id}"]`), ids[3]);
  await checkEntryActions(ids, 'Journal');

  /* Picks do not outlive the screen: the Journal door stays mounted when another door shows. */
  await page.locator('.cal-days').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.locator('[data-entry-select-start]:visible').click();
  await tap(ids[0]);
  await page.locator('[data-hold-select-bar]').waitFor();
  await visit('/');
  await page.locator('[data-hold-select-bar]').waitFor({ state: 'detached' });
  await visit('/calendar');
  await page.waitForFunction((id) => document.querySelector(`.cal-days [data-entry-card="${id}"]`), ids[0]);
  assert.equal(await page.locator('[data-hold-select-bar]').count(), 0, 'Journal: a return visit starts with nothing picked');
  assert.equal(await page.locator('.cal-days [data-entry-card][aria-checked="true"]').count(), 0, 'Journal: no row still reads as picked');

  await visit('/search');
  scope = '.search-answer';
  await page.locator('#q').fill('Pick');
  await page.waitForFunction((id) => document.querySelector(`.search-answer [data-entry-card="${id}"]`), ids[3]);
  await checkEntryActions(ids, 'Search');

  await page.locator('[data-entry-select-start]:visible').click();
  await tap(ids[0]);
  await page.locator('[data-hold-select-bar]').waitFor();
  await visit('/calendar');
  await visit('/search');
  assert.equal(await page.locator('[data-hold-select-bar]').count(), 0, 'Search: a return visit starts with nothing picked');

  assert.deepEqual(errors, []);
  console.log('PASS Journal and Search: hold or Select picks entries, star, unstar, trash with one Undo, picks end with the screen');
} finally {
  await page.close(); await browser.close(); await server.close();
}
