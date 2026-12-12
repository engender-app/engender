/* The web app's "Check for updates" row does not exist in the installed Android app: not in
   Settings > About, and not as a Settings search result in either language. A new release
   reaches Android as an APK, so there is nothing to ask.

   Run against an isolated debug APK (never the release package) on a disposable emulator:
     node tests/android-tier/update-row-absent.mjs <emulator-serial> <dev.engender.app.test.x> <output-dir>
   The package is built the way the runner builds isolated stages (init script setting
   applicationId, `:app:assembleDebug` after `npm run build` and `npx cap sync android`) and
   installed first. The probe starts the app fresh, takes "Straight to the app" out of setup with the Unlocked mode,
   and drives the real Settings screen over the WebView's debugging socket. It writes a
   screenshot of each state and evidence.json to the output directory. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [serial, pkg, out] = process.argv.slice(2);
assert.ok(serial && pkg && out, 'Pass serial, isolated package, output directory');
assert.match(serial, /^emulator-\d+$/, 'emulators only');
assert.match(pkg, /^dev\.engender\.app\.test\.[a-z0-9]+$/, 'an isolated package only');
mkdirSync(out, { recursive: true });
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000 });
const evidence = { serial, package: pkg, checks: [] };
const check = (name) => evidence.checks.push({ name, passed: true });
let connection, forward, current;
try {
  adb('shell', 'am', 'force-stop', pkg);
  adb('shell', 'am', 'start', '-n', `${pkg}/dev.engender.app.Launch01`);
  let pid;
  for (let i = 0; i < 60 && !pid; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { pid = adb('shell', 'pidof', pkg).trim().split(/\s+/)[0]; } catch { /* not yet */ }
  }
  assert.ok(pid, 'app process');
  forward = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`).trim();
  connection = await chromium.connectOverCDP(`http://127.0.0.1:${forward}`, { noDefaults: true });
  const page = connection.contexts()[0].pages()[0];
  current = page;
  page.setDefaultTimeout(30000);
  const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });
  await page.waitForSelector('[data-app-root]');
  assert.equal(await page.evaluate(() => window.Capacitor?.getPlatform?.()), 'android', 'the page runs under the Android shell');
  if (await page.locator('[data-leave-setup]').count()) {
    // Setup in the least involved way: no secret to type.
    await page.locator('[data-leave-setup]').click();
    await page.locator('[data-list-row]', { hasText: 'Unlocked' }).first().click();
    await page.locator('[data-access-submit]').click();
    // The next setup step offers the same way out.
    await page.waitForFunction(() => document.querySelector('[data-app-root]')?.dataset.boot === 'ready' && location.pathname === '/onboarding');
    await page.locator('[data-leave-setup]').click();
  }
  await page.waitForFunction(() => document.querySelector('[data-app-root]')?.dataset.boot === 'ready' && location.pathname === '/');
  async function openSettings() {
    await page.evaluate(() => {
      const a = document.createElement('a'); a.href = '/settings'; document.body.append(a); a.click(); a.remove();
    });
    await page.waitForURL((url) => url.pathname === '/settings');
    // A journal that has not finished setup shows the welcome screen first; this leaves it.
    await page.locator('[data-settings-list], [data-leave-setup]').first().waitFor();
    if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
    await page.locator('[data-settings-list]').waitFor();
    assert.equal(await page.locator('[data-launcher-icon-shape]').count(), 1, 'Android-only launcher icon row is drawn');
  }

  async function absentEverywhere(word, locale) {
    await openSettings();
    await page.locator('[data-list-row="about"]').click();
    await page.locator('[data-about-report]').waitFor();
    assert.equal(await page.locator('[data-check-updates], [data-list-row="about-check-updates"], [data-update-result]').count(), 0, 'no update row in About');
    await shot(`about-${locale}`);
    check(`${locale}: About has no Check for updates row`);
    await page.keyboard.press('Escape');
    await page.locator('[data-sheet]').waitFor({ state: 'detached' });
    await page.locator('[data-settings-search]').fill(word);
    await page.waitForFunction(() => document.querySelector('[data-settings-find], [data-notice="settings-search-none"]'));
    assert.equal(await page.locator('[data-settings-find="about-check-updates"]').count(), 0, `searching "${word}" does not list it`);
    await shot(`search-${locale}`);
    check(`${locale}: searching "${word}" does not list Check for updates`);
    await page.locator('[data-settings-search]').fill('');
    await page.locator('[data-settings-list]').waitFor();
    evidence[`results ${locale}`] = await page.locator('[data-settings-find]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-settings-find')));
  }
  await absentEverywhere('update', 'en');
  await openSettings();
  await page.locator('[data-segmented="language"] [role="radio"]', { hasText: 'Polski' }).click();
  await page.waitForFunction(() => document.documentElement.lang === 'pl');
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  await absentEverywhere('aktualiz', 'pl');
  evidence.passed = true;
} catch (error) {
  evidence.passed = false;
  evidence.error = String(error);
  await current?.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
  evidence.url = current?.url();
  throw error;
} finally {
  writeFileSync(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  await connection?.close();
  if (forward) adb('forward', '--remove', `tcp:${forward}`);
}
