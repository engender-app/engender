import assert from 'node:assert/strict';
import { gotoFixture } from './update-handover/navigation.mjs';
import { READY_LIMIT_MS, waitForFixture } from './update-handover/readiness.mjs';
import { createServer } from 'vite';
import { newCapabilityContext, launchBrowser, createReporter, appPageErrors } from './browser-harness.mjs';

const server = await createServer({ configFile: 'tests/update-handover/vite.config.ts', server: { port: 0 } });
await server.listen();
const base = `http://localhost:${server.httpServer.address().port}`;
const browser = await launchBrowser();
const { block, ok, finish } = createReporter();
async function releaseActivation(page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.waiting?.postMessage('fixture:release-activation');
  });
}

try {
  await block('fixture readiness waits for SQLite boot', 2, async () => {
    const context = await newCapabilityContext(browser);
    const page = await context.newPage();
    page.setDefaultTimeout(100);
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await context.route(/\/mc-worker\.ts(?:\?|$)/, async route => {
      await held;
      await route.continue();
    });
    try {
      const workerRequested = page.waitForRequest(/\/mc-worker\.ts(?:\?|$)/, { timeout: READY_LIMIT_MS });
      await page.goto(base, { waitUntil: 'commit', timeout: READY_LIMIT_MS });
      await workerRequested;
      await assert.rejects(page.waitForSelector('body[data-ready="true"]'), { name: 'TimeoutError' });
      await assert.rejects(waitForFixture(page, 'handover', 100), { name: 'TimeoutError' });
      ok('held SQLite boot stays unready and readiness keeps a finite ceiling');
      const ready = waitForFixture(page, 'handover');
      release();
      await ready;
      assert.equal((await page.evaluate(() => window.handover.state())).busy, false);
      ok('released SQLite boot reaches the fixture API beyond the incidental page timeout');
    } finally {
      release();
      await context.close();
    }
  });
  for (const mode of ['waiting', 'installing', 'offline-waiting']) {
    await block(`cold schema refusal: ${mode}`, mode === 'installing' ? 5 : 4, async () => {
      const context = await newCapabilityContext(browser);
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await gotoFixture(page, `${base}/recovery.html?seed`, 'recoverySeed');
        // Retain an old controlled client so navigation cannot activate the waiting worker.
        const keeper = await context.newPage();
        await keeper.goto(`${base}/client.html`);
        await keeper.waitForFunction(() => navigator.serviceWorker.controller !== null);
        if (mode === 'installing') await page.request.get(`${base}/recovery-bump-held`);
        else await page.evaluate(() => window.recoverySeed.offer());
        await gotoFixture(page, `${base}/recovery.html`, 'recovery');
        await page.waitForSelector('[data-schema-too-new]');
        const before = await page.evaluate(() => window.recovery.state());
        assert.equal(before.status, 'schema-too-new');
        assert.equal(before.statuses.includes('ready'), false);
        assert.equal(before.statuses.includes('needs-setup'), false);
        assert.equal(before.registerCalls, 0);
        assert.equal(before.updateReady, false);
        assert.equal(before.waiting, mode !== 'installing');
        assert.equal(before.journalReads, 0);
        ok(`${mode}: cold refusal leaves registration unwatched and journal unread`);
        if (mode === 'offline-waiting') await context.setOffline(true);
        const refusalURL = page.url();
        const reloaded = mode === 'offline-waiting'
          ? page.waitForEvent('request', { predicate: request => request.isNavigationRequest() && request.frame() === page.mainFrame() && request.url() === refusalURL, timeout: 10000 })
          : page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame(), timeout: 10000 });
        await page.locator('[data-look-for-newer]').click();
        if (mode === 'installing') {
          await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.installing?.state === 'installing');
          assert.equal(await page.locator('[data-look-for-newer]').isDisabled(), true);
          assert.equal(await page.locator('[data-nothing-newer]').count(), 0);
          ok('installing: recovery waits for the real worker install');
          await page.request.get(`${base}/recovery-install-release`);
        }
        const navigation = await reloaded;
        if (mode === 'offline-waiting') {
          console.log('AUTOMATIC OFFLINE RELOAD REQUEST', navigation.url());
          await context.setOffline(false);
          await gotoFixture(page, `${base}/recovery.html`, 'recovery');
        }
        await waitForFixture(page, 'recovery');
        const checkpoint = await page.evaluate(() => window.recovery.checkpoint());
        assert.equal(checkpoint.registerCalls, 1);
        assert.equal(checkpoint.takeovers, 1);
        ok(`${mode}: explicit recovery acquires registration and real worker takes over`);
        assert.equal(checkpoint.status, 'schema-too-new');
        assert.equal(checkpoint.journalReads, 0);
        ok(mode === 'offline-waiting'
          ? 'offline-waiting: automatic reload requested offline; recovered page leaves journal unread'
          : `${mode}: handover reloads without reading incompatible journal`);
        const fixture = await page.evaluate(() => window.recovery.inspectFixture());
        assert.equal(fixture.version, fixture.latest + 1);
        assert.deepEqual(fixture.rows, [{ note: 'Future journal content' }]);
        assert.deepEqual(appPageErrors(errors, { offlineNavigation: mode === 'offline-waiting' }), []);
        ok(`${mode}: future schema and encrypted fixture content remain unchanged`);
      } finally {
        await context.setOffline(false);
        await page.request.get(`${base}/recovery-install-release`).catch(() => {});
        await context.close();
      }
    });
  }
  await block('cold schema recovery remains usable after offline and unavailable release', 4, async () => {
    const context = await newCapabilityContext(browser);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    try {
      await gotoFixture(page, `${base}/recovery.html?seed`, 'recoverySeed');
      await gotoFixture(page, `${base}/recovery.html`, 'recovery');
      await page.waitForSelector('[data-schema-too-new]');
      await context.setOffline(true);
      await page.locator('[data-look-for-newer]').click();
      await page.waitForSelector('[data-update-check-failed]', { state: 'attached' }).catch(async error => {
        console.error('Offline gate evidence:', await page.locator('#recovery').textContent(),
          await page.evaluate(() => window.recovery.state()));
        throw error;
      });
      assert.equal(await page.locator('[data-look-for-newer]').isEnabled(), true);
      assert.equal((await page.evaluate(() => window.recovery.state())).journalReads, 0);
      ok('offline check reports failure and releases the recovery action');
      await context.setOffline(false);
      await page.locator('[data-look-for-newer]').click();
      await page.waitForSelector('[data-nothing-newer]');
      assert.equal(await page.locator('[data-look-for-newer]').isEnabled(), true);
      ok('online check with no release reports nothing newer and remains usable');
      await page.request.get(`${base}/recovery-bump`);
      const reloaded = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() });
      await page.locator('[data-look-for-newer]').click();
      await reloaded;
      await waitForFixture(page, 'recovery');
      const checkpoint = await page.evaluate(() => window.recovery.checkpoint());
      assert.equal(checkpoint.takeovers, 1);
      assert.equal(checkpoint.journalReads, 0);
      ok('later recovery retry installs and takes over without opening the journal');
      const fixture = await page.evaluate(() => window.recovery.inspectFixture());
      assert.equal(fixture.version, fixture.latest + 1);
      assert.deepEqual(fixture.rows, [{ note: 'Future journal content' }]);
      ok('failed and successful checks preserve future journal content');
    } finally {
      await context.setOffline(false);
      await context.close();
    }
  });
  for (const ordering of ['takeover', 'timeout']) {
    for (const fails of [false, true]) {
      const label = `${ordering}: ${fails ? 'failure recovery' : 'saved entry survives reload'}`;
      await block(label, fails ? 6 : 5, async () => {
        const context = await newCapabilityContext(browser);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error('Probe error:', error.message); });
        try {
          await gotoFixture(page, base, 'handover');
          await page.request.get(`${base}/bump`);
          await page.evaluate(() => window.handover.offer());
          await page.evaluate(() => window.handover.apply());
          await page.evaluate(fails => window.handover.hold(fails), fails);
          await page.locator('#draft').fill('Handover entry');
          await page.locator('#save').click();
          await page.waitForSelector('body[data-write-held="true"]');
          if (ordering === 'takeover') {
            await releaseActivation(page);
            await page.waitForFunction(() => window.handover.state().takeovers === 1);
          } else {
            await page.waitForTimeout(5200);
            assert.equal((await page.evaluate(() => window.handover.state())).takeovers, 0);
          }
          assert.equal((await page.evaluate(() => window.handover.state())).reloads, 0);
          assert.equal((await page.evaluate(() => window.handover.state())).busy, true);
          ok(`${label}: reload remains outside held public write`);

          const reloaded = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() });
          if (fails) {
            await page.evaluate(() => window.handover.finish());
            assert.equal(await page.evaluate(() => window.handover.applied()), false);
            const state = await page.evaluate(() => window.handover.state());
            assert.equal(state.failed, true);
            assert.equal(state.draft, 'Handover entry');
            assert.equal(state.reloads, 0);
            assert.match(await page.locator('#outcome').textContent(), /held journal write failed/);
            ok(`${label}: original rejection reaches save UI and draft stays available`);
            assert.equal((await page.evaluate(() => window.handover.entries())).length, 0);
            ok(`${label}: failed transaction leaves no entry`);

            await page.evaluate(() => window.handover.hold(false));
            await page.locator('#save').click();
            await page.waitForSelector('body[data-write-held="true"]');
            await page.evaluate(() => window.handover.finish());
            await page.evaluate(() => window.handover.apply());
          } else await page.evaluate(() => { void window.handover.finish(); });

          await reloaded;
          await waitForFixture(page, 'handover');
          const checkpoint = await page.evaluate(() => window.handover.checkpoint());
          assert.equal(checkpoint.busy, false);
          assert.equal(checkpoint.saved, true);
          assert.equal(checkpoint.draft, '');
          ok(`${label}: save success runs before reload`);
          const entries = await page.evaluate(() => window.handover.entries());
          assert.equal(entries.length, 1);
          assert.equal(entries[0].note, 'Handover entry');
          ok(`${label}: encrypted journal reopens with committed note`);
          if (!fails) {
            assert.equal(checkpoint.failed, false);
            ok(`${label}: success follows normal caller behavior`);
          }
          assert.deepEqual(appPageErrors(errors), []);
          ok(`${label}: no uncaught page errors`);
        } finally {
          await releaseActivation(page).catch(() => {});
          await context.close();
        }
      });
    }
  }
  await block('write already running before update request', 3, async () => {
    const context = await newCapabilityContext(browser);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    try {
      await gotoFixture(page, base, 'handover');
      await page.request.get(`${base}/bump`);
      await page.evaluate(() => window.handover.offer());
      await page.evaluate(() => window.handover.hold(false));
      await page.locator('#draft').fill('Earlier write');
      await page.locator('#save').click();
      await page.waitForSelector('body[data-write-held="true"]');
      await page.evaluate(() => window.handover.apply());
      assert.equal(await page.evaluate(() => window.handover.applied()), false);
      assert.equal((await page.evaluate(() => window.handover.state())).reloads, 0);
      ok('busy request refuses activation and reload');
      await page.evaluate(() => window.handover.finish());
      assert.equal((await page.evaluate(() => window.handover.entries()))[0].note, 'Earlier write');
      ok('refused update leaves public save intact');
      const reloaded = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() });
      await page.evaluate(() => window.handover.apply());
      await releaseActivation(page);
      await reloaded;
      await waitForFixture(page, 'handover');
      assert.equal((await page.evaluate(() => window.handover.entries()))[0].note, 'Earlier write');
      ok('explicit retry applies and saved entry persists');
    } finally {
      await releaseActivation(page).catch(() => {});
      await context.close();
    }
  });
} finally {
  await browser.close();
  await server.close();
}
finish('Update handover regression passed');
