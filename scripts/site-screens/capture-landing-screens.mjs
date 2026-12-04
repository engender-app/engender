/* Capture only the app's synthetic fixture in fresh browser contexts.
   See site-screens/README.md for how it runs. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { demoTime, startDemoTimer, toggleDosePanel } from './demo-live-panels.mjs';

const run = promisify(execFile);
const origin = process.argv[2] ?? 'http://localhost:5199';
/* `tour`, `privacy` or `crops`, or all three when left out, so one set can
   be refreshed from a Journal revision without re-shooting the others from
   it. */
const only = process.argv[3];
const out = fileURLToPath(new URL('../../site-screens/static/screens/', import.meta.url));
/* Each crop's pixel size, which the page gives its <img> so the browser keeps
   the right box before a lazy crop arrives. */
const cropSizesFile = fileURLToPath(new URL('../../site-screens/src/lib/cellShots.json', import.meta.url));
const cropSizes = { en: {}, pl: {} };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const screens = [
  ['home', '/', '[data-home-hello]'],
  ['entry', '/entry/new/today?seedMood=4', '[data-entry-step="today"]'],
  ['month', '/calendar', '[data-cal-cell]'],
  ['day', '/day/today', '[data-entry-card]'],
  ['search', '/search', '.search-input'],
  ['scale', '/stats/day-by-day?from=2026-04-09&to=2026-10-09', '[data-values-list]'],
  ['milestones', '/transition/milestones', '.screen'],
  ['export', '/settings/export', '[data-export]'],
  ['voice', '/voice?tab=compare', '[data-voice-cell]'],
].filter(() => !only || only === 'tour');
/* The privacy group's row on the landing page: the settings that hold it,
   the lock's choices, the disguise sheet and the encrypted export. Export is
   also in the tour set, for the guide. */
const privacyScreens = [
  ['privacy', '/settings', '[data-list-row="security"]'],
  ['lock', '/settings/security', '[data-security-list]'],
  ['disguise', '/settings', '[data-list-row="disguise"]'],
  ['export', '/settings/export', '[data-export]'],
].filter(() => !only || only === 'privacy');

/* One detail per Features cell, shot at the full 432px width of the phone so
   the screen's own margins frame it: the cell's name, its route, the element
   the detail starts at, and where it ends - the bottom of the nth match of a
   selector, so a crop ends on a whole element in both languages however their
   words wrap, or the start element's own bottom when left out. The page sets
   each crop in a panel of the app's background, so crops of different heights
   still line up in a row. Voice is the pitch of every benchmark over time,
   where the tour shows one pair of takes. */
const CROP_MARGIN = 6;
const crops = [
  ['journal', '/entry/new/today?seedMood=4', '[data-entry-step="today"]'],
  ['lookback', '/stats', '[data-lookback-readings]', ['[data-reading="body-map"]', 0]],
  ['hrt', '/care', '[data-care-rail]', ['[data-care-lane]', 1]],
  ['surgeries', '/health/surgery', '[data-procedure-card][data-phase="pre_op"]'],
  ['tryouts', '/transition/tryouts', '[data-tryout-card]'],
  ['eras', '/transition/milestones', '[data-milestone-rail]', ['[data-tl-item]', 1]],
  ['voice', '/voice?tab=compare', '[data-chart-card^="voice-benchmark"]'],
  ['summary', '/health/clinician-summary', '[data-dossier-section="regimen"]', ['[data-dossier-section="regimen"] tbody tr', 0]],
].filter(() => !only || only === 'crops');

async function open(page, route, locale) {
  const response = await page.goto(`${origin}${route}`, { waitUntil: 'networkidle' });
  assert.equal(response.status(), 200);
  await page.locator('[data-app-root][data-boot="ready"]').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), locale);
  await page.locator('[data-hide-demo-bar]').click();
}

