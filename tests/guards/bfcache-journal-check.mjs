import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { continueToTheRest, newCapabilityContext, launchBrowser, browserEngine } from '../browser-harness.mjs';
import { buildRequestHandler } from '../serve-build.mjs';
import { classifyBfcacheConsoleErrors } from '../browser-tier/bfcache-error-policy.mjs';
import { firstRun, JOURNAL_SECRET, unlock as coldUnlock } from '../browser-tier/built-flow.mjs';
import { INIT_HIDE_DEMO_SCRIPT } from '../yank-sweep-core.mjs';

const server = createServer(buildRequestHandler(process.cwd()));
// An external document stays outside the app service worker's SPA fallback.
const awayServer = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html', 'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp' });
  res.end('<!doctype html><html lang="en"><title>Away</title><body>Away</body></html>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
await new Promise((resolve) => awayServer.listen(0, '127.0.0.1', resolve));
const production = process.env.BFCACHE_BUILD_MODE === 'production';
const secret = production ? JOURNAL_SECRET : 'demo';
const base = `http://localhost:${server.address().port}`;
const away = `http://localhost:${awayServer.address().port}/leave`;
// Playwright disables BFCache by default, even when Chromium supports it.
const browser = await launchBrowser(browserEngine() === 'chromium' ? { ignoreDefaultArgs: ['--disable-back-forward-cache'] } : {});
const context = await newCapabilityContext(browser, { viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const errors = [];
const consoleErrors = [];
const databaseEvents = [];
let eventIndex = 0;
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') {
    consoleErrors.push({ index: ++eventIndex, text: message.text(), source: message.location().url });
    console.error('RAW BROWSER ERROR', message.text());
  } else if (message.text().startsWith('BFCache database event ')) {
    const event = JSON.parse(message.text().slice('BFCache database event '.length));
    databaseEvents.push({ ...event, index: ++eventIndex });
    console.log('DATABASE RESPONSE', JSON.stringify(event));
  }
});
if (browserEngine() === 'chromium') {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  cdp.on('Page.backForwardCacheNotUsed', (event) => console.error('BFCache not used', JSON.stringify(event)));
}
await page.addInitScript(INIT_HIDE_DEMO_SCRIPT);
await page.addInitScript(() => {
  window.historyProof = { token: crypto.randomUUID(), events: [], workers: [], clockOffset: 0 };
  const now = Date.now.bind(Date);
  Date.now = () => now() + window.historyProof.clockOffset;
  for (const type of ['pagehide', 'pageshow']) window.addEventListener(type, (event) => {
    window.historyProof.events.push([type, event.persisted]);
  });
  // Per-frame look at the app root for 1.5 s after each restore: how it comes back, and which
  // CSS entrances actually played (past their first frame) while it did.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    const samples = window.historyProof.returnSamples = [];
    const played = window.historyProof.returnPlayed = new Set();
    const end = performance.now() + 1500;
    window.historyProof.returnT0 = performance.now();
    const frame = () => {
      const root = document.querySelector('[data-app-root]');
      if (root) for (const animation of root.getAnimations({ subtree: true })) {
        const target = animation.effect?.target;
        if (animation.constructor.name === 'CSSAnimation' && animation.playState === 'running' && target !== root && !target?.closest('dialog, [role="dialog"], [data-sheet], [aria-live]') &&
          animation.effect.getComputedTiming().iterations !== Infinity && Number(animation.currentTime) > 20) played.add(animation.animationName + '@' + Math.round(window.historyProof.returnT0 ? performance.now() - window.historyProof.returnT0 : 0) + ':' + Math.round(Number(animation.currentTime)));
      }
      samples.push({ opacity: root ? Number(getComputedStyle(root).opacity) : 1 });
      if (performance.now() < end) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const NativeWorker = Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.requests = new Map();
      this.workerId = crypto.randomUUID();
      this.source = new URL(String(args[0]), location.href).href;
      window.historyProof.workers.push(this);
      this.addEventListener('message', event => {
        const request = this.requests.get(event.data.id);
        this.requests.delete(event.data.id);
        if (!request || !['attach', 'open'].includes(request.op)) return;
        if (event.data.ok === false || request.op === 'open') {
          console.info('BFCache database event ' + JSON.stringify({
            type: event.data.ok ? 'open' : 'failure', op: request.op, id: event.data.id,
            worker: this.workerId, source: this.source, token: window.historyProof.token,
            path: request.args.path, ...(event.data.ok ? {} : { error: event.data.error })
          }));
        }
      });
    }
    terminate() {
      this.retired = true;
      console.info('BFCache database event ' + JSON.stringify({ type: 'retired',
        worker: this.workerId, source: this.source, token: window.historyProof.token }));
      return super.terminate();
    }
    postMessage(message, ...args) {
      this.requests.set(message.id, message);
      if (['attach', 'open'].includes(message.op)) {
        console.info('BFCache database event ' + JSON.stringify({ type: 'request',
          op: message.op, id: message.id, path: message.args.path,
          worker: this.workerId, source: this.source, token: window.historyProof.token }));
      }
      if (message.op === 'open') window.historyProof.databasePath = message.args.path;
      if (window.holdReopen && message.op === 'query' && message.args.sql === 'SELECT key, value FROM pref') {
        window.holdReopen = false;
        const receive = this.onmessage;
        this.onmessage = (event) => {
          if (event.data.id !== message.id) return receive.call(this, event);
          this.onmessage = receive;
          window.reopenHeld = true;
          window.releaseReopen = () => receive.call(this, event);
        };
      }
      if (window.holdSave && message.op === 'run' && /^\s*INSERT INTO entry\b/.test(message.args.sql)) {
        window.holdSave = false;
        const receive = this.onmessage;
        this.onmessage = (event) => {
          if (event.data.id !== message.id) return receive.call(this, event);
          this.onmessage = receive;
          window.saveHeld = true;
          window.releaseSave = () => receive.call(this, event);
        };
      }
      return super.postMessage(message, ...args);
    }
  };
});
async function clientRoute(path) {
  await page.evaluate((path) => {
    const link = document.createElement('a');
    link.href = path; document.body.append(link); link.click(); link.remove();
  }, path);
  await page.waitForFunction((path) => location.pathname === path.split('?')[0], path);
}
async function ready() {
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  // The editor is a step with no tab bar, so a retained editor is ready on its own handles.
  // Whichever is visible: the calendar tab stays in the document, hidden, while the editor is up,
  // and a plain selector list waits on that first match alone.
  await page.locator('[data-nav-item="calendar"]:visible, [data-entry-step]:visible, #ed-note:visible').first().waitFor({ timeout: 15000 });
  databaseEvents.push({ type: 'ready', ...await page.evaluate(() => ({ path: window.historyProof.databasePath, token: window.historyProof.token })), index: ++eventIndex });
}
async function calendar() {
  await clientRoute('/calendar');
  await page.waitForSelector('[data-nav-item="calendar"][aria-current="page"]');
  await page.locator('[data-cal-month-body]').waitFor();
  await page.waitForTimeout(250);
  assert.equal(await page.getByText("Couldn't read your journal", { exact: true }).count(), 0);
}
async function timing(value) {
  await clientRoute('/settings/access-mode');
  await page.locator(`[data-lock-after-choice="${value}"]`).click();
  await page.locator(`[data-lock-after-choice="${value}"][aria-checked="true"]`).waitFor();
  // Preference writes are asynchronous. Finish them before document navigation.
  await page.waitForTimeout(300);
  await calendar();
}
async function restore({ forward = false, elapsed = 0 } = {}) {
  if (forward) {
    const url = page.url();
    await page.goto(away);
    await page.goto(url);
    if (production) await coldUnlock(page);
    await ready();
  }
  const before = await page.evaluate(() => ({ token: window.historyProof.token,
    shows: window.historyProof.events.filter(([type, persisted]) => type === 'pageshow' && persisted).length }));
  if (elapsed) await page.evaluate((elapsed) => {
    window.addEventListener('pagehide', () => { window.historyProof.clockOffset += elapsed; }, { once: true });
  }, elapsed);
  if (forward) {
    await page.goBack({ waitUntil: 'commit' });
    await page.goForward({ waitUntil: 'commit' });
  } else {
    await page.goto(away);
    await page.goBack({ waitUntil: 'commit' });
  }
  try {
    await page.waitForFunction((before) => window.historyProof?.token === before.token &&
      window.historyProof.events.filter(([type, persisted]) => type === 'pageshow' && persisted).length > before.shows,
    before, { timeout: 10000 });
  } catch (error) {
    console.error('BFCACHE NOT RESTORED', JSON.stringify({ before,
      after: await page.evaluate(() => ({ token: window.historyProof?.token, events: window.historyProof?.events })) }));
    throw error;
  }
  const proof = await page.evaluate(() => ({ token: window.historyProof.token, events: window.historyProof.events }));
  assert.ok(proof.events.some(([type, persisted]) => type === 'pagehide' && persisted));
  console.log('PASS actual BFCache restoration', JSON.stringify(proof));
}
/* A return arrives once, as a single fade of the root: no frame steps its opacity by more than
   0.6, and no screen plays a CSS entrance of its own (before, during or after the fade).
   Reduced motion keeps the fade over --dur-crossfade, so the same holds there. */
