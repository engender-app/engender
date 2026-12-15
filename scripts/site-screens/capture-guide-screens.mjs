/* Capture the Journal's synthetic fixture in its 390×844 phone frame.
   See site-screens/README.md for how it runs. */
import { execFile } from 'node:child_process';
import { mkdir, unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { resolveChromiumPath } from '../../tests/chromium-path.mjs';
import { demoTime, startDemoTimer, waitForDemoPanels } from './demo-live-panels.mjs';

const run = promisify(execFile);
const origin = process.argv[2] ?? 'http://localhost:5199';
const out = new URL('../../site-screens/static/guide/', import.meta.url).pathname;
const splash = new URL('../../site-screens/static/splash/', import.meta.url).pathname;

const screens = [
  ['home', '/'],
  ['calendar-month', '/calendar'],
  ['calendar-day', '/day/today'],
  ['stats', '/stats'],
  ['health', '/care'],
  ['health-changes', '/care/changes'],
  ['steps', '/transition/roadmap'],
  ['support-evidence', '/doubt/evidence'],
  ['support', '/support/resources'],
  ['media', '/media/photos'],
  ['settings', '/settings'],
  ['privacy-controls', '/settings'],
  ['privacy-export', '/settings/export']
];

/* The hero's scales, in the order the entry draws them, and where each is
   set. Spread out on purpose: two scales on the same value read as a
   default nobody touched. Three, so the screen is empty from the last one
   down to the save button, which is where the landing page cuts it. */
const HERO_SCALES = { euphoria_dysphoria: 75, binary_nonbinary: 85, agender_gendered: 30 };

await mkdir(out, { recursive: true });
await mkdir(splash, { recursive: true });
const browser = await chromium.launch({
  executablePath: resolveChromiumPath(),
  headless: true,
  args: ['--disable-crash-reporter', '--hide-scrollbars']
});

// Settles by condition, as the app's store capture does: finite animations
// done, every box still for 600ms, then two shots 500ms apart that match.
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const boxes = (page) => page.evaluate(() => [...document.querySelectorAll('body *')]
  .map((node) => { const r = node.getBoundingClientRect(); return `${r.x},${r.y},${r.width},${r.height}`; }).join('|'));

async function save(page, locale, name, dir = out) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('[data-toast]').waitFor({ state: 'hidden', timeout: 10_000 });
  await page.evaluate(() => { document.querySelector('.demo-bar').style.display = 'none'; });
  // The last click leaves the pointer resting on that control, and a mouse
  // there keeps its hover tint in the shot. Park it off the page.
  await page.mouse.move(-1, -1);
  const frame = page.locator('[data-app-viewport]');
  const box = await frame.boundingBox();
  if (!box || Math.round(box.width) !== 390 || Math.round(box.height) !== 844) {
    throw new Error(`${locale}/${name}: phone frame is ${box?.width}x${box?.height}, expected 390x844`);
  }
  const png = `${dir}${locale}-${name}.png`;
  const webp = `${dir}${locale}-${name}.webp`;
  for (let attempt = 0; ; attempt++) {
    if (attempt === 20) throw new Error(`${locale}/${name}: never settled`);
    await page.waitForFunction(() => document.getAnimations()
      .every((animation) => animation.effect?.getTiming().iterations === Infinity || animation.playState !== 'running'));
    let last = await boxes(page);
    let stillSince = Date.now();
    while (Date.now() - stillSince < 600) {
      await pause(100);
      const now = await boxes(page);
      if (now !== last) { last = now; stillSince = Date.now(); }
    }
    const first = await frame.screenshot({ animations: 'disabled' });
    await pause(500);
    const second = await frame.screenshot({ path: png, animations: 'disabled' });
    if (first.equals(second)) break;
  }
  await run('cwebp', ['-quiet', '-q', '82', '-m', '6', png, '-o', webp]);
  if (dir === splash) {
    const masked = `${splash}${locale}-${name}-masked.png`;
    await run('magick', [
      png, '(', '+clone', '-alpha', 'extract', '-fill', 'black', '-colorize', '100%',
      '-fill', 'white', '-draw', 'roundrectangle 0,0 389,843 44,44', ')',
      '-alpha', 'off', '-compose', 'CopyOpacity', '-composite', masked
    ]);
    await run('cwebp', ['-quiet', '-q', '88', '-m', '6', masked, '-o', webp]);
    await unlink(masked);
  }
  await unlink(png);
  console.log(webp);
}

