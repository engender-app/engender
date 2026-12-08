/* The unlock's opening, read off its view-transition pseudo elements on every frame of
   real PIN unlocks: the gate's sun, a disguised field's colour, reduced motion's single
   crossfade, and a lock that lands while the opening runs.

   The sun: an unlock that lands on Today or Settings holds the one sun still while the
   field opens around it. One that lands anywhere else has no sun under the gate's, so
   the gate's rings close on the opening's clock: held there, they were gone on its
   first frame.
   Disguise: the grey field turns into the flag's over frames, not in one.
   Reduced motion: one crossfade of the whole window, with nothing named in it.
   A lock inside the opening: the gate comes back from how far the opening had faded it. */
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

const setPref = (key, value) => page.evaluate(async ([key, value]) => {
  const { prefs } = await import('/src/lib/data/prefs/store.svelte.ts');
  prefs[key] = value;
}, [key, value]);

/** Opens `path` and locks there, leaving the gate settled. */
async function lockOn(path) {
  await page.goto(origin + path, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-gate-frame]');
  await pin();
  await page.waitForSelector('[data-gate-frame]', { state: 'detached' });
  await page.waitForTimeout(1200);
  await visibility('hidden');
  await page.waitForSelector('[data-applock]');
  await visibility('visible');
  await page.waitForTimeout(800);
}

/** Starts a per-frame sampler of what `read` returns, as `window.__frames`. */
const sample = (read) => page.evaluate((source) => {
  const read = new Function(`return (${source})()`);
  const frames = (window.__frames = []);
  const tick = () => {
    frames.push(read());
    if (frames.length < 120) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, read.toString());
const sampled = async () => {
  await page.waitForSelector('[data-applock]', { state: 'detached' });
  await page.waitForTimeout(1500);
  return page.evaluate(() => window.__frames);
};
/** A pseudo element's group exists, which is how a frame knows the transition is drawn. */
const DRAWN = `(name) => !['', 'auto'].includes(getComputedStyle(document.documentElement, '::view-transition-group(' + name + ')').height)`;
const between = (values) => values.filter((v) => v > 0.05 && v < 0.95).length;

/** Locks on `path`, unlocks, and returns the outer ring's state on every frame of the
    opening the browser drew (the blind has a group): whether the gate's ring has a group
    of its own, and its scale. */
async function unlock(path) {
  await lockOn(path);
  await page.waitForSelector('[data-gate-frame][data-gate-sun]');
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

/** Disguised: the incoming blind's opacity on every frame the blind is drawn. */
async function disguisedUnlock() {
  await setPref('disguise', true);
  await lockOn('/');
  await sample(new Function(`const drawn = ${DRAWN}; return drawn('blind')
    ? Number(getComputedStyle(document.documentElement, '::view-transition-new(blind)').opacity) : null;`));
  await pin();
  const frames = (await sampled()).filter((v) => v !== null);
  await setPref('disguise', false);
  return frames;
}

/** Reduced motion: per drawn frame, the root's new opacity and which other groups exist. */
async function reducedUnlock(path) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
  await lockOn(path);
  await sample(new Function(`const drawn = ${DRAWN}; if (!drawn('root')) return null;
    return { root: Number(getComputedStyle(document.documentElement, '::view-transition-new(root)').opacity),
      named: ['blind', 'field', 'screen', 'nav', 'status-strip', 'fp-b-0', 'sun-a-0'].filter(drawn) };`));
  await pin();
  const frames = (await sampled()).filter((v) => v !== null);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(300);
  return frames;
}

/** A lock 110ms into the opening: the gate page's opacity on every frame it is mounted. */
async function lockInOpening() {
  await lockOn('/');
  await pin();
  await page.waitForFunction(() => document.documentElement.dataset.nav === 'open');
  await page.waitForTimeout(110);
  await sample(() => {
    const el = document.querySelector('[data-gate-frame] .gate-page');
    return el ? Number(getComputedStyle(el).opacity) : null;
  });
  await visibility('hidden');
  await page.waitForTimeout(700);
  await visibility('visible');
  await page.waitForTimeout(400);
  return (await page.evaluate(() => window.__frames)).filter((v) => v !== null);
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
  {
    const frames = await disguisedUnlock();
    check("disguised: the field changes from the decoy's grey to the flag's over frames",
      between(frames) >= 4, JSON.stringify(frames));
  }
  for (const path of ['/', '/calendar']) {
    const frames = await reducedUnlock(path);
    check(`reduced motion ${path}: one crossfade of the whole window, nothing named in it`,
      frames.length > 0 && frames.every((f) => f.named.length === 0) && between(frames.map((f) => f.root)) >= 3,
      JSON.stringify(frames));
  }
  {
    const frames = await lockInOpening();
    const rises = frames.slice(1).map((v, i) => v - frames[i]);
    check('a lock inside the opening: the gate comes back from where it had faded to',
      frames.length > 0 && frames[0] < 0.9 && Math.max(...rises) <= 0.5 && frames.at(-1) === 1,
      JSON.stringify(frames.slice(0, 12)));
  }
  check('no page errors', errors.length === 0, errors.join('\n'));
} catch (error) {
  fail('the unlock flow ran', error?.stack ?? String(error));
} finally {
  await browser.close();
  await server.close();
}
finish('unlock-opening-check: every check passed');
