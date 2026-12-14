/* The hosted demo build is fit to send a stranger to.

   VITE_DEMO=1 ENGENDER_PUBLIC_DEMO=1 npm run build
   node tests/guards/public-demo-check.mjs

   `npm run build:demo-hosting` is that build plus Brotli sidecars. Checks the
   document (no-index, no manifest), the bundle (no development controls), and
   in Chromium at 390px: the invented-journal line on an ordinary, a barless and
   a sheet-covered screen in both languages, the public bar's controls and
   nothing else, the journal under its own database name, no install offer,
   export and import stopping at their final action, and no page-opening
   count. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createReporter, launchChromium, untilSplashLets } from '../browser-harness.mjs';
import { serveBuild } from '../serve-build.mjs';
import { poolDirectory } from '../../src/lib/data/sqlite/pool-directory.ts';

const reporter = createReporter();
const { ok, fail } = reporter;
const LINE = { en: 'This journal is made up', pl: 'Ten dziennik jest zmyślony' };
// Two languages, two themes, Phone and Web, and Start over.
const PUBLIC_BUTTONS = 7;
const DEV_CONTROLS = ['Fill every feature', 'Five weeks away', 'Fail wear', 'Simulate cutout', 'Jump to screen', 'Hide this bar',
  'Clock offset (days)', 'engender-dev-clock-days', 'Locked (PIN 1234)', 'Journal state', '/any/route', 'Kit galleries', 'data-dev-kit', 'Colour alone made a mistap on the active one'];

const html = readFileSync('build/index.html', 'utf8');
if (/<meta name="robots" content="noindex"/.test(html)) ok('the document asks search engines not to index it');
else fail('the document asks search engines not to index it', 'no robots noindex meta');
if (!/<link rel="manifest"/.test(html)) ok('the document links no web app manifest, so no browser offers to install it');
else fail('the document links no web app manifest', 'a manifest link is still there');

const bundle = readdirSync('build/_app/immutable', { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.js'))
  .map((file) => readFileSync(join('build/_app/immutable', file), 'utf8'))
  .join('\n');
const shipped = DEV_CONTROLS.filter((label) => bundle.includes(label));
if (!bundle.includes('Demo controls') && shipped.length === 0) ok('the bundle carries none of the development controls');
else fail('the bundle carries none of the development controls', shipped.join(', ') || 'Demo controls');

const server = await serveBuild(process.cwd());
const base = `http://localhost:${server.httpServer.address().port}`;
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const counts = [];
page.on('request', (request) => { if (request.url().includes('/_stats')) counts.push(request.url()); });
page.on('pageerror', (error) => fail('no page error', error));

async function open(path) {
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  await untilSplashLets(page);
}

/* Every More-hub row that can report a reading has one: the hosted demo opens
   on the full fixture, not the persona alone, whose empty areas read "not yet". */
async function everyAreaFilled(where) {
  await open('/more');
  const filled = await page.waitForFunction(() => {
    const lines = [...document.querySelectorAll('[data-hub-line]')].map((row) => row.getAttribute('data-hub-line'));
    return lines.length > 0 && !lines.includes('not-yet');
  }, null, { timeout: 15000 }).then(() => true, () => false);
  const empty = await page.evaluate(() => [...document.querySelectorAll('[data-hub-line="not-yet"]')].map((row) => row.textContent?.trim()));
  if (filled) ok(`${where}: every More-hub area has data`);
  else fail(`${where}: every More-hub area has data`, JSON.stringify(empty));
}

async function lineReads(locale, where) {
  const line = page.locator('[data-demo-invented]');
  const text = (await line.count()) ? await line.textContent() : '';
  if (text?.startsWith(LINE[locale]) && await line.isVisible()) ok(`${where} (${locale}) shows the invented-journal line`);
  else fail(`${where} (${locale}) shows the invented-journal line`, JSON.stringify(text));
}

