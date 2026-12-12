/* Check Settings and setup palette names at phone widths in both
   languages, at the app's text size and with the text-size boost. Four
   columns stay fixed. Every name is set at --text-xs and none shrinks to
   fit: a long name breaks at the soft hyphen its catalogue string carries,
   or between words, and nowhere else. Every name has room for two lines,
   so every tile is one height and the rows stay even. A screen reader
   hears the name without the soft hyphen, and the browser's find-in-page
   finds it by the plain name. First paint uses final sizes. In setup,
   flags in each row share a wipe delay that increases row by row.

   tests/browser-tier/screen-contracts/flag-names.ts measures the same
   rule for CI, Settings at 320px only; a change to how a line or an
   overhang is measured belongs in both.

   Run node tests/tools/palette-name-wrap.mjs against the dev server. */
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium, setAppLanguage, settlePage, untilSplashLets } from '../browser-harness.mjs';

/* Four across on a phone; eight across from the 1024px desktop layout up. */
const WIDTHS = [[320, 4], [360, 4], [390, 4], [430, 4], [1280, 8]];
/* Nothing may reach past its own flag, even by a pixel (sub-pixel noise
   only). The tightest is the boosted Polish "seksualna", 61.3px in the
   61px column at 320px. */
const OVERHANG = 0.5;
const SOFT_HYPHEN = '\u00ad';

