/* Run against the demo build: VITE_DEMO=1 npm run build && node tests/guards/tag-picker-find-check.mjs.
   tagFind.test.ts owns what matches and where a new tag may go, and tags.test.ts owns which tags
   are recent. This guard proves the editor's wiring with forty tags: three letters narrow the
   picker, the latest entry's tags lead the recent row, and a tag made in place is picked, saved
   with the entry and offered again as recent. */
import assert from 'node:assert/strict';
import { launchChromium, previewBuild, settlePage, toEntryStepWith } from '../browser-harness.mjs';

const app = await previewBuild(process.cwd());
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const errors = [];
const EXTRA = ['choir', 'climbing', 'cooking', 'gaming', 'gardening', 'journaling', 'laser', 'makeup', 'reading', 'shaving', 'singing', 'swimming'];
const chips = (page) =>
  page.$$eval('[data-editor-section="tags"] .tag-group:not([data-tag-recent]) .tag-chip[data-tag]', (all) =>
    all.filter((c) => c.getClientRects().length > 0).map((c) => c.getAttribute('data-tag'))
  );
const pressed = (page) =>
  page.$$eval('[data-editor-section="tags"] .tag-group:not([data-tag-recent]) .tag-chip[data-tag][aria-pressed="true"]', (all) =>
    [...new Set(all.map((c) => c.getAttribute('data-tag')))]
  );
const recentShown = (page) =>
  page.$$eval('[data-tag-recent] .tag-chip[data-tag]', (all) => all.filter((c) => !c.closest('[hidden]')).map((c) => c.getAttribute('data-tag')));
const recentAll = (page) => page.$$eval('[data-tag-recent] .tag-chip[data-tag]', (all) => all.map((c) => c.getAttribute('data-tag')));

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en', timezoneId: 'Europe/Warsaw' });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.stack));

  await settlePage(page, base, '/settings/tags', 'light');
  await page.locator('[data-tag-group="activities"] button[aria-expanded]').first().click();
  for (const label of EXTRA) {
    await page.locator('[data-tag-group="activities"] [data-add-tag]').click();
    await page.locator('#newtag-input').fill(label);
    await page.locator('[data-save-new-tag]').click();
    await page.locator('[data-save-new-tag]').waitFor({ state: 'detached' });
  }

  await page.goto(`${base}/calendar`, { waitUntil: 'networkidle' });
  const latest = await page.locator('a[href^="/entry/"]').first().getAttribute('href');
  await page.goto(`${base}${latest}`, { waitUntil: 'networkidle' });
  await page.locator('[data-section-chip="tags"]').click();
  await page.waitForSelector('[data-editor-section="tags"] .tag-chip');
  const all = await chips(page);
  assert.ok(all.length >= 40, `forty tags to pick from, saw ${all.length}`);
  const carried = await pressed(page);
  assert.ok(carried.length > 0, 'the latest entry carries tags');
  assert.ok(carried.includes((await recentShown(page))[0]), 'the latest entry leads the recent row');

  await page.locator('[data-tag-find-open]').click();
  await page.locator('[data-tag-find] input').fill('lon');
  await page.waitForFunction(() => !document.querySelector('[data-editor-section="tags"] [data-tag="e-sad"]'));
  const narrowed = await chips(page);
  assert.ok(narrowed.includes('e-lonely'), 'lonely is found under sad');
  assert.ok(narrowed.length < 5, `three letters narrow forty tags, left ${narrowed.join(', ')}`);

  await page.locator('[data-tag-find] input').fill('pottery');
  await page.locator('[data-tag-add-start]').click();
  await page.locator('[data-add-to="activities"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-add-to]'));
  assert.equal(await page.locator('[data-tag-find] input').inputValue(), '', 'the field clears once the tag is made');
  assert.equal(await page.locator('[data-toast]').count(), 1, 'adding says it worked');
  const made = (await pressed(page)).find((id) => !carried.includes(id));
  assert.ok(made, 'the new tag is picked on the draft');

  await page.getByRole('button', { name: /save entry/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/entry/'));
  await page.goto(`${base}${latest}`, { waitUntil: 'networkidle' });
  await page.locator('[data-section-chip="tags"]').click();
  await page.waitForSelector('[data-editor-section="tags"] .tag-chip');
  assert.ok((await pressed(page)).includes(made), 'the new tag was saved with the entry');

  await settlePage(page, base, '/entry/new/today?seedMood=4', 'light');
  await toEntryStepWith(page, '[data-entry-step="marks"]');
  await page.waitForSelector('[data-tag-recent] .tag-chip');
  assert.ok((await recentAll(page)).includes(made), 'the new tag is offered again as recent');
  assert.ok([...carried, made].includes((await recentShown(page))[0]), 'the last entry leads the recent row');

  assert.deepEqual(errors, [], 'no browser errors');
  console.log('PASS tag picker narrows forty tags, offers recent ones and adds a tag in place');
} finally {
  await browser.close();
  await app.httpServer.close();
}