try {
  await reporter.block('English', 10, async () => {
    await open('/?install');
    await lineReads('en', 'Home');
    const hello = await page.locator('[data-home-hello]').textContent();
    if (hello?.includes('Nina')) ok('the journal is Nina\'s');
    else fail('the journal is Nina\'s', hello);
    await everyAreaFilled('A first visit');
    await open('/?install');

    const controls = await page.evaluate(() => ({
      language: document.querySelectorAll('[data-demo-language]').length,
      reset: document.querySelectorAll('[data-reset-demo]').length,
      buttons: [...document.querySelectorAll('.demo-bar button')].length,
      hide: document.querySelectorAll('[data-hide-demo-bar], [data-fill-every-feature], [data-fill-coming-back], #demo-jump').length
    }));
    if (controls.language === 2 && controls.reset === 1 && controls.buttons === PUBLIC_BUTTONS && controls.hide === 0) ok('the bar holds language, theme, Phone or Web and Start over, and no way to hide it');
    else fail('the bar holds the public controls only', JSON.stringify(controls));

    // InstallSheet waits up to two seconds for the browser's prompt before it opens.
    await page.waitForTimeout(3000);
    if (await page.locator('[data-install-prompt], [data-install-close], [data-install-addon]').count() === 0) ok('?install opens no install offer');
    else fail('?install opens no install offer', 'the install sheet opened');

    const pools = await page.evaluate(async () => {
      const names = [];
      for await (const name of (await navigator.storage.getDirectory()).keys()) names.push(name);
      return names;
    });
    if (pools.includes(poolDirectory('engender-demo.sqlite3')) && !pools.includes(poolDirectory('engender.sqlite3'))) ok('the journal lives under the demo\'s own database name');
    else fail('the journal lives under the demo\'s own database name', pools.join(', '));

    await open('/entry/new/today');
    await lineReads('en', 'The new-entry editor, with no tab bar');

    await open('/settings/export');
    await page.locator('[data-export]').click();
    await page.waitForSelector('[data-demo-no-export]:visible');
    await lineReads('en', 'The export warning sheet');
    const exportSheet = await page.locator('[data-confirm-export]').count();
    await page.keyboard.press('Escape');
    await page.locator('[data-plain="csv"]').click();
    await page.waitForTimeout(600);
    const plain = await page.locator('[data-confirm-plain]').count();
    await page.keyboard.press('Escape');
    const importRun = await page.locator('[data-import]').count();
    const lines = await page.locator('[data-demo-no-export]').allTextContents();
    if (exportSheet + plain + importRun === 0 && lines.every((text) => text.includes('demo'))) ok('export, plain export and import show their screens and stop with the demo line');
    else fail('export and import stop at their final action', JSON.stringify({ exportSheet, plain, importRun, lines }));

    await page.locator('.demo-bar button', { hasText: 'Dark' }).click();
    if (await page.getAttribute('html', 'data-theme') === 'dark') ok('the bar switches the theme');
    else fail('the bar switches the theme', await page.getAttribute('html', 'data-theme'));
  });

  await reporter.block('Polish', 4, async () => {
    const reloaded = page.waitForEvent('load', { timeout: 60000 });
    await page.locator('[data-demo-language="pl"]').click();
    await reloaded;
    await open('/care/labs');
    await lineReads('pl', 'Lab results');
    // The persona's Polish name for its current era (English: Full time), once the list has resolved.
    const polish = await page.waitForFunction(() => document.body.innerText.includes('Na co dzień'), null, { timeout: 15000 })
      .then(() => true, () => false);
    const theme = await page.getAttribute('html', 'data-theme');
    if (polish && theme === 'dark') ok('the language switch rebuilds the journal in Polish and keeps the theme');
    else fail('the language switch rebuilds the journal in Polish and keeps the theme', JSON.stringify({ polish, theme }));

    await page.locator('[data-reset-demo]').click();
    // Start over writes the whole fixture again before it lands on Home: about 30 s on a CI runner.
    await page.waitForURL(`${base}/`, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('[data-home-hello]')?.textContent?.includes('Nina') && !document.querySelector('[data-demo-busy]'), null, { timeout: 60000 });
    ok('Start over returns to Home on Nina\'s journal');
    await everyAreaFilled('Start over');
  });

  if (counts.length === 0) ok('no page-opening count was sent');
  else fail('no page-opening count was sent', counts.join(', '));
} finally {
  await browser.close();
  await server.close();
}

reporter.finish('The hosted demo build is fit to publish.');
