/* Shared by the three browser-driven scripts (browser-tier/run.mjs,
   browser-tier/verify-build.mjs): the PASS/FAIL reporting and the Chromium launch, which
   used to be declared three times over, including three copies of the same hardcoded
   Chromium path (now resolved in chromium-path.mjs). Starting the actual server each script drives Chromium
   against stays with that script - a probe-page server, a built-app preview server and a
   real dev server are different enough not to share. `fillDate` joined the same way, once
   the walkthrough and a gallery script both needed it. `previewBuild` is the one exception
   to that: every probe that takes `--root` needs the same chdir, and twelve copies of it
   had already gone wrong. */
import { chromium, firefox, webkit } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { resolveChromiumPath } from './chromium-path.mjs';
import { serveBuild } from './serve-build.mjs';
import { SETTLE_PAGE_EXPRESSION } from './yank-sweep-core.mjs';

const NO_CRASH_REPORTER = ['--disable-crash-reporter', '--disable-breakpad'];

/** A screenshot of every open page, taken when a check fails, so a failed CI
    job leaves what the browser showed next to its log. Off unless
    ENGENDER_FAILURE_SCREENSHOTS names a directory, so a local run is
    untouched. Nothing is recorded while a check passes, which keeps timing
    probes undisturbed. Capped, because a probe can fail hundreds of checks.
    Closing a watched browser waits for the shots already started.
    @param {{ dir?: string, max?: number, script?: string }} options */
export function createFailureCapture({ dir, max = 6, script = basename(process.argv[1] ?? 'probe', '.mjs') } = {}) {
  /** @type {Set<{ contexts?: () => import('playwright-core').BrowserContext[], pages?: () => import('playwright-core').Page[], close: (...args: any[]) => Promise<void> }>} */
  const watched = new Set();
  /** @type {Promise<unknown>[]} */
  const pending = [];
  let taken = 0;
  /** @template {{ close: (...args: any[]) => Promise<void> }} T @param {T} target */
  const watch = (target) => {
    if (!dir) return target;
    const close = target.close.bind(target);
    target.close = async (...args) => { await Promise.allSettled(pending); return close(...args); };
    watched.add(target);
    return target;
  };
  /** @param {string} name */
  const capture = (name) => {
    if (!dir) return;
    const pages = [...watched].flatMap((t) => t.contexts ? t.contexts().flatMap((c) => c.pages()) : t.pages?.() ?? []);
    for (const page of pages.slice(0, 3)) {
      if (taken >= max) return;
      if (!taken) mkdirSync(dir, { recursive: true });
      taken++;
      const file = `${script}-${taken}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 50)}.png`;
      pending.push(page.screenshot({ path: join(dir, file), timeout: 5000 }).catch(() => {}));
    }
  };
  return { watch, capture };
}
const failureCapture = createFailureCapture({ dir: process.env.ENGENDER_FAILURE_SCREENSHOTS });

/** Launches headless Chromium. Set CHROMIUM_PATH to point at a different
    binary; without it the Debian path is used, then the Chromium that
    playwright-core installs (see chromium-path.mjs).

    The crash reporter is off in both launchers: system
    Chromium aborted at startup inside crash_reporter::InitializeCrashpad
    seven times on 2026-09-24, and each core dump raised a notification on
    the desktop. Neither flag touches rendering. A caller's own `args`
    are kept after them. */
/** Chromium puts its singleton socket under TMPDIR, and a Unix socket path stops at 108
    bytes, so a long TMPDIR kills it at launch with only "Target page, context or browser
    has been closed" on the first line (a 130-character TMPDIR turned 32 matrix rows into
    silent not-runs). This names the cause on the first line instead. */
/** @param {unknown} error
 * @returns {never} */
