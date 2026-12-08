/* A text-only sheet that refuses a save says why, under its field, and keeps the sheet
   open: a comfort item, a tag, a tag group, a body region and a custom scale, each with a
   blank text. A tag or scale named like another (ignoring case and surrounding spaces,
   and a built-in's shown name too) is refused the same way, and a rename onto a sibling.

   VITE_DEMO=1 npm run build && node tests/guards/name-refusals-check.mjs [--root <tree>] */
import assert from 'node:assert/strict';
import { launchChromium, previewBuild, settlePage } from '../browser-harness.mjs';

const rootAt = process.argv.indexOf('--root');
const app = await previewBuild(rootAt > -1 ? process.argv[rootAt + 1] : process.cwd());
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const errors = [];
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const page = await context.newPage();
page.setDefaultTimeout(8000);
page.on('pageerror', (error) => errors.push(error.message));

const problem = () => page.locator('[data-field-problem]');
/** The line's own clip-open has finished: its height has stopped changing. */
const settled = () => page.waitForFunction(() => {
  const el = document.querySelector('[data-field-problem]');
  if (!el) return false;
  const h = el.getBoundingClientRect().height;
  const prev = window.__problemH;
  window.__problemH = h;
  return prev === h && h > 0;
}, null, { polling: 100 });
const sheetOpen = () => page.locator('[data-sheet]').count().then((n) => n > 0);
let failed = 0;
async function expectLine(name, run) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(error.message).split('\n')[0]}`);
  }
}
async function refused(save, note) {
  await save.click();
  await problem().first().waitFor({ state: 'visible' });
  await settled();
  assert.equal(await sheetOpen(), true, `${note}: the sheet stays open`);
  assert.equal(await problem().count(), 1, `${note}: a line says why`);
  assert.ok((await problem().innerText()).trim().length > 0, `${note}: the line has words`);
}
async function closeSheet() {
  await page.keyboard.press('Escape');
  const discard = page.getByRole('button', { name: /discard|leave/i }).first();
  await Promise.race([
    page.waitForSelector('[data-sheet]', { state: 'detached' }),
    discard.waitFor({ state: 'visible' }).then(() => discard.click()).then(() => page.waitForSelector('[data-sheet]', { state: 'detached' }))
  ]);
}

try {
  await settlePage(page, base, '/doubt/comfort', 'light');
  await expectLine('comfort: blank save', async () => {
    await page.locator('[data-add-comfort-item], [data-notice] .btn-primary').first().click();
    await page.fill('#comfort-item-text', '   \n ');
    await refused(page.locator('[data-save-comfort-item]'), 'comfort');
    await page.fill('#comfort-item-text', 'a walk');
    await problem().waitFor({ state: 'detached' });
    assert.equal(await problem().count(), 0, 'the line goes once there is text');
    await page.locator('[data-save-comfort-item]').click();
    await page.waitForSelector('[data-sheet]', { state: 'detached' });
  });

  await settlePage(page, base, '/settings/tags', 'light');
  const group = page.locator('[data-tag-group]').first();
  await group.locator('button').first().click();
  const open = async () => {
    await group.locator('[data-add-tag]').first().click();
    await page.waitForSelector('#newtag-input');
  };
  await expectLine('tag: blank save', async () => {
    await open();
    await page.fill('#newtag-input', '  ');
    await refused(page.locator('[data-save-new-tag]'), 'tag');
    await closeSheet();
  });
  await expectLine('tag: same name in another case', async () => {
    await open();
    await page.fill('#newtag-input', 'Foo');
    await page.locator('[data-save-new-tag]').click();
    await page.waitForSelector('[data-sheet]', { state: 'detached' });
    for (const again of ['foo', ' FOO ']) {
      await open();
      await page.fill('#newtag-input', again);
      await refused(page.locator('[data-save-new-tag]'), `tag "${again}"`);
      await closeSheet();
    }
    const labels = await page.locator('[data-managed-tag-label]').allInnerTexts();
    assert.equal(labels.filter((l) => l.trim().toLowerCase() === 'foo').length, 1, 'one Foo is stored');
  });
  await expectLine('tag: a built-in tag\'s shown name', async () => {
    const shown = (await page.locator('[data-managed-tag-label]').first().innerText()).trim();
    assert.ok(shown.length > 0 && shown !== 'Foo', 'a built-in label is shown');
    await open();
    await page.fill('#newtag-input', shown.toUpperCase());
    await refused(page.locator("[data-save-new-tag]"), `built-in "${shown}"`);
    await closeSheet();
  });
  await expectLine('tag: rename onto a sibling, blank rename', async () => {
    await open();
    await page.fill('#newtag-input', 'Bar');
    await page.locator('[data-save-new-tag]').click();
    await page.waitForSelector('[data-sheet]', { state: 'detached' });
    const bar = page.locator('[data-managed-tag-label]', { hasText: /^\s*Bar\s*$/ }).locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " managed-tag ")]').locator('[data-edit-tag]');
    await bar.click();
    await page.fill('#rename-input', 'foo');
    await refused(page.locator('[data-save-tag]'), 'rename onto Foo');
    await page.fill('#rename-input', ' ');
    await refused(page.locator('[data-save-tag]'), 'blank rename');
    await closeSheet();
  });
  await expectLine('tag: opening a tag to change nothing raises no line', async () => {
    const foo = page.locator('[data-managed-tag-label]', { hasText: /^\s*Foo\s*$/ }).locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " managed-tag ")]').locator('[data-edit-tag]');
    await foo.click();
    await page.waitForSelector('#rename-input');
    assert.equal(await problem().count(), 0, 'no line on an unchanged name');
    await closeSheet();
  });
  await expectLine('tag group: blank save', async () => {
    await page.locator('[data-new-tag-group]').click();
    await page.fill('#newgroup-input', ' ');
    await refused(page.locator('[data-save-new-tag-group]'), 'group');
    await closeSheet();
  });

  await settlePage(page, base, '/settings/body-regions', 'light');
  await expectLine('body region: blank save', async () => {
    await page.click('[data-add-region]');
    await page.fill('#new-region-input', ' ');
    await refused(page.locator('[data-sheet] .btn-primary'), 'region');
    await closeSheet();
  });

  await settlePage(page, base, '/settings/dimension', 'light');
  await expectLine('scale: blank name', async () => {
    await page.fill('#cd-name', '  ');
    await page.locator('[data-save]').click();
    await problem().waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).pathname, '/settings/dimension', 'stays on the form');
    assert.equal(await page.locator('#cd-name').getAttribute('aria-describedby'), await problem().getAttribute('id'), 'the input points at its line');
  });
  await expectLine('scale: same name in another case', async () => {
    await page.fill('#cd-name', 'Voice');
    await page.locator('[data-save]').click();
    await page.waitForURL((url) => url.pathname === '/settings');
    await settlePage(page, base, '/settings/dimension', 'light');
    for (const again of ['voice', '  VOICE']) {
      await page.fill('#cd-name', again);
      await problem().waitFor({ state: 'visible' });
      await page.locator('[data-save]').click();
      await settled();
      assert.equal(new URL(page.url()).pathname, '/settings/dimension', `"${again}": stays on the form`);
    }
  });
  console.log(failed ? `FAIL ${failed} refusal(s) say nothing or are not made` : 'PASS blank and repeated names are refused with a line saying why');
  assert.deepEqual(errors, [], 'no page errors');
  assert.equal(failed, 0);
} finally {
  await browser.close();
  await app.close();
}
