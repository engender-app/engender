/* axe-core over the demo screens: every top-level route and every sheet a
   screen's own button opens, in the default (trans) palette, light and dark,
   at the 390px phone. Runs the WCAG 2.0, 2.1 and 2.2 A and AA rules and fails
   on `serious` and `critical`; `moderate` and `minor` are printed in the
   summary. A finding that is a false positive goes in SCOPED below with the
   rule, a selector and a reason, never as a global disable.

   VITE_DEMO=1 npm run build
   node tests/guards/axe-screens-check.mjs [--root <built tree>] [--url <running server>] [--axe <axe.min.js>] [--themes light,dark] [--only <path prefix>] */
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchChromium, settlePage, previewBuild } from '../browser-harness.mjs';
import { FILL_EVERY_FEATURE_EXPRESSION, INIT_HIDE_DEMO_SCRIPT, RESET_PERSONA_EXPRESSION } from '../yank-sweep-core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};

/** Every route that needs no id. Id routes (a day, an entry, a letter) render
    the same components as their list screens. */
const SCREENS = [
  '/', '/calendar', '/search', '/more', '/on-this-day', '/compare', '/coming-back',
  '/care', '/care/changes', '/care/doses', '/care/labs', '/care/regimen',
  '/body/wear', '/body/hair-removal', '/body-map',
  '/doubt', '/doubt/comfort', '/doubt/evidence',
  '/health/appointments', '/health/appointments/in-the-room', '/health/clinician-summary',
  '/health/cycle-events', '/health/dilation', '/health/surgery',
  '/media/documents', '/media/photos', '/media/photos/export', '/media/recordings', '/media/videos',
  '/settings', '/settings/access-mode', '/settings/body-regions', '/settings/dimension', '/settings/eras',
  '/settings/export', '/settings/journal-book', '/settings/licences', '/settings/notifications',
  '/settings/passphrase', '/settings/permissions', '/settings/recovery-key', '/settings/reminders',
  '/settings/security', '/settings/tags', '/settings/trash',
  '/stats', '/stats/day-by-day', '/stats/plane', '/stats/tags', '/wrapped/month', '/wrapped/year',
  '/support/resources',
  '/transition/letters', '/transition/milestones', '/transition/progress-photos', '/transition/roadmap', '/transition/tryouts',
  '/voice', '/voice?tab=compare'
];

/** False positives: { rule, selector, why }. A node is skipped only when it
    sits inside `selector` and breaks `rule`. */
const SCOPED = [
  /* The header's field is the role colour painted on a layer under the
     title, which axe cannot see through, so it reads the dark page behind it
     (#101820 on #0d141a, 1.03:1). The real pair, ink on field, is the contrast
     tests' job; checked by pixel on /on-this-day in dark (pink field). */
  { rule: 'color-contrast', selector: '.screen-header', why: 'the field sits on its own layer; palette-contrast.test.ts holds ink on field' },
  /* A sheet takes focus when it opens (see Sheet.svelte), so arrow and page
     keys scroll it from the keyboard; axe only counts tabindex >= 0. */
  { rule: 'scrollable-region-focusable', selector: '[data-sheet]', why: 'the open dialog holds focus and scrolls by keyboard' }
];

const BLOCKING = new Set(['serious', 'critical']);
const axeSource = await readFile(flag('axe', createRequire(import.meta.url).resolve('axe-core/axe.min.js')), 'utf8');
const themes = flag('themes', 'light,dark').split(',');
const only = flag('only', '');
const screens = SCREENS.filter((path) => path.startsWith(only));

const browser = await launchChromium();
const app = flag('url', null) ? null : await previewBuild(resolve(flag('root', resolve(here, '../..'))));
const base = flag('url', null) ?? `http://localhost:${app.httpServer.address().port}`;

const blocking = new Map();
const advisory = new Map();
/** A press that rewrites the boot prefs would change what every later screen
    paints, so it fails the guard rather than skewing the scan. */
const drifted = [];
let surfaces = 0;
let sheets = 0;

const scan = async (page, surface, include) => {
  await page.evaluate(axeSource);
  const found = await page.evaluate(async ({ include, scoped }) => {
    // eslint-disable-next-line no-undef
    const result = await axe.run({ include: [[include]], exclude: [['.demo-bar']] }, {
      // axe 4.9 has no wcag22a tag; its WCAG 2.2 rules are all AA (target-size).
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }
    });
    /* One row per node; a contrast finding carries its colour pair, so each
       distinct pair is its own line in the summary. */
    return result.violations.flatMap((v) => v.nodes
        .filter((n) => !scoped.some((s) => s.rule === v.id && n.target.length === 1 && document.querySelector(n.target[0])?.closest(s.selector)))
        .map((n) => {
          const data = n.any[0]?.data;
          const pair = data?.contrastRatio ? ` ${data.fgColor} on ${data.bgColor} ${data.contrastRatio}:1` : '';
          return { id: v.id + pair, impact: v.impact, html: n.html.slice(0, 120) };
        }));
  }, { include, scoped: SCOPED });
  surfaces++;
  for (const v of found) {
    const into = BLOCKING.has(v.impact) ? blocking : advisory;
    const key = `${v.impact} ${v.id}`;
    const row = into.get(key) ?? { screens: new Set(), sample: v.html };
    row.screens.add(surface);
    into.set(key, row);
  }
};

