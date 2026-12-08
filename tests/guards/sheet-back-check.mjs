/* Real-browser proof that browser Back closes the top sheet, the way Android's Back does:
   a clean sheet closes, a sheet with typed text asks Discard / Keep editing first, the page
   stays where it was, Forward does not bring a stale sheet back, and nothing is left inert
   or scroll-locked. Drives the roadmap's New category sheet, a plain Sheet with no guard of
   its own. */
import { preview } from 'vite';
import { createReporter, launchChromium } from '../browser-harness.mjs';

const { ok, fail, finish } = createReporter();
const app = await preview({ preview: { port: 0 } });
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const errors = [];

const shell = (page) => page.evaluate(() => {
  const root = document.querySelector('[data-app-root]');
  const scroll = document.querySelector('[data-app-scroll-region]');
  return {
    dialogs: [...document.querySelectorAll('[role=dialog]')].filter((el) => el.getBoundingClientRect().width > 0).length,
    inert: root ? root.querySelectorAll('[inert]').length : 0,
    locked: scroll ? scroll.style.overflow === 'hidden' : false,
    active: document.activeElement?.closest?.('[data-add-category]') ? 'opener' : (document.activeElement?.tagName ?? 'none')
  };
});

async function settled(page) {
  await page.waitForFunction(() => document.querySelectorAll('[role=dialog]').length === 0);
  await page.waitForTimeout(0);
  await page.waitForFunction(() => !document.querySelector('[data-app-root] [inert]'));
}

