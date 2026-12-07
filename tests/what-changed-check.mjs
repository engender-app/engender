/* What changed end to end, on a demo build that bundles two invented releases' notes
   (9.9.8 and 9.9.9) and calls itself 9.9.9. The script writes the notes, builds, and
   removes them again, so run it on its own: node tests/what-changed-check.mjs.

   Checks, in English and Polish, at 390px and at 195px (200% zoom on a 390px phone):
   - a fresh journal shows no dot and no toast, and nothing opens by itself;
   - after an update, Today raises one "Updated to" toast, once per version, and the dot
     marks Today's gear until the notes are opened;
   - About's What changed row opens every release, newest first, in the app's language,
     and the sheet fits: no sideways scroll, nothing clipped, a close target of 48px;
   - opening the notes clears the dots;
   - the toast's action opens the same sheet over Today;
   - with a return also due, the coming-back screen takes the arrival and the toast waits
     for the next one;
   - rebuilt with 9.9.9's notes saying "announce": false, an update raises no toast, while
     the dot and About still show the notes. That build runs in a second process
     (--quiet), which this one starts at the end: vite preview imports the build's server
     manifest as a module, and a process keeps the first one it imported.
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
const QUIET = process.argv.includes('--quiet');
if (QUIET) FIXTURES['9.9.9'].announce = false;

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

const CASES = QUIET ? [] : [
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
  en: { title: 'What changed', toast: 'Updated to 9.9.9', headings: ['Version 9.9.9', 'Version 9.9.8'] },
  pl: { title: 'Co się zmieniło', toast: 'Aktualizacja 9.9.9', headings: ['Wersja 9.9.9', 'Wersja 9.9.8'] }
};

const TOAST = '[data-toast-kind="what-changed"]';
/** The invented releases come first; the real releases' notes follow them. */
const startsWith = (list, head) => JSON.stringify(list.slice(0, head.length)) === JSON.stringify(head);
const hideBar = (page) =>
  page.evaluate(() => {
    document.querySelector('.demo-bar')?.classList.add('what-changed-check-hidden');
    document.body.classList.remove('has-demo-bar');
  }).then(() => page.addStyleTag({ content: '.what-changed-check-hidden { display: none !important; }' }));
const count = (page, selector) => page.locator(selector).count();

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
  const want = EXPECT[c.locale];
  await settle('/settings');
  await page.locator(`[data-segment="${c.locale}"]`).click();
  await page.keyboard.press('Escape');
  await settle('/');

  /* A fresh demo journal was stamped with this version: nothing is unread. */
  await page.waitForTimeout(1500);
  if (await count(page, '[data-home-gear] [data-what-changed-dot="true"]')) issues.push('dot on a fresh journal');
  if (await page.locator(TOAST).count()) issues.push('toast on a fresh journal');

  /* After an update: the toast, once, and the dot until the notes are opened. */
  await Promise.all([page.waitForEvent('load', { timeout: 60000 }), page.locator('[data-demo-after-update]').dispatchEvent('click')]);
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  try {
    await page.waitForSelector(TOAST, { timeout: 15000 });
    const text = (await page.locator(TOAST).innerText()).replace(/\s+/g, ' ');
    if (!text.includes(want.toast) || !text.includes(want.title)) issues.push(`toast reads ${JSON.stringify(text)}`);
  } catch {
    issues.push('no toast after the update');
  }
  if (await page.locator('[data-what-changed]').count()) issues.push('the sheet opened by itself');
  if (!(await count(page, '[data-home-gear] [data-what-changed-dot="true"]'))) issues.push('no dot on the gear after the update');
  await settle('/');
  await page.waitForTimeout(1500);
  if (await page.locator(TOAST).count()) issues.push('the toast showed a second time');
  if (!(await count(page, '[data-home-gear] [data-what-changed-dot="true"]'))) issues.push('the dot went before the notes were opened');

  /* About: the row, the sheet, its fit; opening it clears the dots. */
  await settle('/settings');
  if (!(await count(page, '[data-list-row="about"] [data-what-changed-dot="true"]'))) issues.push('no dot on the About row');
  await page.locator('[data-list-row="about"]').click();
  await page.waitForSelector('[data-about-what-changed]');
  if (!(await count(page, '[data-about-what-changed] [data-what-changed-dot="true"]'))) issues.push('no dot on the What changed row');
  await page.locator('[data-about-what-changed]').click();
  await page.waitForSelector('[data-what-changed-close]', { timeout: 30000 });
  await hideBar(page);
  await page.waitForTimeout(800);
  const r = await page.evaluate(READ);
  if (r.title !== want.title) issues.push(`title ${JSON.stringify(r.title)}`);
  if (!startsWith(r.headings, want.headings)) issues.push(`headings ${JSON.stringify(r.headings)}`);
  const paragraphs = [...FIXTURES['9.9.9'][c.locale], ...FIXTURES['9.9.8'][c.locale]];
  if (!startsWith(r.paragraphs, paragraphs)) issues.push(`paragraphs ${JSON.stringify(r.paragraphs)}`);
  if (r.bodyOverflowX > 0) issues.push(`body scrolls sideways by ${r.bodyOverflowX}px`);
  if (r.sheetOverflowX > 0) issues.push(`sheet scrolls sideways by ${r.sheetOverflowX}px`);
  if (r.closeHeight === null || r.closeHeight < 48) issues.push(`close button ${r.closeHeight}px`);
  if (r.clipped.length) issues.push(`clipped: ${JSON.stringify(r.clipped)}`);
  await page.locator('[data-what-changed-close]').click();
  await page.waitForSelector('[data-what-changed]', { state: 'detached', timeout: 10000 });
  await page.waitForTimeout(600);
  if (await count(page, '[data-list-row="about"] [data-what-changed-dot="true"]')) issues.push('the About dot stayed after reading');
  await settle('/');
  if (await count(page, '[data-home-gear] [data-what-changed-dot="true"]')) issues.push('the gear dot stayed after reading');

  /* The toast's action opens the same sheet over Today. */
  await Promise.all([page.waitForEvent('load', { timeout: 60000 }), page.locator('[data-demo-after-update]').dispatchEvent('click')]);
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  try {
    await page.locator(`${TOAST} [data-toast-action]`).click({ timeout: 15000 });
    await page.waitForSelector('[data-what-changed-close]', { timeout: 30000 });
    if (!page.url().endsWith('/')) issues.push(`the toast's sheet opened on ${page.url()}`);
  } catch {
    issues.push("the toast's action did not open the sheet");
  }

  if (issues.length) bad++;
  console.log(`${c.w}x${c.h} ${c.locale}:` + (issues.length ? `\n    ${issues.join('\n    ')}` : ' OK'));
  await page.close();
}

