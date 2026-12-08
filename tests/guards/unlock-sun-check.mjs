/* The gate's sun on the way into the app. An unlock that lands on Today or Settings
   holds the one sun still while the field opens around it. One that lands anywhere
   else has no sun under the gate's, so the gate's rings have to close on the opening's
   clock: held there, they were gone on the opening's first frame (lock audit W-01).
   Read off the rings' own view-transition pseudo elements on every frame of a real
   PIN unlock. */
import { createServer } from 'vite';
import { launchChromium, createReporter } from '../browser-harness.mjs';

const { ok, fail, finish } = createReporter();
const check = (name, pass, detail) => (pass ? ok(name) : fail(name, detail));

const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const origin = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

async function visibility(value) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
}
const pin = async () => { for (const digit of '1234') await page.locator(`[data-key="${digit}"]`).click(); };

/** Locks on `path`, unlocks, and returns the outer ring's state on every frame of the
    opening the browser drew (the blind has a group): whether the gate's ring has a group
    of its own, and its scale. */
async function unlock(path) {
  await page.goto(origin + path, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-gate-frame]');
  await pin();
  await page.waitForSelector('[data-gate-frame]', { state: 'detached' });
  await page.waitForTimeout(1200);
  await visibility('hidden');
  await page.waitForSelector('[data-applock]');
  await visibility('visible');
  await page.waitForSelector('[data-gate-frame][data-gate-sun]');
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const frames = (window.__sunFrames = []);
    const root = document.documentElement;
    const sample = () => {
      const drawn = (name) => !['', 'auto'].includes(getComputedStyle(root, `::view-transition-group(${name})`).height);
      frames.push({
        open: root.dataset.nav === 'open' && drawn('blind'),
        named: drawn('sun-a-0'),
        scale: getComputedStyle(root, '::view-transition-old(sun-a-0)').scale
      });
      if (frames.length < 120) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await pin();
  await page.waitForSelector('[data-applock]', { state: 'detached' });
  await page.waitForTimeout(1500);
  return (await page.evaluate(() => window.__sunFrames)).filter((frame) => frame.open);
}

try {
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  await page.evaluate(async () => {
    const { prefs } = await import('/src/lib/data/prefs/store.svelte.ts');
    prefs.lockAfter = 'immediately';
    const { prepareAccessModeChange } = await import('/src/lib/stores/boot.svelte.ts');
    await prepareAccessModeChange('pin', '1234', { title: 'x', subtitle: 'x', cancel: 'x' }, () => {})('demo');
  });

  for (const path of ['/', '/settings']) {
    const frames = await unlock(path);
    check(`${path}: the opening holds the gate's sun, so the field opens around one sun`,
      frames.length > 0 && frames.every((frame) => !frame.named), JSON.stringify(frames.slice(0, 6)));
  }
  for (const path of ['/calendar', '/stats']) {
    const frames = await unlock(path);
    const named = frames.filter((frame) => frame.named);
    const closing = named.map((frame) => Number(frame.scale)).filter((scale) => scale > 0.02 && scale < 0.98);
    check(`${path}: the gate's outer ring has its own group on every frame of the opening`,
      frames.length > 0 && named.length === frames.length, JSON.stringify(frames.slice(0, 6)));
    check(`${path}: the gate's outer ring closes over frames rather than in one`,
      closing.length >= 2, JSON.stringify(named.map((frame) => frame.scale)));
  }
  check('no page errors', errors.length === 0, errors.join('\n'));
} catch (error) {
  fail('the unlock flow ran', error?.stack ?? String(error));
} finally {
  await browser.close();
  await server.close();
}
finish('unlock-sun-check: every check passed');