function explainLaunchFailure(error) {
  if (!/Socket path too long/.test(String(/** @type {Error} */ (error)?.message))) throw error;
  throw new Error(
    `Chromium could not start: TMPDIR (${tmpdir().length} characters) makes its socket path longer than ` +
    `a Unix socket allows. Point TMPDIR at a shorter directory. ${tmpdir()}`,
    { cause: error }
  );
}

/** @param {import('playwright-core').LaunchOptions} options */
export function launchChromium(options = {}) {
  return chromium.launch({
    executablePath: resolveChromiumPath(),
    headless: true,
    ...options,
    args: [...NO_CRASH_REPORTER, ...(options.args ?? [])],
  }).catch(explainLaunchFailure).then(failureCapture.watch);
}

/** Launches headless Chromium against a real profile directory and returns
    the context, for the checks a throwaway incognito context cannot answer:
Chromium calls an incognito profile uninstallable before it
    looks at anything else, and "restart the app" means a profile that was
    still there afterwards. The caller owns `userDataDir` and removes it. */
/** @param {string} userDataDir
 * @param {Parameters<typeof chromium.launchPersistentContext>[1]} options */
export function launchPersistentChromium(userDataDir, options = {}) {
  return chromium.launchPersistentContext(userDataDir, {
    executablePath: resolveChromiumPath(),
    headless: true,
    ...options,
    args: [...NO_CRASH_REPORTER, ...(options.args ?? [])],
  }).catch(explainLaunchFailure).then(failureCapture.watch);
}

/** Selects the runtime for capability checks without changing Chromium callers. */
export function browserEngine() {
  const engine = process.env.BROWSER_ENGINE ?? 'chromium';
  if (engine !== 'chromium' && engine !== 'firefox' && engine !== 'webkit') throw new Error(`Unknown browser engine: ${engine}`);
  return engine;
}

/** The page errors that count as the app's own. Playwright reports two things
    for WebKit that are not failures: the "ResizeObserver loop" event (Chromium
    raises it as often and never reports it), and, for a navigation a service
    worker answers while the context is offline, "TypeError: Load failed"
    followed by "Cannot load http://localhost:<port>/recovery.html." (the
    second arrives split after "http:", hence the match on the file name).
    Pass `offlineNavigation` only for a step that reloads offline on purpose.
    @param {string[]} messages @param {{ offlineNavigation?: boolean }} options */
export function appPageErrors(messages, { offlineNavigation = false } = {}) {
  if (browserEngine() !== 'webkit') return messages;
  return messages.filter(message => !message.startsWith('ResizeObserver loop')
    && !(offlineNavigation && (message === 'TypeError: Load failed' || /\/recovery\.html\.$/.test(message))));
}

/** @param {import('playwright-core').LaunchOptions} options */
export function launchBrowser(options = {}) {
  const engine = browserEngine();
  if (engine === 'chromium') return launchChromium(options);
  const executablePath = process.env[`${engine.toUpperCase()}_PATH`];
  return ({ firefox, webkit })[engine].launch({ headless: true, ...(executablePath ? { executablePath } : {}), ...options });
}

/** @param {string} userDataDir
 * @param {Parameters<typeof chromium.launchPersistentContext>[1]} options */
export function launchPersistentBrowser(userDataDir, options = {}) {
  const engine = browserEngine();
  if (engine === 'chromium') return launchPersistentChromium(userDataDir, options);
  const executablePath = process.env[`${engine.toUpperCase()}_PATH`];
  return ({ firefox, webkit })[engine].launchPersistentContext(userDataDir, {
    headless: true, ...(executablePath ? { executablePath } : {}), ...options
  });
}

/** Puts a date into a DatePicker the way a person types one: a tap on the
    field opens the picker, whose foot takes `yyyy-mm-dd` and "Use date".
    Waits for the picker to have gone, so the next step starts on the
    screen again. A date outside the field's bounds leaves the picker open
    with its field marked invalid, and this times out on the wait. */
/** @param {import('playwright-core').Page} page
 * @param {string} selector
 * @param {string} iso */
