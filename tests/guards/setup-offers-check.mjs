/* Setup's last screen offers what a new journal can use, and only that.

   A passphrase or PIN makes the journal one nobody can reset, so the finish screen offers a
   recovery key. Scheduled backups are offered where the platform has them (here: where the
   browser has a folder picker). A mode with no secret to lose gets no recovery key. Neither
   offer adds a step: finishing without touching them lands on Today as before, and tapping the
   recovery key row finishes setup and opens the same screen Settings opens.

   npm run build
   node tests/guards/setup-offers-check.mjs [--root <built tree>] */
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, previewBuild } from '../browser-harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root = resolve(at >= 0 ? args[at + 1] : resolve(here, '../..'));

const app = await previewBuild(root);
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const failures = [];

async function toLockStep(page) {
  await page.goto(base + '/');
  await page.locator('[data-next]').waitFor();
  for (let step = 0; step < 10 && !(await page.locator('[data-access-modes]').count()); step++) {
    await page.locator('[data-next]').click();
    await page.waitForTimeout(350);
  }
}

async function toDone(page, mode) {
  await toLockStep(page);
  await page.locator(`[data-list-row="${mode}"]`).click();
  await page.locator('[data-access-continue], [data-access-submit]').first().waitFor();
  if (await page.locator('[data-access-continue]').count()) await page.locator('[data-access-continue]').click();
  if (mode === 'passphrase') {
    await page.locator('#am-passphrase').fill('first-test-password');
    await page.locator('#am-passphrase-confirm').fill('first-test-password');
  }
  await page.locator('[data-access-submit]').click();
  await page.locator('[data-access-submit]').waitFor({ state: 'detached' });
  for (let step = 0; step < 10 && !(await page.locator('[data-finish]').count()); step++) {
    await page.locator('[data-next]').click();
    await page.waitForTimeout(350);
  }
  await page.locator('[data-finish]').waitFor();
  await page.waitForFunction(
    () => !document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime))
  );
}

async function run(name, fn) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  try {
    await fn(page);
    console.log('ok   ' + name);
  } catch (error) {
    failures.push(name + ': ' + error.message);
    console.log('FAIL ' + name + ': ' + error.message.split('\n')[0]);
  } finally {
    await context.close();
  }
}

try {
  await run('a passphrase journal ends setup on a recovery-key offer, finishing alone lands on Today', async (page) => {
    await toDone(page, 'passphrase');
    assert.equal(await page.locator('[data-recovery-offer="setup"] [data-list-row="make-recovery-key"]').count(), 1, 'no recovery key offer on the done screen');
    const picker = await page.evaluate(() => typeof window.showDirectoryPicker === 'function');
    assert.equal(await page.locator('[data-list-row="setup-scheduled-backups"]').count(), picker ? 1 : 0, 'scheduled-backup row does not follow the folder picker');
    for (const [width, height] of [[360, 640], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(600);
      const scrolls = await page.evaluate(() => {
        const a = document.querySelector('[data-setup-answers]');
        return { answers: a.scrollHeight - a.clientHeight, page: document.documentElement.scrollHeight - innerHeight };
      });
      assert.ok(scrolls.answers <= 1 && scrolls.page <= 1, `done step scrolls at ${width}x${height}: ${JSON.stringify(scrolls)}`);
    }
    await page.locator('[data-finish]').click();
    await page.waitForSelector('[data-home-hello]');
    assert.equal(new URL(page.url()).pathname, '/');
  });

  await run('a journal with no lock gets no recovery key offer', async (page) => {
    await toDone(page, 'device-bound');
    assert.equal(await page.locator('[data-recovery-offer]').count(), 0, 'recovery key offered with no secret to lose');
    await page.locator('[data-finish]').click();
    await page.waitForSelector('[data-home-hello]');
  });

  await run('the recovery key row finishes setup and makes a key that opens the journal', async (page) => {
    await toDone(page, 'passphrase');
    /* Today is never painted on the way: its root is looked for on every frame. */
    await page.evaluate(() => {
      window.__todayFrames = 0;
      const look = () => { if (document.querySelector('[data-home-hello]')) window.__todayFrames++; window.__looking = requestAnimationFrame(look); };
      look();
    });
    await page.locator('[data-list-row="make-recovery-key"]').click();
    await page.waitForURL('**/settings/recovery-key');
    await page.locator('[data-make-recovery-key]').waitFor();
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => { cancelAnimationFrame(window.__looking); return window.__todayFrames; }), 0, 'Today was painted between the tap and the key screen');
    await page.locator('[data-make-recovery-key]').click();
    await page.locator('#current-protection-secret').fill('first-test-password');
    await page.locator('[data-confirm-current-protection]').click();
    await page.waitForSelector('[data-recovery-key]');
    await page.locator('[data-recovery-key-done]').click();
    await page.locator('[data-list-row="replace-recovery-key"]').waitFor();
    const wrap = await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      try { return (await (await dir.getFileHandle('recovery-key.json')).getFile()).size; } catch { return 0; }
    });
    assert.ok(wrap > 0, 'no active recovery wrap after confirming');
    await page.goBack();
    await page.waitForSelector('[data-home-hello]');
    assert.equal(new URL(page.url()).pathname, '/', 'Back from the key screen did not return to Today');
  });
} finally {
  await browser.close();
  await app.close?.();
}
if (failures.length) {
  console.error('\n' + failures.join('\n'));
  process.exit(1);
}