const seenSheets = new Set();
/** Which presses opened a sheet on a screen in the first theme; later themes
    press only those, so a dark pass costs a fraction of the light one. */
const opening = new Map();
const OPENERS = [
  'main button:visible',
  '[data-quick-add]:visible'
].join(', ');
/** Controls that change state in place and open no sheet. */
const STATEFUL = '[role=radio], [role=switch], [role=checkbox], [role=tab], [aria-pressed], [aria-checked], [aria-expanded], [data-segmented] *';

/** Press each button on the screen, one by one. One that opens a sheet gets
    the sheet scanned (once per theme and sheet name, at most 3 a screen), then
    Escape. A press that navigates away is undone by reloading the screen. */
const sheetsOf = async (page, path, theme) => {
  const known = opening.get(path);
  const total = known ? Math.max(-1, ...known) + 1 : Math.min(await page.locator(OPENERS).count(), 10);
  const found = known ?? [];
  let scanned = 0;
  for (let i = 0; i < total; i++) {
    if (known && !known.includes(i)) continue;
    const trigger = page.locator(OPENERS).nth(i);
    if (!(await trigger.isVisible().catch(() => false))) continue;
    if (await trigger.evaluate((el, sel) => el.matches(sel), STATEFUL).catch(() => true)) continue;
    const label = await trigger.evaluate((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)).catch(() => '?');
    const before = await page.evaluate(() => localStorage.getItem('engender-boot-prefs'));
    await trigger.click({ timeout: 3000 }).catch(() => {});
    const after = await page.evaluate(() => localStorage.getItem('engender-boot-prefs'));
    if (before !== after) drifted.push(`"${label}" on ${path}: ${before} -> ${after}`);
    const sheet = page.locator('[role="dialog"][data-sheet]').first();
    const opened = await sheet.waitFor({ state: 'visible', timeout: known ? 3000 : 700 }).then(() => true, () => false);
    if (opened) {
      found.push(i);
      await page.waitForTimeout(900);
      const name = (await sheet.getAttribute('aria-label')) ?? '(unnamed)';
      if (scanned < 3 && !seenSheets.has(`${theme} ${name}`)) {
        scanned++;
        seenSheets.add(`${theme} ${name}`);
        sheets++;
        await scan(page, `${path} sheet "${name}" (${theme})`, '[role="dialog"][data-sheet]');
      }
      await page.keyboard.press('Escape');
      await page.locator('[role="dialog"][data-sheet]').first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    }
    if (new URL(page.url()).pathname !== new URL(path, base).pathname) {
      await settlePage(page, base, path, theme);
      await page.waitForTimeout(800);
    }
  }
  opening.set(path, found);
};

/** A worker is a phone of its own with its own filled journal, so the scans
    run side by side: one worker took 14 minutes alone, past the guard
    timeout, and CI shares a runner's cores. A screen belongs to one worker,
    which scans it in every theme. */
const WORKERS = Number(flag('workers', 4));
const worker = async (n) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.addInitScript(INIT_HIDE_DEMO_SCRIPT);
  await page.addInitScript(() => {
    if (navigator.storage) navigator.storage.persist = () => Promise.resolve(true);
  });
  await settlePage(page, base, '/', 'light');
  if (!(await page.evaluate(RESET_PERSONA_EXPRESSION))) throw new Error('persona reset never reached Home');
  if (!(await page.evaluate(FILL_EVERY_FEATURE_EXPRESSION))) throw new Error('fill every feature never reached More');
  await page.waitForTimeout(1500);
  const mine = screens.filter((_, i) => i % WORKERS === n);
  for (const theme of themes) {
    for (const path of mine) {
      await settlePage(page, base, path, theme);
      await page.waitForTimeout(1200);
      await scan(page, `${path} (${theme})`, 'body');
      await sheetsOf(page, path, theme);
    }
  }
  await context.close();
};
await Promise.all(Array.from({ length: Math.min(WORKERS, screens.length) }, (_, n) => worker(n)));

console.log(`axe-screens: ${surfaces} surfaces (${screens.length} screens x ${themes.length} themes, ${sheets} sheets)`);
for (const [key, row] of advisory) console.log(`  advisory ${key}: ${row.screens.size} surfaces, e.g. ${row.sample}`);
for (const [key, row] of blocking) {
  console.log(`  FAIL ${key}: ${row.screens.size} surfaces, e.g. ${[...row.screens].slice(0, 3).join(', ')}`);
  console.log(`      ${row.sample}`);
}
await browser.close();
await app?.close();
const MIN_SHEETS = 100;
if (!only && sheets < MIN_SHEETS) console.log(`  FAIL only ${sheets} sheets opened, expected at least ${MIN_SHEETS}: an opener stopped working`);
for (const line of drifted) console.log(`  FAIL a press changed the boot prefs: ${line}`);
process.exit(blocking.size || drifted.length || (!only && sheets < MIN_SHEETS) ? 1 : 0);
