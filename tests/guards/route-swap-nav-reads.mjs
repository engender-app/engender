/* The nav reads no layout while a route swap is pending. SvelteKit swaps routes inside the
   View Transition's update callback, so a read there forces a layout of the screen still
   being mounted, and the browser lays it out again before it paints. AppNav's tab offsets
   were one such read on every route change; it measures at the start of the next frame
   instead.

   Every door change, from each door to each other one, on the bar (390x844) and the rail
   (1280x800). While an update callback is pending, every layout or style read whose
   receiver sits in the bar or the rail is counted, and the count must be 0. The swaps
   themselves are counted too, so a run that saw no transition cannot pass.

     VITE_DEMO=1 npm run build
     node tests/guards/route-swap-nav-reads.mjs [--root <built tree>] */
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, previewBuild, settlePage } from '../browser-harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root = resolve(at >= 0 ? args[at + 1] : resolve(here, '../..'));

const COUNT_NAV_READS = () => {
  const state = { pending: 0, swaps: 0, reads: [] };
  globalThis.__routeSwap = state;
  const NAV = '[data-app-nav], [data-app-rail]';
  const note = (receiver, api) => {
    if (state.pending === 0) return;
    const element = receiver instanceof Element ? receiver : receiver?.startContainer?.parentElement;
    if (element?.closest?.(NAV)) state.reads.push(api);
  };
  const start = Document.prototype.startViewTransition;
  if (start) {
    Document.prototype.startViewTransition = function (arg) {
      const update = typeof arg === 'function' ? arg : arg?.update;
      const counted = update && (async (...rest) => {
        state.pending++;
        state.swaps++;
        try {
          return await update(...rest);
        } finally {
          state.pending--;
        }
      });
      return start.call(this, typeof arg === 'function' ? counted : arg ? { ...arg, update: counted } : arg);
    };
  }
  const getter = (proto, name) => {
    const own = Object.getOwnPropertyDescriptor(proto, name);
    if (!own?.get) return;
    Object.defineProperty(proto, name, { ...own, get() { note(this, name); return own.get.call(this); } });
  };
  const method = (proto, name) => {
    const own = proto[name];
    proto[name] = function (...rest) { note(this, name); return own.apply(this, rest); };
  };
  for (const name of ['offsetWidth', 'offsetHeight', 'offsetLeft', 'offsetTop', 'offsetParent']) getter(HTMLElement.prototype, name);
  for (const name of ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight', 'scrollTop', 'scrollLeft']) getter(Element.prototype, name);
  for (const name of ['getBoundingClientRect', 'getClientRects', 'getAnimations']) method(Element.prototype, name);
  method(Range.prototype, 'getBoundingClientRect');
  const style = globalThis.getComputedStyle;
  globalThis.getComputedStyle = function (element, ...rest) { note(element, 'getComputedStyle'); return style.call(this, element, ...rest); };
};

const DOORS = ['home', 'calendar', 'stats', 'settings'];
const browser = await launchChromium();
const app = await previewBuild(root);
const base = `http://localhost:${app.httpServer.address().port}`;
const failures = [];
try {
  for (const [width, height, shape] of [[390, 844, 'nav'], [1280, 800, 'rail']]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.addInitScript(COUNT_NAV_READS);
    await settlePage(page, base, '/', 'light');
    const go = async (door) => {
      await page.evaluate((selector) => document.querySelector(selector).click(), `[data-${shape}-item="${door}"]`);
      await page.waitForFunction(() => !document.documentElement.dataset.nav, null, { timeout: 10000 });
      await page.waitForTimeout(500);
    };
    for (const from of DOORS) {
      for (const to of DOORS) {
        if (from === to) continue;
        await go(from);
        await page.evaluate(() => { globalThis.__routeSwap.swaps = 0; globalThis.__routeSwap.reads = []; });
        await go(to);
        const { swaps, reads } = await page.evaluate(() => globalThis.__routeSwap);
        const line = `${width}x${height} ${from} -> ${to}: ${swaps} swap(s), ${reads.length} nav read(s) inside${reads.length ? ` (${[...new Set(reads)].join(', ')})` : ''}`;
        console.log(`${swaps === 1 && reads.length === 0 ? 'PASS' : 'FAIL'} ${line}`);
        if (swaps !== 1 || reads.length) failures.push(line);
      }
    }
    assert.deepEqual(errors, [], 'page errors');
    await page.close();
  }
} finally {
  await browser.close();
  await app.close();
}
assert.deepEqual(failures, [], 'the nav read layout inside a route swap');
console.log('PASS no route swap read the nav');
