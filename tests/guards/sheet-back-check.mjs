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

  await check('no page errors', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
} finally {
  await browser.close();
  await app.close?.();
}
finish('Back closes sheets one at a time and asks before dropping typed text');