export async function fillDate(page, selector, iso) {
  await page.locator(selector).click();
  const picker = page.locator('[data-date-picker]');
  await picker.locator('[data-date-picker-entry]').fill(iso);
  await picker.locator('[data-date-picker-apply]').click();
  await picker.waitFor({ state: 'detached' });
}

/** WebKit's ephemeral runtime rejects OPFS on Linux. Capability checks use
    independent normal profiles there; private-mode behavior is checked separately. */
/** @param {import('playwright-core').Browser} browser
 * @param {import('playwright-core').BrowserContextOptions} options */
export async function newCapabilityContext(browser, options = {}) {
  if (browserEngine() !== 'webkit') return browser.newContext(options);
  const profile = await mkdtemp(join(tmpdir(), 'engender-webkit-capability-'));
  let context;
  try { context = await launchPersistentBrowser(profile, options); }
  catch (error) { await rm(profile, { recursive: true, force: true }); throw error; }
  context.on('close', () => { void rm(profile, { recursive: true, force: true }); });
  return context;
}

/** The `yyyy-mm-dd` a DatePicker field holds. The field itself shows the day written out
    ("3 Oct 2026"), so its `inputValue()` is what a person reads; the stored value rides on
    `data-date-value`. */
/** @param {import('playwright-core').Locator} locator */
export async function dateValue(locator) {
  return locator.getAttribute('data-date-value');
}

/** Any field's value as a guard compares it: a DatePicker's stored
    `yyyy-mm-dd`, every other field's own value. */
/** @param {import('playwright-core').Locator} locator */
export async function fieldValue(locator) {
  return (await locator.getAttribute('data-date-value')) ?? (await locator.inputValue());
}

/** fillDate's twin for a TimePicker: the picker's foot takes `HH:MM` and
    "Use time". */
/** @param {import('playwright-core').Page} page
 * @param {string} selector
 * @param {string} hhmm */
export async function fillTime(page, selector, hhmm) {
  await page.locator(selector).click();
  const picker = page.locator('[data-time-picker]');
  await picker.locator('[data-time-picker-entry]').fill(hhmm);
  await picker.locator('[data-time-picker-apply]').click();
  await picker.waitFor({ state: 'detached' });
}

/** Until the splash mark lets go of input and the screen is at rest. Until
    the mark starts to fade the app takes no pointer input, so a press or a
    wheel given at boot-ready lands on nothing. On the web the screen's
    arrivals play during that fade, so this also waits for every finite
    animation under the app root to end. */
/** @param {import('playwright-core').Page} page */
export async function untilSplashLets(page) {
  await page.waitForFunction(() => {
    const splash = document.documentElement.dataset.splash;
    if (splash !== undefined && splash !== 'leaving') return false;
    const root = document.querySelector('[data-app-root]');
    return !root?.getAnimations({ subtree: true }).some(
      (animation) => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity
    );
  }, null, { timeout: 30000 });
}

/** Hides the demo bar and waits for it to be there first. The layout loads
    the bar in a chunk of its own, so it can mount after boot is ready and
    after the splash lets go; a guard that asked whether it was visible and
    carried on when it was not kept the bar for the whole run. A dev or demo
    server always draws it, so this waits rather than asks. */
/** @param {import('playwright-core').Page} page */
export async function hideDemoBar(page) {
  await page.getByRole('button', { name: 'Hide this bar', exact: true }).click();
}

/** A new entry walks steps: how is
 *  today, what marked it, the body, then the note and the attachments, and a
 *  step with nothing to show is skipped. Walks forward through the steps
 *  until `selector` is in the page, then back from the last if it was not
 *  ahead. Each hop waits until the step it left has gone: both are in the
 *  page for the length of the change, so a handle for either is ambiguous
 *  until then. An entry that exists has no steps and is left as it is.
 *  @param {import('playwright-core').Page} page
 *  @param {string} selector */
