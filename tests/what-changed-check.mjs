/* The What changed sheet end to end, on a demo build that bundles two invented releases'
   notes (9.9.8 and 9.9.9) and calls itself 9.9.9. The script writes the notes, builds,
   and removes them again, so run it on its own: node tests/what-changed-check.mjs.

   Checks, in English and Polish, at 390px and at 195px (200% zoom on a 390px phone):
   - after an update both releases show, newest first, in the app's language;
   - the sheet fits: no sideways scroll, nothing clipped, a close target of 48px;
   - with a return also due, the sheet comes first and the coming-back screen follows
     once it is closed;
   - reloading after closing it shows nothing;
   - with the notes chunk failing to load, the coming-back screen still opens.
   Prints a row per case and exits nonzero on a failure. */
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { launchChromium } from './browser-harness.mjs';

const NOTES = fileURLToPath(new URL('../src/lib/whatChanged/notes/', import.meta.url));
const FIXTURES = {
  '9.9.8': { en: ['Older release, first note.'], pl: ['Starsze wydanie, pierwsza notka.'] },
  '9.9.9': {
    en: ['Newest release, first note.', 'Newest release, second note.'],
    pl: ['Najnowsze wydanie, pierwsza notka.', 'Najnowsze wydanie, druga notka.']
  }
};

try {
  for (const [version, notes] of Object.entries(FIXTURES)) writeFileSync(`${NOTES}${version}.json`, JSON.stringify(notes));
  execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], {
    stdio: 'inherit',
    env: { ...process.env, VITE_DEMO: '1', ENGENDER_VERSION: '9.9.9' }
  });
} finally {
  for (const version of Object.keys(FIXTURES)) rmSync(`${NOTES}${version}.json`, { force: true });
}

const app = await preview({ preview: { port: 0 } });
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();

const CASES = [
  { w: 390, h: 844, locale: 'en' },
  { w: 195, h: 844, locale: 'en' },
  { w: 390, h: 844, locale: 'pl' },
  { w: 195, h: 844, locale: 'pl' }
];

const READ = () => {
  const sheet = document.querySelector('[data-what-changed]')?.closest('[role="dialog"]') ?? null;
  const close = document.querySelector('[data-what-changed-close]');
  const clipped = [...(sheet?.querySelectorAll('h3, h4, p, button span') ?? [])]
    .filter((el) => el.scrollWidth > el.clientWidth + 1)
    .map((el) => (el.textContent || '').trim().slice(0, 40));
  return {
    title: sheet?.querySelector('h3')?.textContent?.trim() ?? null,
    headings: [...(sheet?.querySelectorAll('h4') ?? [])].map((h) => h.textContent?.trim()),
    paragraphs: [...(sheet?.querySelectorAll('[data-what-changed] p') ?? [])].map((p) => p.textContent?.trim()),
    bodyOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    sheetOverflowX: sheet ? sheet.scrollWidth - sheet.clientWidth : null,
    closeHeight: close ? Math.round(close.getBoundingClientRect().height) : null,
    clipped
  };
};

const EXPECT = {
  en: { title: 'What changed in 9.9.9', headings: ['Version 9.9.9', 'Version 9.9.8'] },
  pl: { title: 'Co się zmieniło w wersji 9.9.9', headings: ['Wersja 9.9.9', 'Wersja 9.9.8'] }
};

