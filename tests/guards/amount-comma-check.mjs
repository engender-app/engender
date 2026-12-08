import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

/* A browser in English with the app in Polish: a number input would read "1,5" as 15 here. */
const server = await createServer({ cacheDir: '.svelte-kit/amount-comma-vite', server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const browser = await launchChromium();
const context = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const page = await context.newPage();
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const base = server.resolvedUrls.local[0];
const ready = () => page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
const stored = (kind, analyte) => page.evaluate(async ([kind, analyte]) => {
  const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
  return kind === 'episodes' ? bootState.journal.regimen.getEpisodes() : bootState.journal.labs.getResults(analyte);
}, [kind, analyte]);
try {
  await page.goto(`${base}care/labs`, { waitUntil: 'networkidle' });
  await ready();
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  await page.evaluate(async () => {
    const { prefs } = await import('/src/lib/data/prefs/store.svelte.ts');
    const { setLocale } = await import('/src/lib/paraglide/runtime.js');
    prefs.language = 'pl';
    setLocale('pl', { reload: false });
  });
  await page.reload({ waitUntil: 'networkidle' });
  await ready();
  assert.equal(await page.evaluate(() => [document.documentElement.lang, navigator.language].join()), 'pl,en-US');

  await page.locator('[data-add]').click();
  await page.locator('#lab-analyte').waitFor();
  const analyte = await page.locator('#lab-analyte').inputValue();
  const value = page.locator('#lab-value');
  await value.pressSequentially('1,', { delay: 20 });
  assert.equal(await value.inputValue(), '1,', 'a trailing comma stays while typing');
  assert.equal(await page.locator('[data-save-lab]').isDisabled(), false, '"1," is the number 1 so far');
  await value.pressSequentially('5', { delay: 20 });
  assert.equal(await value.inputValue(), '1,5');
  await page.locator('[data-save-lab]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  assert.ok((await stored('labs', analyte)).some((r) => r.value === 1.5), 'lab "1,5" saved as 1.5');

  await page.goto(`${base}care/regimen`, { waitUntil: 'networkidle' });
  await ready();
  await page.locator('[data-add]').click();
  await page.locator('[data-own]').click();
  await page.locator('#regimen-drug').fill('Comma proof');
  await page.locator('#regimen-dose').pressSequentially('1,5', { delay: 20 });
  await page.locator('#regimen-dose-unit').fill('mg');
  await page.locator('#regimen-route').fill('oral');
  await page.locator('[data-save-regimen]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  assert.equal((await stored('episodes')).find((e) => e.drug === 'Comma proof')?.dose, 1.5, 'regimen "1,5" saved as 1.5');
  assert.deepEqual(errors, []);
  console.log('PASS 1,5 saves 1.5 in the lab value and the regimen dose with the browser in English and the app in Polish');
} finally {
  await browser.close();
  await server.close();
}
