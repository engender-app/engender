import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { newCapabilityContext, launchBrowser } from '../browser-harness.mjs';
import { buildRequestHandler } from '../serve-build.mjs';
import { firstRun, JOURNAL_SECRET, unlock as coldUnlock } from '../browser-tier/built-flow.mjs';

/* Two tabs on one passphrase journal, lock after Immediately. Tab A locks and
   tab B unlocks, so A's unlock finds the journal open elsewhere. Once B is
   closed, A's own "Try opening again" must open the journal, with no reload.
   Run on a production build (npm run build), in Chromium or WebKit. */

const server = createServer(buildRequestHandler(process.cwd()));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://localhost:${server.address().port}`;
const browser = await launchBrowser();
const context = await newCapabilityContext(browser, { viewport: { width: 390, height: 844 } });
const errors = [];
try {
  const a = await context.newPage();
  a.on('pageerror', (error) => errors.push(error.message));
  /* What tab A writes while it cannot open the journal: any INSERT, UPDATE or
     DELETE its workers are asked to run after the lock. */
  await a.addInitScript(() => {
    window.writesAfterLock = [];
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      postMessage(message, ...rest) {
        if (window.lockedForProbe && message?.op === 'run' && /^\s*(INSERT|UPDATE|DELETE)\b/i.test(message.args?.sql ?? '')) {
          window.writesAfterLock.push(message.args.sql.slice(0, 60));
        }
        return super.postMessage(message, ...rest);
      }
    };
  });
  await firstRun(a, base);
  await a.evaluate(async () => {
    const link = document.createElement('a');
    link.href = '/settings/access-mode';
    document.body.append(link); link.click(); link.remove();
  });
  await a.locator('[data-lock-after-choice="immediately"]').click();
  await a.locator('[data-lock-after-choice="immediately"][aria-checked="true"]').waitFor();
  await a.waitForTimeout(300);
  await a.evaluate(() => { window.lockedForProbe = true; });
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
  /* WebKit's pool refuses with InvalidStateError, which the failure screen files
     under another kind than Chromium's NoModificationAllowedError. */
  const failure = a.locator('[data-boot-failure]');
  await failure.waitFor({ timeout: 30000 });
  console.log('PASS A shows the journal failing to open while B holds it:', await failure.getAttribute('data-boot-failure'));

  await a.locator('[data-retry-boot]').click();
  await a.waitForTimeout(3000);
  assert.equal(await failure.count(), 1, 'a retry while B is open still shows the failure');
  assert.deepEqual(await a.evaluate(() => window.writesAfterLock), [], 'A writes nothing while B holds the journal');
  console.log('PASS a retry while B is still open keeps the failure up and A writes nothing');

  await b.close();
  await a.waitForTimeout(500);
  await a.locator('[data-retry-boot]').click();
  await a.locator('[data-app-root][data-boot="ready"]').waitFor({ timeout: 30000 });
  await a.locator('[data-boot-failure]').waitFor({ state: 'detached', timeout: 30000 });
  await a.locator('[data-applock]').waitFor({ state: 'detached', timeout: 30000 });
  console.log('PASS the first Try opening again after B closed opens the journal without a reload');

  assert.deepEqual(errors, []);
} finally {
  await context.close();
  await browser.close();
  await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
}