async function open(page, route, locale) {
  const response = await page.goto(`${origin}${route}`, { waitUntil: 'networkidle' });
  if (response?.status() !== 200) throw new Error(`${route}: HTTP ${response?.status()}`);
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 30_000 });
  const renderedLocale = await page.locator('html').getAttribute('lang');
  if (renderedLocale !== locale) throw new Error(`${route}: rendered ${renderedLocale}, expected ${locale}`);
  await page.getByRole('button', { name: 'Phone', exact: true }).click();
  await page.waitForFunction(() => {
    const r = document.querySelector('[data-app-viewport]')?.getBoundingClientRect();
    return r && Math.round(r.width) === 390 && Math.round(r.height) === 844;
  }, null, { timeout: 10_000 });
  await page.waitForFunction(() => !document.querySelector('.skeleton-stack'), null, { timeout: 30_000 });
}

try {
  for (const locale of ['en', 'pl']) {
    const context = await browser.newContext({
      viewport: { width: 430, height: 1200 },
      locale: locale === 'en' ? 'en-US' : 'pl-PL',
      timezoneId: 'Europe/Warsaw',
      colorScheme: 'light',
      deviceScaleFactor: 1,
      reducedMotion: 'reduce'
    });
    await context.addInitScript((language) => {
      localStorage.setItem('PARAGLIDE_LOCALE', language);
      /* Headless Chromium denies persistent storage in a fresh profile, and
         the app would cover the shot with its storage notice. */
      navigator.storage.persist = async () => true;
      navigator.storage.persisted = async () => true;
    }, locale);
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error(`${locale}: ${error.message}`));

    await page.clock.setFixedTime(demoTime);
    await open(page, '/', locale);
    await page.locator('#demo-jump').selectOption('first-run');
    await page.waitForURL('**/onboarding');
    await page.locator('[data-next]').waitFor();
    await page.locator('.demo-bar[data-demo-busy]').waitFor({ state: 'detached' });
    await save(page, locale, 'getting-started-welcome');
    await page.locator('[data-next]').click();
    await save(page, locale, 'getting-started-name');

    await page.evaluate(() => { document.querySelector('.demo-bar').style.display = ''; });
    await page.locator('[data-fill-every-feature]').click();
    await page.waitForSelector('.demo-bar[data-demo-busy]', { timeout: 30_000 });
    await page.waitForSelector('.demo-bar:not([data-demo-busy])', { timeout: 180_000 });
    await page.waitForURL('**/more', { timeout: 30_000 });
    await open(page, '/settings/export', locale);
    await page.locator('#exp-pass').fill('synthetic-screenshot-archive');
    await page.locator('[data-export]').click();
    const download = page.waitForEvent('download', { timeout: 120_000 });
    await page.locator('[data-confirm-export]').click();
    await (await download).delete();

    console.log(`${locale}: synthetic fixture ready`);

    for (const [name, route] of screens) {
      await open(page, route, locale);
      if (name === 'home') {
        await startDemoTimer(page);
        await open(page, route, locale);
        await waitForDemoPanels(page);
      }
      if (name === 'privacy-controls') {
        await page.getByText(
          locale === 'en' ? 'Disguise app' : 'Kamuflaż aplikacji',
          { exact: true }
        ).first().click();
        await page.getByRole('dialog').waitFor({ state: 'visible' });
      }
      await save(page, locale, name);
      if (name === 'home') {
        await page.locator('[data-wear-stop]').click();
        await page.locator('[data-wear-running-tile]').waitFor({ state: 'detached' });
      }
    }

    // The hero is today's entry with a spread of gender scales, in both of
    // the site's themes. Last, because ticking scales changes what every
    // screen above draws.
    await open(page, '/settings', locale);
    await page.locator('[data-list-row="scales"]').click();
    await page.locator('[data-list-row^="scale-"]').first().waitFor();
    for (const row of await page.locator('[data-list-row^="scale-"]').all()) {
      const key = (await row.getAttribute('data-list-row')).slice('scale-'.length);
      const wanted = String(key in HERO_SCALES);
      if (await row.getAttribute('aria-checked') !== wanted) await row.click();
      await page.locator(`[data-list-row="scale-${key}"][aria-checked="${wanted}"]`).waitFor();
    }
    await open(page, '/entry/new/today?seedMood=4', locale);
    await page.locator('[data-entry-step="today"] .dim-slider').first().waitFor();
    const sliders = page.locator('.dim-slider [role="slider"]');
    const names = await page.locator('[data-dim-name]').allTextContents();
    if (names.length !== Object.keys(HERO_SCALES).length) throw new Error(`${locale}/entry: draws ${names}`);
    for (const [index, value] of Object.values(HERO_SCALES).entries()) {
      const slider = sliders.nth(index);
      await slider.press('Home');
      for (let at = 0; at < value; at += 5) await slider.press('ArrowRight');
    }
    const shown = await page.locator('[data-dim-value]').allTextContents();
    if (shown.join() !== Object.values(HERO_SCALES).join()) throw new Error(`${locale}/entry: sliders read ${shown}`);
    // A focused slider draws its held readout and halo.
    await page.evaluate(() => document.activeElement?.blur());
    for (const [theme, file] of [['light', 'entry'], ['dark', 'entry-dark']]) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await save(page, locale, file, splash);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
