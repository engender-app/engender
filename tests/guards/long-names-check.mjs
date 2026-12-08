/* A 10,000-character name with no spaces stays inside its row or card at 1280, 390 and
   320. Each surface that takes free text is filled with one: a tag (manager row and the
   entry picker's chip), a custom scale, a body region, a milestone, an appointment's
   place and note. The measure is the screen's own scroll region and every button on it,
   not the document: the document stays 1280 wide while the region inside it grows to
   80,000px, which is how the break test's overflow check missed it.

   VITE_DEMO=1 npm run build && node tests/guards/long-names-check.mjs [--root <tree>] */
import assert from 'node:assert/strict';
import { launchChromium, previewBuild, settlePage } from '../browser-harness.mjs';

const rootAt = process.argv.indexOf('--root');
const app = await previewBuild(rootAt > -1 ? process.argv[rootAt + 1] : process.cwd());
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const errors = [];

const LONG = 'x'.repeat(10000);
const WIDTHS = [1280, 390, 320];

/** The scroll region's overflow, and every visible button or link whose box leaves the
    viewport. A row action at x=79,525 is the second kind. */
const measure = (page) =>
  page.evaluate(() => {
    const region = document.querySelector('[data-app-scroll-region]');
    const off = [...document.querySelectorAll('[data-app-scroll-region] button, [data-app-scroll-region] a')]
      .filter((el) => el.getClientRects().length)
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && (rect.right > innerWidth + 1 || rect.left < -1))
      .map(({ el, rect }) => `${el.tagName.toLowerCase()}[${(el.getAttribute('aria-label') ?? el.textContent.trim()).slice(0, 20)}] x=${Math.round(rect.left)}`);
    return { scrollWidth: region?.scrollWidth ?? -1, clientWidth: region?.clientWidth ?? -1, off: off.slice(0, 3), offCount: off.length };
  });

async function check(page, name, allowed = 0) {
  await page.waitForTimeout(700);
  const got = await measure(page);
  const bad = got.scrollWidth > Math.max(got.clientWidth, allowed) + 1 || got.offCount > 0;
  console.log(`${bad ? 'FAIL' : 'ok  '} ${page.viewportSize().width} ${name}: region ${got.scrollWidth}/${got.clientWidth}, ${got.offCount} off screen ${got.off.join(' ')}`);
  return !bad;
}

/** A fresh load, not a link: the entry editor holds a draft and asks before it lets go. */
const go = (page, path) => settlePage(page, base, path, 'light');

async function surfaces(page) {
  const results = [];
  const saved = async () => page.waitForSelector('[data-sheet]', { state: 'detached' });

  // Tag: the manager row, then the entry picker chip.
  await go(page, '/settings/tags');
  const group = page.locator('[data-tag-group]').first();
  await group.locator('button').first().click();
  await group.locator('[data-add-tag]').first().click();
  await page.fill('#newtag-input', LONG);
  await page.click('[data-save-new-tag]');
  await saved();
  results.push(await check(page, 'tag manager row'));
  await go(page, '/entry/new/today');
  await page.click('[data-mood="4"]');
  await page.getByRole('button', { name: /^Tags/ }).click();
  results.push(await check(page, 'tag picker chip'));

  // Custom scale: its row, with the name and both ends long.
  await go(page, '/settings/dimension');
  // The slider's readout rests a screen-width to the right of the form until it is held,
  // for any name, so a long one may not add to what a short one already measures.
  await page.waitForTimeout(700);
  const resting = (await measure(page)).scrollWidth;
  await page.fill('#cd-name', LONG);
  await page.fill('#cd-low', LONG);
  await page.fill('#cd-high', LONG);
  results.push(await check(page, 'scale preview', resting));
  await page.click('[data-save]');
  await page.waitForURL((url) => url.pathname === '/settings');
  await go(page, '/settings/dimension');
  results.push(await check(page, 'scale row', resting));

  // Body region.
  await go(page, '/settings/body-regions');
  await page.click('[data-add-region]');
  await page.fill('#new-region-input', LONG);
  await page.locator('[data-sheet] .btn-primary').click();
  await saved();
  results.push(await check(page, 'body region row'));

  // Milestone: name and description on the rail.
  await go(page, '/transition/milestones');
  await page.click('[data-add]');
  await page.click('[data-own]');
  await page.fill('#ms-name', LONG);
  await page.fill('#ms-description', LONG);
  await page.click('[data-save-milestone]');
  await saved();
  results.push(await check(page, 'milestone rail'));

  // Appointment: place and note, on the list and on its own screen.
  await go(page, '/health/appointments');
  // Two, so the list holds the lead block and a row under it.
  for (let i = 0; i < 2; i++) {
    await page.click('[data-add]');
    await page.fill('#appointment-kind', 'Visit');
    await page.fill('#appointment-place', LONG);
    await page.fill('#appointment-note', LONG);
    await page.click('[data-save-appointment]');
    await saved();
  }
  results.push(await check(page, 'appointment list'));
  await page.locator('[data-appointment]').first().click();
  await page.waitForSelector('[data-appointment-screen]');
  results.push(await check(page, 'appointment screen'));
  return results;
}

try {
  let failed = 0;
  for (const width of WIDTHS) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => errors.push(error.message));
        failed += (await surfaces(page)).filter((ok) => !ok).length;
    await context.close();
  }
  assert.deepEqual(errors, [], 'no page errors');
  assert.equal(failed, 0, `${failed} surface(s) overflow with a 10,000-character name`);
  console.log('PASS 10,000-character names stay inside their rows and cards at 1280, 390 and 320');
} finally {
  await browser.close();
  await app.close();
}