let bad = 0;
for (const c of CASES) {
  const page = await browser.newPage({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: 1, colorScheme: 'light' });
  const issues = [];
  const settle = async (path) => {
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    if (await page.locator('[data-leave-setup]').count()) {
      await page.locator('[data-leave-setup]').click();
      await page.waitForSelector('[data-home-hello]');
      await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-app-root][data-boot="ready"]');
    }
  };
  await settle('/settings');
  await page.locator(`[data-segment="${c.locale}"]`).click();
  await page.keyboard.press('Escape');
  await settle('/');
  /* A fresh demo journal was stamped with this version, so nothing is owed. */
  await page.waitForTimeout(1500);
  if (await page.locator('[data-what-changed]').count()) issues.push('the sheet showed on a fresh journal');

  /* Owe the notes and read the sheet in the chosen language. */
  await page.locator('[data-demo-after-update]').dispatchEvent('click');
  await page.waitForSelector('[data-what-changed-close]', { timeout: 60000 });
  await page.evaluate(() => {
    document.querySelector('.demo-bar')?.classList.add('what-changed-check-hidden');
    document.body.classList.remove('has-demo-bar');
  });
  await page.addStyleTag({ content: '.what-changed-check-hidden { display: none !important; }' });
  await page.waitForTimeout(800);
  const r = await page.evaluate(READ);
  const want = EXPECT[c.locale];
  if (r.title !== want.title) issues.push(`title ${JSON.stringify(r.title)}`);
  if (JSON.stringify(r.headings) !== JSON.stringify(want.headings)) issues.push(`headings ${JSON.stringify(r.headings)}`);
  const paragraphs = [...FIXTURES['9.9.9'][c.locale], ...FIXTURES['9.9.8'][c.locale]];
  if (JSON.stringify(r.paragraphs) !== JSON.stringify(paragraphs)) issues.push(`paragraphs ${JSON.stringify(r.paragraphs)}`);
  if (r.bodyOverflowX > 0) issues.push(`body scrolls sideways by ${r.bodyOverflowX}px`);
  if (r.sheetOverflowX > 0) issues.push(`sheet scrolls sideways by ${r.sheetOverflowX}px`);
  if (r.closeHeight === null || r.closeHeight < 48) issues.push(`close button ${r.closeHeight}px`);
  if (r.clipped.length) issues.push(`clipped: ${JSON.stringify(r.clipped)}`);

  /* With the sheet still unread, five weeks away: both are due on the next arrival at
     Today. The demo's reseed puts the persona's language back, so this half reads no
     copy. */
  await Promise.all([
    page.waitForEvent('load', { timeout: 180000 }),
    page.locator('[data-fill-coming-back]').dispatchEvent('click')
  ]);
  await page.waitForSelector('[data-what-changed-close]', { timeout: 60000 });
  await page.waitForTimeout(800);
  if (page.url().endsWith('/coming-back')) issues.push('the coming-back screen opened before the sheet');
  await page.locator('[data-what-changed-close]').click();
  try {
    await page.waitForURL('**/coming-back', { timeout: 30000 });
  } catch {
    issues.push('the coming-back screen did not follow the sheet');
  }
  await settle('/');
  await page.waitForTimeout(1500);
  if (await page.locator('[data-what-changed]').count()) issues.push('the sheet showed again after a reload');

  if (issues.length) bad++;
  console.log(`${c.w}x${c.h} ${c.locale}:` + (issues.length ? `\n    ${issues.join('\n    ')}` : ' OK'));
  await page.close();
}

/* A notes chunk that fails to load leaves the notes owed and still offers the return. */
{
  /* No service worker, which would answer chunk requests past the route below. */
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }
  /* Chunk names are hashes, so a notes chunk is known by the invented text it holds. */
  let blocked = 0;
  await page.route(/\/_app\/immutable\/.*\.js$/, async (route) => {
    const response = await route.fetch();
    if ((await response.text()).includes(FIXTURES['9.9.9'].en[0])) {
      blocked++;
      return route.abort();
    }
    return route.fulfill({ response });
  });
  /* Owe the notes (that arrival fails to load them and has no return to offer), then five
     weeks away: the next arrival fails to load them again and must still offer the return. */
  await Promise.all([
    page.waitForEvent('load', { timeout: 60000 }),
    page.locator('[data-demo-after-update]').dispatchEvent('click')
  ]);
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  await page.waitForTimeout(1500);
  await page.locator('[data-fill-coming-back]').dispatchEvent('click');
  let reached = true;
  try {
    await page.waitForURL('**/coming-back', { timeout: 60000 });
  } catch {
    reached = false;
  }
  if (!reached || blocked === 0) bad++;
  console.log(`notes chunk blocked ${blocked} time(s): ${reached ? 'the return still opened' : 'the return never opened'}`);
  await page.close();
}

await browser.close();
await app.close();
console.log(bad ? `\n${bad} case(s) failed` : '\nevery case passed');
process.exit(bad ? 1 : 0);