/* A return due as well: the coming-back screen takes the arrival without the toast, and
   the toast waits for the next arrival at Today. */
if (!QUIET) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const issues = [];
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }
  /* The update, then five weeks away: the demo's new journal keeps the notes unread and
     owes the toast again, so its first arrival owes both. */
  await Promise.all([page.waitForEvent('load', { timeout: 60000 }), page.locator('[data-demo-after-update]').dispatchEvent('click')]);
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.querySelectorAll('[data-toast]').forEach((t) => t.remove()));
  await Promise.all([page.waitForEvent('load', { timeout: 180000 }), page.locator('[data-fill-coming-back]').dispatchEvent('click')]);
  try {
    await page.waitForURL('**/coming-back', { timeout: 60000 });
  } catch {
    issues.push(`the coming-back screen did not take the arrival (at ${page.url()})`);
  }
  await page.waitForTimeout(2000);
  if (await page.locator(TOAST).count()) issues.push('the toast shared the coming-back screen');
  /* Leaving the return for Today is the next arrival: the toast comes then. */
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  if (!(await page.locator(TOAST).waitFor({ timeout: 15000 }).then(() => true, () => false))) issues.push('the toast never came after the return');
  if (issues.length) bad++;
  console.log('return due as well:' + (issues.length ? `\n    ${issues.join('\n    ')}` : ' OK'));
  await page.close();
}

/* A release whose notes say "announce": false: the update raises no toast, the dot
   still marks the notes, and About lists them. */
if (QUIET) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const issues = [];
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }
  await Promise.all([page.waitForEvent('load', { timeout: 60000 }), page.locator('[data-demo-after-update]').dispatchEvent('click')]);
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  if (await page.locator(TOAST).waitFor({ timeout: 8000 }).then(() => true, () => false)) issues.push('a quiet release raised the toast');
  if (!(await count(page, '[data-home-gear] [data-what-changed-dot="true"]'))) issues.push('no dot on the gear after a quiet update');
  await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  await page.locator('[data-list-row="about"]').click();
  await page.locator('[data-about-what-changed]').click();
  await page.waitForSelector('[data-what-changed-close]', { timeout: 30000 });
  const r = await page.evaluate(READ);
  if (!startsWith(r.headings, EXPECT.en.headings)) issues.push(`headings ${JSON.stringify(r.headings)}`);
  if (issues.length) bad++;
  console.log('quiet release:' + (issues.length ? `\n    ${issues.join('\n    ')}` : ' OK'));
  await page.close();
}

await browser.close();
await app.close();
if (!QUIET) {
  try {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--quiet'], { stdio: 'inherit' });
  } catch {
    bad++;
  }
}
console.log(bad ? `\n${bad} case(s) failed` : '\nevery case passed');
process.exit(bad ? 1 : 0);
