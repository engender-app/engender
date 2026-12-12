/* Settings search: part of a setting's name, typed in English and in Polish, lists the setting
   and opens its page or sheet. Fails on a build with no search field on Settings. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBrowser, newCapabilityContext, untilSplashLets } from './browser-harness.mjs';

const server = await createServer({
  server: { port: 0, watch: null, fs: { allow: [process.cwd(), realpathSync('node_modules')] } },
  plugins: [{ name: 'settings-search-no-watch', configResolved(config) { config.server.watch = null; } }]
});
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await launchBrowser();
const errors = [];

async function open(locale) {
  const context = await newCapabilityContext(browser, { locale, hasTouch: false });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const ready = async () => {
    await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
    await untilSplashLets(page);
  };
  await page.goto(new URL('/settings', base).href, { waitUntil: 'networkidle' });
  await ready();
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.goto(new URL('/settings', base).href, { waitUntil: 'networkidle' });
    await ready();
  }
  await page.locator('[data-settings-list]').waitFor();
  return { context, page };
}

const box = (page) => page.locator('[data-settings-search]');
const found = (page, key) => page.locator(`[data-settings-find="${key}"]`);

async function type(page, text) {
  await box(page).waitFor({ timeout: 5000 });
  await box(page).fill(text);
}

try {
  // English: a page, then a sheet.
  {
    const { context, page } = await open('en-GB');
    await type(page, 'lock');
    await found(page, 'security').waitFor();
    await Promise.all([page.waitForURL('**/settings/security'), found(page, 'security').click()]);

    await page.goto(new URL('/settings', base).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    await untilSplashLets(page);
    await type(page, 'tag gro');
    await found(page, 'tag-groups').waitFor();
    assert.equal(await found(page, 'security').count(), 0, 'a word that is not in a setting does not list it');
    await found(page, 'tag-groups').click();
    await page.locator('[data-sheet]').waitFor();
    assert.match(await page.locator('[data-sheet] h3').first().innerText(), /Tag groups/);
    // The disguise sheet belongs to a row that is off screen while searching.
    await page.goto(new URL('/settings', base).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    await untilSplashLets(page);
    await type(page, 'disguise');
    await found(page, 'disguise').waitFor();
    await found(page, 'disguise').click();
    await page.locator('[data-sheet]').waitFor();
    assert.match(await page.locator('[data-sheet] h3').first().innerText(), /Disguise app/);
    await context.close();
  }

  // Polish: the same, by Polish words, and a result for a keyword rather than the title.
  {
    const { context, page } = await open('pl-PL');
    assert.equal(await page.getAttribute('html', 'lang'), 'pl');
    await type(page, 'blokad');
    await found(page, 'security').waitFor();
    await Promise.all([page.waitForURL('**/settings/security'), found(page, 'security').click()]);

    await page.goto(new URL('/settings', base).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    await untilSplashLets(page);
    await type(page, 'kopia');
    await found(page, 'export').waitFor();
    await type(page, 'grupy tag');
    await found(page, 'tag-groups').waitFor();
    await found(page, 'tag-groups').click();
    await page.locator('[data-sheet]').waitFor();
    assert.match(await page.locator('[data-sheet] h3').first().innerText(), /Grupy tagów/);
    await context.close();
  }

  // Nothing found says what to try.
  {
    const { context, page } = await open('en-GB');
    await type(page, 'zzzzqq');
    const none = page.locator('[data-notice="settings-search-none"]');
    await none.waitFor();
    assert.ok((await none.innerText()).length > 0);
    assert.equal(await page.locator('[data-settings-find]').count(), 0);
    await context.close();
  }

  assert.deepEqual(errors, []);
  console.log('PASS Settings search lists a setting by part of its name or a keyword, in English and Polish, and opens its page or sheet');
} finally {
  await browser.close();
  await server.close();
}
