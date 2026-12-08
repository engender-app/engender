import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { newCapabilityContext, launchBrowser } from '../browser-harness.mjs';
import { buildRequestHandler } from '../serve-build.mjs';
import { firstRun, JOURNAL_SECRET, unlock as coldUnlock } from '../browser-tier/built-flow.mjs';

/* Two tabs on one passphrase journal, lock after Immediately. Tab A locks and
   tab B unlocks, so A's unlock finds the journal open elsewhere. "Try opening
   again" never opens the journal on its own, in A or after B is closed: it
   returns to the passphrase gate, and typing the passphrase there opens the
   journal without a reload. Run on a production build (npm run build), in
   Chromium or WebKit. */

const server = createServer(buildRequestHandler(process.cwd()));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://localhost:${server.address().port}`;
const browser = await launchBrowser();
const context = await newCapabilityContext(browser, { viewport: { width: 390, height: 844 } });
const errors = [];
try {
  const a = await context.newPage();
  a.on('pageerror', (error) => errors.push(error.message));
  /* What tab A writes to its database while armed: any statement that changes
     a row or a transaction, through run or exec, except the
     probe of the engine's own temp tables. */
  await a.addInitScript(() => {
    window.writes = [];
    window.armed = false;
    const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|BEGIN|COMMIT)\b(?![^;]*\btemp\.)/i;
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      postMessage(message, ...rest) {
        if (window.armed && (message?.op === 'run' || message?.op === 'exec') && WRITE.test(message.args?.sql ?? '')) {
          window.writes.push(message.args.sql.slice(0, 60));
        }
        return super.postMessage(message, ...rest);
      }
    };
  });
  await firstRun(a, base);
  await a.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/settings/access-mode';
    document.body.append(link); link.click(); link.remove();
  });
  const choose = (value) => a.locator(`[data-lock-after-choice="${value}"]`).click();
  const writeCount = () => a.evaluate(() => window.writes.length);

  // Control: with the probe armed, a real preference write is recorded.
  await a.evaluate(() => { window.armed = true; });
  await choose('five-minutes');
  await a.waitForFunction(() => window.writes.length > 0);
  console.log('PASS the write probe records a real preference write');
  await choose('immediately');
  await a.locator('[data-lock-after-choice="immediately"][aria-checked="true"]').waitFor();
  const settled = await writeCount();
  await a.waitForFunction((n) => window.writes.length > n, settled - 1);
  await a.evaluate(() => { window.writes.length = 0; });

  const visibility = (value) => a.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    Object.defineProperty(document, 'hidden', { value: value === 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await visibility('hidden');
  await a.locator('[data-applock]').waitFor();

  const b = await context.newPage();
  await b.goto(base);
  await coldUnlock(b);

  await visibility('visible');
  await a.locator('#session-passphrase').fill(JOURNAL_SECRET);
  await a.locator('[data-session-submit]').click();
  /* WebKit's pool refuses with InvalidStateError, which the failure screen
     files under another kind than Chromium's NoModificationAllowedError. */
  const failure = a.locator('[data-boot-failure]');
  await failure.waitFor({ timeout: 30000 });
  console.log('PASS A shows the journal failing to open while B holds it:', await failure.getAttribute('data-boot-failure'));

  const retryToGate = async () => {
    await a.locator('[data-retry-boot]').click();
    await a.locator('#journal-passphrase').waitFor({ timeout: 30000 });
    assert.equal(await a.locator('[data-app-root][data-boot="ready"]').count(), 0, 'Try opening again opens nothing without the passphrase');
  };
  await retryToGate();
  console.log('PASS Try opening again returns to the passphrase gate and opens nothing');

  // B still open: the passphrase opens nothing and A writes nothing.
  await a.locator('#journal-passphrase').fill(JOURNAL_SECRET);
  await a.locator('[data-passphrase-submit]').click();
  await failure.waitFor({ timeout: 30000 });
  assert.deepEqual(await a.evaluate(() => window.writes), [], 'A writes nothing while B holds the journal');
  console.log('PASS the passphrase while B is open fails again and A writes nothing');

  await b.close();
  await retryToGate();
  await coldUnlock(a);
  await a.locator('[data-boot-failure]').waitFor({ state: 'detached' });
  console.log('PASS after B closed, Try opening again and the passphrase open the journal without a reload');
  assert.deepEqual(errors, []);
} finally {
  await context.close();
  await browser.close();
  await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
}