export async function toEntryStepWith(page, selector) {
  await page.waitForSelector(`[data-entry-step], #ed-note, ${selector}`);
  if (!(await page.locator('[data-entry-step]').count())) return;
  for (const way of ['[data-entry-continue]', '[data-screen-back]']) {
    for (let hop = 0; hop < 6; hop++) {
      await page.waitForFunction(() => document.querySelectorAll('[data-entry-step]').length === 1);
      if (await page.locator(selector).count()) return;
      const control = page.locator(way).first();
      const at = await page.locator('[data-entry-step]').getAttribute('data-entry-step');
      // The last step's way on is still fading out as it arrives.
      if (!(await control.count()) || at === (way === '[data-screen-back]' ? 'today' : 'writing')) break;
      // The way on from the first step waits for a face.
      if (at === 'today' && way === '[data-entry-continue]' && !(await page.locator('[data-entry-step="today"] [data-mood][aria-checked="true"]').count())) {
        await page.locator('[data-entry-step="today"] [data-mood="3"]').click();
      }
      await control.click();
      await page.waitForFunction((was) => {
        const steps = document.querySelectorAll('[data-entry-step]');
        return steps.length === 1 && steps[0].getAttribute('data-entry-step') !== was;
      }, at);
    }
  }
  throw new Error(`no step of this new entry shows ${selector}`);
}

/** The note, on a new entry's last step or an existing entry's page.
 *  @param {import('playwright-core').Page} page */
export async function continueToTheRest(page) {
  await toEntryStepWith(page, '#ed-note');
  await page.waitForSelector('#ed-note');
}

/**
 * Navigate, wait for boot and leave setup if needed. Clear toasts, hide the
 * demo bar and apply the theme before taking measurements.
 * @param {import('playwright-core').Page} page
 * @param {string} base
 * @param {string} path
 * @param {string} theme
 */
export async function settlePage(page, base, path, theme) {
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  /* Attached, not visible: at a 200%-zoom width the demo bar wraps taller
     than the viewport and leaves the app no height at all until the settle
     below hides the bar, so waiting for it to be visible first never ends. */
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { state: 'attached', timeout: 30000 });
  if (await page.locator('[data-leave-setup]').count()) {
    await page.evaluate(() => /** @type {HTMLElement | null} */ (document.querySelector('[data-leave-setup]'))?.click());
    await page.waitForSelector('[data-home-hello]');
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
  }
  await untilSplashLets(page);
  /* Hide the demo bar without removing its first-run control. Setup
     scenes use that control to enter the flow. */
  await page.evaluate(SETTLE_PAGE_EXPRESSION(theme));
}

/** Choose a durable language through Settings before a locale fixture reloads.
 *  Paraglide's storage entry alone does not change SQLite's language choice.
 *  Works against source servers and locale-specific production builds.
 *  @param {import('playwright-core').Page} page
 *  @param {'en' | 'pl'} locale */