async function check(name, test) {
  try {
    await test();
    ok(name);
  } catch (error) {
    fail(name, error);
  }
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }
  await page.goto(`${base}/transition/roadmap`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-add-category]');
  const url = page.url();
  const open = async () => {
    await page.locator('[data-add-category]').click();
    await page.waitForSelector('#newcategory-input');
    await page.waitForFunction(() => document.activeElement?.closest('[data-sheet]'));
  };

  await check('Back closes a clean sheet and the page stays', async () => {
    await open();
    await page.goBack();
    await settled(page);
    const s = await shell(page);
    if (page.url() !== url) throw new Error(`left the page: ${page.url()}`);
    if (s.inert || s.locked) throw new Error(`leak ${JSON.stringify(s)}`);
    if (s.active !== 'opener') throw new Error(`focus on ${s.active}, not the opener`);
  });

  await check('Back with typed text asks; Keep keeps the text', async () => {
    await open();
    await page.locator('#newcategory-input').fill('Typed');
    await page.goBack();
    await page.waitForSelector('[data-keep-editing]', { timeout: 3000 });
    if (page.url() !== url) throw new Error(`left the page: ${page.url()}`);
    await page.locator('[data-keep-editing]').click();
    await page.waitForSelector('[data-keep-editing]', { state: 'detached' });
    const value = await page.locator('#newcategory-input').inputValue();
    if (value !== 'Typed') throw new Error(`text is "${value}"`);
  });

  await check('Back again asks again; Discard closes only the sheet; Forward reopens nothing', async () => {
    await page.goBack();
    await page.waitForSelector('[data-discard-record]', { timeout: 3000 });
    await page.locator('[data-discard-record]').click();
    await settled(page);
    if (page.url() !== url) throw new Error(`left the page: ${page.url()}`);
    const s = await shell(page);
    if (s.inert || s.locked) throw new Error(`leak ${JSON.stringify(s)}`);
    if (s.active !== 'opener') throw new Error(`focus on ${s.active}, not the opener`);
    await page.goForward();
    await page.waitForTimeout(600);
    if ((await shell(page)).dialogs) throw new Error('Forward reopened a sheet');
    if (page.url() !== url) throw new Error(`Forward moved the page: ${page.url()}`);
  });

  await check('Escape and the scrim leave no lock behind', async () => {
    await open();
    await page.keyboard.press('Escape');
    await settled(page);
    await open();
    await page.mouse.click(8, 400);
    await settled(page);
    const s = await shell(page);
    if (s.inert || s.locked) throw new Error(`leak ${JSON.stringify(s)}`);
    await page.goBack();
    await page.waitForTimeout(600);
    if (page.url() === url) throw new Error('a stale sheet entry was left in history');
  });

  /* The dose editor over a filled journal: a picker inside a sheet, and a delete
     question over the sheet. */
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-fill-every-feature]');
  await page.click('[data-fill-every-feature]');
  await page.waitForFunction(() => !document.querySelector('[data-demo-busy]'), null, { timeout: 90000 });
  const openDose = async () => {
    await page.goto(`${base}/care/doses`, { waitUntil: 'networkidle' });
    await page.waitForSelector('main button:has-text("Sertraline")');
    const row = page.locator('main button').filter({ hasText: 'Sertraline' }).first();
    await row.click();
    await page.waitForSelector('[role=dialog][aria-label="Edit dose"]');
    await page.waitForFunction(() => document.activeElement?.closest('[data-sheet]'));
    return row;
  };
  const dialogs = () => page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')));

  await check('a scrim tap with the date picker open closes both and raises no error', async () => {
    await openDose();
    await page.locator('[role=dialog] button').filter({ hasText: /Dec|Nov/ }).first().click();
    await page.locator('[role=dialog] input[readonly]').first().click();
    await page.waitForSelector('[data-date-picker]');
    const before = errors.length;
    await page.mouse.click(30, 400);
    await settled(page);
    if (errors.length !== before) throw new Error(errors.slice(before).join(' | '));
  });

  const changeDose = async (value) => {
    await page.locator('[role=dialog][aria-label="Edit dose"] button').filter({ hasText: /Sertraline/ }).first().click();
    await page.locator('#dose-amount').fill(value);
  };

  await check('Back on a delete question closes only the question; the dose sheet and its change stay', async () => {
    await openDose();
    await changeDose('77');
    await page.getByRole('button', { name: 'Delete this dose' }).click();
    await page.waitForSelector('[role=dialog][aria-label="Delete dose"]');
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('[role=dialog][aria-label="Delete dose"]'));
    const open = await dialogs();
    if (open.length !== 1 || open[0] !== 'Edit dose') throw new Error(`dialogs after Back: ${JSON.stringify(open)}`);
    const kept = await page.locator('[role=dialog][aria-label="Edit dose"] input').evaluateAll((els) => els.some((el) => el.value === '77'));
    if (!kept) throw new Error('the unsaved value was lost');
    if (new URL(page.url()).pathname !== '/care/doses') throw new Error(`left the page: ${page.url()}`);
  });

  await check('The cancel button on the delete question returns to the dose sheet, and focus returns to the opener', async () => {
    await page.getByRole('button', { name: 'Delete this dose' }).click();
    await page.waitForSelector('[role=dialog][aria-label="Delete dose"]');
    await page.locator('[role=dialog][aria-label="Delete dose"] button.btn-ghost').click();
    await page.waitForFunction(() => !document.querySelector('[role=dialog][aria-label="Delete dose"]'));
    const focus = await page.evaluate(() => document.activeElement?.textContent?.trim());
    if (focus !== 'Delete this dose') throw new Error(`focus on "${focus}"`);
  });

  await check('closing the Discard question puts focus back in the sheet it asked about', async () => {
    await openDose();
    await changeDose('78');
    await page.getByRole('button', { name: /^Cancel$/ }).click();
    await page.waitForSelector('[data-keep-editing]');
    await page.locator('[data-keep-editing]').click();
    await page.waitForSelector('[data-keep-editing]', { state: 'detached' });
    const inSheet = await page.evaluate(() => !!document.activeElement?.closest('[data-sheet]'));
    if (!inSheet) throw new Error('focus left the sheet');
  });

  await check('Escape and the scrim over typed text ask too; Keep keeps it', async () => {
    await page.goto(`${base}/transition/roadmap`, { waitUntil: 'networkidle' });
    for (const how of ['escape', 'scrim']) {
      await page.locator('[data-add-category]').click();
      await page.waitForSelector('#newcategory-input');
      await page.waitForFunction(() => document.activeElement?.closest('[data-sheet]'));
      await page.locator('#newcategory-input').fill('Typed');
      if (how === 'escape') await page.keyboard.press('Escape');
      else await page.mouse.click(8, 400);
      await page.waitForSelector('[data-keep-editing]', { timeout: 3000 });
      await page.locator('[data-keep-editing]').click();
      await page.waitForSelector('[data-keep-editing]', { state: 'detached' });
      if ((await page.locator('#newcategory-input').inputValue()) !== 'Typed') throw new Error(`${how}: text lost`);
      if (how === 'escape') await page.keyboard.press('Escape');
      else await page.mouse.click(8, 400);
      await page.locator('[data-discard-record]').click();
      await settled(page);
    }
  });

  await check('no page errors', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
} finally {
  await browser.close();
  await app.close?.();
}
finish('Back closes sheets one at a time and asks before dropping typed text');