const server = await createServer({ server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChromium();
const failures = [];

/** Each name: where its lines break, how far it reaches past its flag,
 *  its type size against --text-xs, and the height it has against two of
 *  its lines. With `boost` the text-size boost is on while it measures.
 *  @param {boolean} boost */
const readNames = (boost) => {
  const root = document.documentElement;
  const was = root.dataset.a11yTextSize;
  if (boost) root.dataset.a11yTextSize = 'larger';
  const grid = /** @type {HTMLElement} */ (document.querySelector('.palette-grid'));
  const ruler = document.createElement('span');
  ruler.style.cssText = 'position:absolute;visibility:hidden;font-size:var(--text-xs)';
  grid.append(ruler);
  const xs = parseFloat(getComputedStyle(ruler).fontSize);
  ruler.remove();
  const names = [...grid.querySelectorAll('[data-palette-pick]')].map((button) => {
    const name = /** @type {HTMLElement} */ (button.querySelector('.swatch-name'));
    const style = getComputedStyle(name);
    const flag = /** @type {HTMLElement} */ (button.querySelector('.swatch-preview')).getBoundingClientRect();
    const text = /** @type {Text} */ (name.firstChild);
    const value = text.textContent ?? '';
    const range = document.createRange();
    const tops = [];
    let right = -Infinity;
    for (let i = 0; i < value.length; i++) {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      /* A letter that starts a line can also return an empty rect at the
         end of the line before it, and a soft hyphen that breaks returns
         the hyphen it draws as a second rect, so only painted rects count. */
      const painted = [...range.getClientRects()].filter((rect) => rect.width);
      tops.push(painted.length ? Math.round(painted[painted.length - 1].top) : null);
      for (const rect of painted) if (value[i] !== ' ') right = Math.max(right, rect.right);
    }
    const breaks = [];
    for (let i = 1; i < value.length; i++) {
      if (tops[i] === null || tops[i - 1] === null || tops[i] === tops[i - 1]) continue;
      if (value[i] !== ' ' && value[i - 1] !== ' ' && value[i - 1] !== '\u00ad') breaks.push(`${value.slice(0, i)} / ${value.slice(i)}`);
    }
    const delay = parseFloat(getComputedStyle(/** @type {HTMLElement} */ (button.querySelector('.swatch-preview'))).animationDelay);
    return {
      value, breaks, overhang: right - flag.right, column: flag.width, top: Math.round(flag.top),
      size: parseFloat(style.fontSize), xs, room: name.getBoundingClientRect().height / parseFloat(style.lineHeight),
      tile: Math.round(button.getBoundingClientRect().height * 100) / 100, delay
    };
  });
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  if (boost) root.dataset.a11yTextSize = was;
  return { names, columns };
};

/** What a screen reader hears for each flag, read from Chromium's
 *  accessibility tree rather than the DOM, and whether find-in-page finds
 *  each name by its plain spelling.
 *  @param {string} where @param {import('playwright-core').Page} page */
async function checkSpoken(where, page) {
  const cdp = await page.context().newCDPSession(page);
  const { result } = await cdp.send('Runtime.evaluate', { expression: "document.querySelector('.palette-grid')" });
  const { nodes } = await cdp.send('Accessibility.queryAXTree', { objectId: result.objectId, role: 'radio' });
  const spoken = nodes.map((node) => String(node.name?.value ?? ''));
  await cdp.detach();
  const shown = await page.$$eval('.palette-grid [data-palette-pick] .swatch-name', (names) => names.map((name) => name.textContent ?? ''));
  if (spoken.length !== shown.length) failures.push(`${where}: ${spoken.length} radios in the accessibility tree for ${shown.length} flags`);
  shown.forEach((value, i) => {
    const plain = value.replaceAll(SOFT_HYPHEN, '');
    if (spoken[i] !== plain) failures.push(`${where}: "${plain}" is read out as ${JSON.stringify(spoken[i])}`);
  });
  const found = await page.evaluate((plains) => plains.filter((plain) => {
    getSelection()?.removeAllRanges();
    return !window.find(plain, true);
  }), shown.map((value) => value.replaceAll(SOFT_HYPHEN, '')));
  await page.evaluate(() => getSelection()?.removeAllRanges());
  for (const plain of found) failures.push(`${where}: find-in-page does not find "${plain}"`);
  const hyphened = shown.filter((value) => value.includes(SOFT_HYPHEN)).length;
  console.log(`${where}: ${spoken.length} names read out plain, ${hyphened} with a soft hyphen`);
}

/** @param {string} where @param {number} expected @param {Awaited<ReturnType<typeof readNames>>} read */
function checkNames(where, expected, { names, columns }) {
  if (names.length !== 16) failures.push(`${where}: expected 16 palettes, found ${names.length}`);
  if (columns !== expected) failures.push(`${where}: ${columns} columns, expected ${expected}`);
  for (const { value, breaks, overhang, size, xs, room } of names) {
    const plain = value.replaceAll(SOFT_HYPHEN, '');
    for (const at of breaks) failures.push(`${where}: "${plain}" breaks inside a word as "${at.replaceAll(SOFT_HYPHEN, '')}"`);
    if (overhang > OVERHANG) failures.push(`${where}: "${plain}" runs ${overhang.toFixed(1)}px past its flag`);
    if (Math.abs(size - xs) > 0.05) failures.push(`${where}: "${plain}" is set at ${size.toFixed(2)}px, not --text-xs (${xs}px)`);
    if (room < 1.99) failures.push(`${where}: "${plain}" has room for ${room.toFixed(2)} lines, not two`);
  }
  const tiles = new Set(names.map((name) => name.tile));
  if (tiles.size !== 1) failures.push(`${where}: tiles are ${[...tiles].join('/')}px tall, not one height`);
  const tightest = names.reduce((a, b) => (a.overhang >= b.overhang ? a : b));
  const sizes = [...new Set(names.map((name) => name.size.toFixed(2)))];
  console.log(`${where}: ${columns} columns of ${tightest.column.toFixed(1)}px, tightest "${tightest.value.replaceAll(SOFT_HYPHEN, '')}" ${(-tightest.overhang).toFixed(1)}px to spare, sizes ${sizes.join('/')}px, tiles ${[...tiles].join('/')}px`);
}

/* The type size a name paints with on the first frame its grid is on
   screen. Nothing may size a name after it paints: a name painted at one
   size and then stepped to another is a jump. */
const FIRST_FRAME = `(() => {
  const tick = () => {
    const names = document.querySelectorAll('.palette-grid .swatch-name');
    if (names.length) window.__firstNameSizes = [...names].map((n) => parseFloat(getComputedStyle(n).fontSize));
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

/** @param {string} where @param {import('playwright-core').Page} page @param {Awaited<ReturnType<typeof readNames>>} read */
async function checkFirstFrame(where, page, { names }) {
  const first = /** @type {number[] | undefined} */ (await page.evaluate(() => /** @type {any} */ (window).__firstNameSizes));
  if (!first) return void failures.push(`${where}: no first frame of the grid was sampled`);
  names.forEach(({ value, size }, i) => {
    if (Math.abs(first[i] - size) > 0.05) failures.push(`${where}: "${value}" first painted at ${first[i].toFixed(2)}px, then ${size.toFixed(2)}px`);
  });
}

/** Flags in one visual row share a wipe delay, and each row waits longer
 *  than the row above it. @param {string} where @param {Awaited<ReturnType<typeof readNames>>} read */
function checkStagger(where, { names }) {
  /** @type {Map<number, number[]>} */
  const rows = new Map();
  for (const { top, delay } of names) rows.set(top, [...(rows.get(top) ?? []), delay]);
  const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, delays]) => delays);
  ordered.forEach((delays, row) => {
    if (new Set(delays).size !== 1) failures.push(`${where}: visual row ${row + 1} wipes in at ${delays.join('/')}s, not together`);
    if (row > 0 && Math.min(...delays) <= Math.max(...ordered[row - 1])) failures.push(`${where}: visual row ${row + 1} (${delays.join('/')}s) does not wait for row ${row} (${ordered[row - 1].join('/')}s)`);
  });
  console.log(`${where}: stagger ${ordered.map((d) => `${d.length}@${d[0]}s`).join(' ')}`);
}

/* With the text-size boost the desktop grid goes back to four across. */
const boosted = (/** @type {number} */ width, /** @type {number} */ columns) => (width >= 1024 ? 4 : columns);

try {
  for (const locale of ['en', 'pl']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await context.addInitScript(FIRST_FRAME);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await settlePage(page, base, '/settings', 'light');
    if (locale === 'pl') await setAppLanguage(page, 'pl');
    for (const [width, columns] of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await settlePage(page, base, '/settings', 'light');
      await page.waitForSelector('.palette-grid [data-palette-pick]');
      await page.evaluate(() => document.fonts.ready);
      const settings = await page.evaluate(readNames, false);
      checkNames(`${locale} settings ${width}px`, columns, settings);
      checkNames(`${locale} settings ${width}px boosted`, boosted(width, columns), await page.evaluate(readNames, true));
      await checkFirstFrame(`${locale} settings ${width}px`, page, settings);
      if (width === 390) await checkSpoken(`${locale} settings`, page);

      await page.goto(`${base}/onboarding`, { waitUntil: 'networkidle' });
      await untilSplashLets(page);
      await page.locator('[data-next]').click();
      await page.locator('[data-next]').click();
      await page.waitForSelector('.setup-flags [data-palette-pick]');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
      const setup = await page.evaluate(readNames, false);
      checkNames(`${locale} setup ${width}px`, columns, setup);
      checkNames(`${locale} setup ${width}px boosted`, boosted(width, columns), await page.evaluate(readNames, true));
      if (width === 390) await checkSpoken(`${locale} setup`, page);
      checkStagger(`${locale} setup ${width}px`, setup);
      await checkFirstFrame(`${locale} setup ${width}px`, page, setup);
    }
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('palette names: four across, all at --text-xs, broken only at a space or a soft hyphen, none past its flag, two lines of room in every tile, read out plain; setup rows wipe in together');