export async function setAppLanguage(page, locale) {
  const returnUrl = page.url();
  await page.goto(new URL('/settings', page.url()).href, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  await untilSplashLets(page);
  const current = await page.getAttribute('html', 'lang');
  const reloaded = current !== locale ? page.waitForEvent('load') : null;
  await page.locator(`[data-segmented="language"] [data-segment="${locale}"]`).click();
  if (reloaded) await reloaded;
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  await page.waitForFunction(({ locale, label }) =>
    document.documentElement.lang === locale &&
    document.querySelector('[data-segmented="language"] [aria-checked="true"]')?.textContent.includes(label),
    { locale, label: locale === 'pl' ? 'Polski' : 'English' });
  await page.goto(returnUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
}

/** Collect compositor frames while `fn` runs, via CDP Page.startScreencast.
 *  Shared between tests/tools/hydration-sweep.mjs and tests/guards/yank-sweep.mjs. */
/** @template T
 * @param {import('playwright-core').Page} page
 * @param {(frames: {data: string, at: number}[]) => Promise<T>} fn */
export async function screencast(page, fn) {
  const session = await page.context().newCDPSession(page);
  /** @type {{data: string, at: number}[]} */
  const frames = [];
  session.on('Page.screencastFrame', (ev) => {
    frames.push({ data: ev.data, at: /** @type {number} */ (ev.metadata.timestamp) * 1000 });
    session.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
  });
  await session.send('Page.enable');
  let failure;
  try {
    await session.send('Page.startScreencast', {
      format: 'png',
      maxWidth: 390,
      maxHeight: 844,
      everyNthFrame: 1
    });
    return await fn(frames);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    /** @type {unknown[]} */
    const cleanupErrors = [];
    await session.send('Page.stopScreencast').catch((error) => cleanupErrors.push(error));
    await session.detach().catch((error) => cleanupErrors.push(error));
    if (cleanupErrors.length) throw new AggregateError(
      [...(failure ? [failure] : []), ...cleanupErrors],
      [failure && String(failure), ...cleanupErrors.map((error) => 'screencast cleanup failed: ' + String(error))].filter(Boolean).join('; ')
    );
  }
}

/** Collects PASS/FAIL lines in the format all three scripts already
    printed, plus the closing summary line and failure count, and `block()`
 for a group of checks that has an expected roster: without
    one, a throw partway through a block silently abandons whatever checks
    were still to come, and a summary that only counts failures says
    nothing happened. */
export function createReporter() {
  let failures = 0;
  let checks = 0;
  /** @param {string} name */
  const ok = (name) => {
    checks++;
    console.log('PASS', name);
  };
  /** @param {string} name
   * @param {unknown} detail */
  const fail = (name, detail) => {
    checks++;
    failures++;
    const message = detail instanceof Error ? (detail.message ?? String(detail)) : detail;
    console.log('FAIL', name, '—', message);
    failureCapture.capture(name);
  };
  /* Sets the exit code itself. Six probes called finish() and ignored what
     it returned, so a run that printed FAILURE(S) still exited 0 and the
     guard runner recorded a pass (hosted run 37504870508). */
  /** @param {string} passMessage */
  const finish = (passMessage) => {
    console.log(failures ? `\n${failures} FAILURE(S)` : `\n${passMessage}`);
    if (failures) process.exitCode = 1;
    return failures;
  };

  /** Runs `fn`, which is expected to call `ok`/`fail` `expected` times
      between them. An exception inside `fn` is still reported once under
      `label`, exactly as an uninstrumented try/catch would - but whether it
      threw or just under-ran, a shortfall against `expected` is reported
      too, so a block that quietly ran fewer checks than it has cannot pass
      by omission. */
  /** @param {string} label
   * @param {number} expected
   * @param {() => unknown | Promise<unknown>} fn */
  const block = async (label, expected, fn) => {
    const before = checks;
    try {
      await fn();
    } catch (e) {
      fail(label, /** @type {{message?: unknown} | null | undefined} */ (e)?.message ?? String(e));
    }
    const ran = checks - before;
    if (ran < expected) {
      failures++;
      console.log('FAIL', label, `— ran ${ran} of ${expected} checks, the rest never ran`);
      failureCapture.capture(label);
    }
  };

  return { ok, fail, finish, block };
}

/** A server over the built app in `root`, serving build/index.html itself under the
    production headers (serve-build.mjs). It was vite preview until then, whose document had
    no CSP and no held module hints.

    It still changes into `root` first, as it did for vite preview, whose SvelteKit adapter
    read the built server from the working directory: a probe given `--root <other tree>`
    that reads relative paths afterwards keeps reading that tree. Resolve any output path
    the caller takes before calling it. Without `--root` the root is the checkout the probe
    runs in and the change is a no-op. */
/** @param {string} root */
export function previewBuild(root) {
  process.chdir(root);
  return serveBuild(root);
}