async function assertQuietReturn(kind) {
  await page.waitForTimeout(1600);
  const { samples, played } = await page.evaluate(() => ({ samples: window.historyProof.returnSamples, played: [...window.historyProof.returnPlayed] }));
  assert.ok(samples.length > 30, 'the return was sampled');
  let step = 0;
  for (let i = 1; i < samples.length; i++) step = Math.max(step, Math.abs(samples[i].opacity - samples[i - 1].opacity));
  const half = samples.filter((sample) => sample.opacity > 0.05 && sample.opacity < 0.95).length;
  assert.ok(step <= 0.6, `the app fades back in instead of cutting in (largest opacity step ${step.toFixed(2)})`);
  assert.ok(half >= 3, `the fade is drawn (${half} half-faded frames)`);
  assert.deepEqual(played, [], 'no screen plays its entrance over the restored app');
  console.log(`PASS ${kind} return replays nothing`, JSON.stringify({ step: +step.toFixed(2), half, played: played.length }));
}
async function unlock() {
  await page.locator('[data-applock]').waitFor();
  assert.equal(await page.locator('[data-nav-item]').count(), 0, 'locked journal has no route chrome');
  await page.locator('#session-passphrase').fill(secret);
  await page.locator('[data-session-submit]').click();
  await page.locator('[data-applock]').waitFor({ state: 'detached' });
  await ready();
}
try {
  if (production) {
    await firstRun(page, base);
    await clientRoute('/entry/new/2026-10-04?seedMood=4');
    await continueToTheRest(page);
    await page.locator('#ed-note').fill('BFCache production baseline');
    await page.locator('[data-save]').click();
    await page.waitForFunction(() => !location.pathname.startsWith('/entry/new/'));
  } else {
    await page.goto(base);
  }
  await ready();
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  await timing('restart');
  await page.evaluate(() => { window.holdReopen = true; });
  await restore();
  await page.waitForFunction(() => window.reopenHeld === true);
  assert.equal(await page.locator('[data-nav-item]').count(), 0, 'recovery has not published route access');
  // Leave while the private reopen is held, then return through real BFCache again.
  // The cancelled reply arrives only after the newer return opens its own worker.
  await restore();
  await ready();
  await page.evaluate(() => window.releaseReopen());
  await calendar();
  assert.equal(await page.evaluate(() => window.historyProof.workers.filter(worker => !worker.retired).length), 1);
  console.log('PASS repeated actual restoration during held reopen keeps the next retained key and worker');
  // Write through the restored application's UI, then read through normal reload.
  const note = `BFCache saved note ${Date.now()}`;
  await clientRoute('/entry/new/2026-10-05?seedMood=4');
  await continueToTheRest(page);
  await page.locator('#ed-note').fill(note);
  /* Leave the field before the page goes into the cache. A focused text field can
     send its input state after the page is frozen, and Chromium then evicts it
     ("Circumstantial / IgnoreEventAndEvict"): about 1 run in 3 locally, and both
     attempts of CI trial run 50237762356. The field has no blur handler, so the
     note stays an unsaved draft. */
  await page.locator('#ed-note').blur();
  await page.evaluate(() => { window.holdReopen = true; window.reopenHeld = false; });
  await restore();
  await page.waitForFunction(() => window.reopenHeld === true);
  assert.equal(await page.locator('#ed-note').count(), 1, 'retained editor remains mounted');
  assert.equal(await page.locator('#ed-note').isVisible(), false, 'retained editor is hidden during recovery');
  await page.evaluate(() => window.releaseReopen());
  await ready();
  assert.equal(await page.locator('#ed-note').inputValue(), note, 'unsaved note survives actual BFCache restoration');
  console.log('PASS unsaved editor note survives actual restoration');
  // Hold the real INSERT acknowledgement inside the admitted save transaction.
  // Navigation must drain it, then commit before retiring the old worker.
  await page.evaluate(() => { window.holdSave = true; });
  await page.locator('[data-save]').click();
  await page.waitForFunction(() => window.saveHeld === true);
  await restore();
  assert.equal(await page.locator('[data-nav-item]').count(), 0, 'admitted save is still draining behind recovery');
  await page.evaluate(() => window.releaseSave());
  await ready();
  await page.waitForFunction(() => !location.pathname.startsWith('/entry/new/'));
  await clientRoute('/day/2026-10-05');
  await page.getByText(note, { exact: true }).first().waitFor();
  await page.reload();
  if (production) await coldUnlock(page);
  await ready();
  await page.getByText(note, { exact: true }).first().waitFor();
  console.log('PASS restored read and saved change survive normal reload');
  console.log('PASS admitted save commits across actual BFCache navigation and survives reload');
  await calendar();
  for (let cycle = 0; cycle < 2; cycle++) {
    await restore(); await ready(); await calendar();
    // Move to an older non-journal document, then restore this journal Forward.
    await restore({ forward: true }); await ready(); await calendar();
    const workers = await page.evaluate(() => window.historyProof.workers.filter((worker) => !worker.retired).length);
    assert.equal(workers, 1, 'only current database worker remains');
    await page.reload(); if (production) await coldUnlock(page); await ready(); await calendar();
  }
  await timing('one-minute');
  await restore(); await ready(); await assertQuietReturn('fade'); await calendar();
  await restore({ elapsed: 61_000 }); await assertQuietReturn('fade'); await unlock(); await calendar();
  console.log('PASS real navigation respects timed lock; elapsed clock advanced at real pagehide');
  // Reduced motion: the same return is a clean cut.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await restore(); await ready(); await assertQuietReturn('reduced-motion'); await calendar();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await timing('five-minutes');
  await restore({ elapsed: 61_000 }); await ready(); await calendar();
  await restore({ elapsed: 301_000 }); await unlock(); await calendar();
  console.log('PASS five-minute policy uses its own elapsed threshold');
  await timing('immediately');
  await restore(); await unlock(); await calendar();
  console.log('PASS immediate authentication required after actual restoration');
  await clientRoute('/settings/access-mode');
  await page.locator('[data-access-modes] [data-list-row="device-bound"]').click();
  await page.locator('[data-access-submit]').click();
  await page.locator('#current-protection-secret').fill(secret);
  await page.locator('[data-confirm-current-protection]').click();
  await page.locator('[data-access-submit]').waitFor({ state: 'detached' });
  await calendar();
  await restore(); await ready(); await calendar();
  assert.equal(await page.locator('[data-applock]').count(), 0);
  console.log('PASS web device-bound mode restores without inventing authentication');
  // A final write and normal reload must follow any transient open conflict.
  const finalNote = `BFCache final readback ${Date.now()}`;
  await clientRoute('/entry/new/2026-10-06?seedMood=4');
  await continueToTheRest(page);
  await page.locator('#ed-note').fill(finalNote);
  await page.locator('[data-save]').click();
  await page.waitForFunction(() => !location.pathname.startsWith('/entry/new/'));
  await clientRoute('/day/2026-10-06');
  await page.getByText(finalNote, { exact: true }).first().waitFor();
  await page.reload(); await ready();
  await page.getByText(finalNote, { exact: true }).first().waitFor();
  databaseEvents.push({ type: 'durable', path: await page.evaluate(() => window.historyProof.databasePath), index: ++eventIndex });
  const classified = classifyBfcacheConsoleErrors(consoleErrors, databaseEvents);
  console.log('HANDLED DATABASE RETRIES', JSON.stringify(classified.handled));
  assert.deepEqual(classified.unmatched, [], 'every console error requires matching driver recovery and durable readback');
  assert.deepEqual(errors, []);
} finally {
  if (errors.length) console.error('Browser errors', errors);
  await context.close();
  await browser.close();
  await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  await new Promise((resolve) => { awayServer.closeAllConnections(); awayServer.close(resolve); });
}