async function capture(page, path, clip) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.decode()));
    document.activeElement?.blur();
  });
  // The last click leaves the pointer resting on that control, and a mouse
  // there keeps its hover tint in the shot. Park it off the page.
  await page.mouse.move(-1, -1);
  const deadline = Date.now() + 30000;
  let previous = '';
  let stillSince = Date.now();
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const visible = (node) => {
        const r = node.getBoundingClientRect();
        return node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      };
      const warnings = [...document.querySelectorAll('[role="alert"], .notice-warn, .notice-danger, [data-storage-notice], [data-backup-notice], [data-stock-notice], [data-wear-duration-cue], [data-toast], .demo-bar')].filter(visible).map((node) => node.textContent.trim());
      // Decorative breathing and blinking loop forever. Hold their neutral
      // frame; let finite entrances and chart animations finish naturally.
      for (const animation of document.getAnimations()) {
        if (animation.effect?.getTiming().iterations === Infinity) {
          animation.pause();
          animation.currentTime = 0;
        }
      }
      const moving = document.getAnimations().some((animation) => animation.effect?.getTiming().iterations !== Infinity && (animation.pending || animation.playState === 'running'));
      const loading = [...document.querySelectorAll('.skeleton-stack, .skeleton-block, [aria-busy="true"]')].some(visible);
      const boxes = [...document.querySelectorAll('body *')].filter(visible).map((node) => {
        const r = node.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].join(',');
      }).join('|');
      return { warnings, moving, loading, boxes };
    });
    if (state.moving || state.loading || state.boxes !== previous) stillSince = Date.now();
    previous = state.boxes;
    if (!state.moving && !state.loading && Date.now() - stillSince >= 700) {
      assert.deepEqual(state.warnings, [], `${path}: visible warnings`);
      const first = await page.screenshot({ caret: 'hide', clip });
      await pause(500);
      const second = await page.screenshot({ caret: 'hide', clip });
      if (first.equals(second)) {
        await writeFile(path, second);
        return;
      }
      stillSince = Date.now();
    }
    await pause(100);
  }
  throw new Error(`${path}: screen did not reach a stable final frame`);
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium-browser', headless: true, args: ['--disable-crash-reporter', '--disable-breakpad'] });
try {
  for (const locale of ['en', 'pl']) {
    const context = await browser.newContext({ viewport: { width: 432, height: 768 }, deviceScaleFactor: 2, locale, timezoneId: 'Europe/Warsaw', colorScheme: 'light', reducedMotion: 'no-preference' });
    await context.addInitScript((language) => {
      localStorage.setItem('PARAGLIDE_LOCALE', language);
      // The capture profile represents a browser that granted persistence.
      navigator.storage.persist = async () => true;
      navigator.storage.persisted = async () => true;
    }, locale);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.setFixedTime(demoTime);
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.locator('[data-fill-every-feature]').click();
    await page.locator('.demo-bar[data-demo-busy]').waitFor({ state: 'attached' });
    await page.locator('.demo-bar[data-demo-busy]').waitFor({ state: 'detached', timeout: 180000 });
    // Resolve the fixture's overdue backup through the app.
    await open(page, '/settings/export', locale);
    await page.locator('#exp-pass').fill('synthetic-screenshot-archive');
    await page.locator('[data-export]').click();
    const download = page.waitForEvent('download', { timeout: 120000 });
    await page.locator('[data-confirm-export]').click();
    await (await download).delete();
    await open(page, '/day/today', locale);
    await page.locator('a[data-entry-card]').first().click();
    await page.locator('#ed-note').fill(locale === 'en' ? 'Practised saying my name before leaving home. A quiet start.' : 'Rano trochę ćwiczeń z nowym imieniem, jeszcze przed wyjściem z domu.');
    await page.locator('[data-save]').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/entry/'));
    for (const [name, route, ready] of [...screens, ...privacyScreens.filter(([name]) => !screens.some(([taken]) => taken === name))]) {
      await open(page, route, locale);
      await page.locator(ready).first().waitFor();
      if (name === 'home') {
        await startDemoTimer(page);
        await open(page, route, locale);
        await toggleDosePanel(page);
        await open(page, route, locale);
        await page.locator('[data-wear-running-tile]').waitFor();
        await page.locator('[data-dose-panel-tile]').waitFor({ state: 'detached' });
      }
      if (name === 'entry') {
        for (const slider of await page.locator('.dim-slider [role="slider"]').all()) await slider.press('ArrowRight');
      }
      if (name === 'search') {
        await page.locator('.search-input').fill(locale === 'en' ? 'name' : 'imię');
        await page.locator('[data-search-count]').waitFor();
      }
      if (name === 'month') {
        await page.locator('[data-cal-open]').click();
        await page.locator('[data-cal-step="prev"]').click();
      }
      if (name === 'privacy') {
        await page.locator(ready).evaluate((node) => {
          node.scrollIntoView({ block: 'start' });
          document.querySelector('[data-app-scroll-region]')?.scrollBy(0, -120);
        });
      }
      if (name === 'disguise') {
        await page.locator(ready).click();
        await page.locator('[role="dialog"] [role="switch"]').click();
        await page.locator('[role="dialog"] [role="switch"][aria-checked="true"]').waitFor();
      }
      if (name === 'day') assert.equal(await page.locator('[data-entry-card]').count(), 2);
      if (name === 'scale') await page.locator('[data-chart-picker="stats-metric"]').selectOption('euphoria_dysphoria');
      if (name === 'voice') {
        const takes = page.locator('[data-voice-cell] .kit-row-main');
        await takes.nth((await takes.count()) - 2).click();
        await takes.last().click();
        await page.locator('[data-compare]').click();
        await page.locator('[data-vc-pair]').waitFor();
        await page.locator('.screen').evaluate((node) => node.scrollIntoView({ block: 'start' }));
      }
      await page.locator('[data-toast]').waitFor({ state: 'detached', timeout: 15000 });
      const png = `${out}${locale}-${name}.png`;
      await capture(page, png);
      assert.deepEqual(errors, [], `${locale}/${name}: page errors`);
      await run('cwebp', ['-quiet', '-q', '88', '-m', '6', png, '-o', `${out}${locale}-${name}.webp`]);
      await unlink(png);
      console.log(`${locale}/${name}`);
      if (name === 'home') {
        await toggleDosePanel(page);
        await page.locator('[data-wear-stop]').click();
        await page.locator('[data-wear-running-tile]').waitFor({ state: 'detached' });
      }
      if (name === 'entry') {
        const activeStep = page.locator('[data-entry-step]');
        for (let index = 0; index < 3 && !await page.locator('#ed-note').isVisible(); index++) {
          const step = await activeStep.getAttribute('data-entry-step');
          await page.locator('[data-entry-continue]').click();
          await page.locator(`[data-entry-step="${step}"]`).waitFor({ state: 'detached' });
        }
        await page.locator('#ed-note').fill(locale === 'en'
          ? 'The barista called out my new name today and it sounded right.'
          : 'W kawiarni zawołali mnie nowym imieniem. Dobrze to brzmiało.');
        await page.locator('[data-save]').click();
        await page.waitForURL((url) => !url.pathname.startsWith('/entry/'));
      }
    }
    for (const [name, route, start, end] of crops) {
      await open(page, route, locale);
      if (name === 'journal') {
        for (const slider of await page.locator('.dim-slider [role="slider"]').all()) await slider.press('ArrowRight');
      }
      const target = page.locator(start).first();
      await target.waitFor();
      // Top first rather than centred, so a long section still starts on
      // screen; the step back keeps it clear of the screen's sticky header.
      await target.evaluate((node) => {
        node.scrollIntoView({ block: 'start' });
        document.querySelector('[data-app-scroll-region]')?.scrollBy(0, -120);
      });
      await page.locator('[data-toast]').waitFor({ state: 'detached', timeout: 15000 });
      await pause(300);
      const box = await target.boundingBox();
      const bottom = end
        ? await page.locator(end[0]).nth(end[1]).boundingBox().then((last) => last.y + last.height)
        : box.y + box.height;
      const top = Math.round(box.y) - CROP_MARGIN;
      const clip = { x: 0, y: top, width: 432, height: Math.round(bottom) + CROP_MARGIN - top };
      const png = `${out}${locale}-cell-${name}.png`;
      await capture(page, png, clip);
      cropSizes[locale][name] = [clip.width * 2, clip.height * 2];
      assert.deepEqual(errors, [], `${locale}/cell-${name}: page errors`);
      await run('cwebp', ['-quiet', '-q', '88', '-m', '6', png, '-o', `${out}${locale}-cell-${name}.webp`]);
      await unlink(png);
      console.log(`${locale}/cell-${name}`);
    }
    await context.close();
  }
  if (crops.length) await writeFile(cropSizesFile, `${JSON.stringify(cropSizes, null, 2)}\n`);
} finally {
  await browser.close();
}
