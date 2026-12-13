/* Run against a disposable emulator with the debug APK installed:
   node tests/android-tier/regimen-change-dose.mjs emulator-5554
   Changing a running episode's dose writes two episodes, a schedule and its reminders through
   the native SQLite bridge in one transaction, and Undo reverses it. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { fillDate } from '../browser-harness.mjs';

const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial ?? '')) throw new Error('Pass an emulator serial');
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8' });
const pkg = process.env.ENGENDER_PACKAGE ?? 'dev.engender.app.test';
adb('shell', 'am', 'force-stop', pkg);
const activity = adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', pkg).trim().split('\n').at(-1);
adb('shell', 'am', 'start', '-W', '-n', activity);
await new Promise((resolve) => setTimeout(resolve, 1000));
const pid = adb('shell', 'pidof', pkg).trim().split(/\s+/)[0];
const port = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`).trim();
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
const page = browser.contexts()[0].pages()[0];
page.setDefaultTimeout(30000);
const errors = [];
const drug = `Android dose change proof ${Date.now()}`;
page.on('pageerror', (error) => errors.push(error.message));
const imeOpen = () => /mInputShown=true|isInputViewShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
async function navigate(path) {
  await page.evaluate((path) => {
    const link = document.createElement('a');
    link.href = path;
    document.body.append(link);
    link.click();
    link.remove();
  }, path);
  await page.waitForURL((url) => url.pathname === path);
}
async function closeKeyboard() {
  if (imeOpen()) adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await page.waitForFunction(() => !document.activeElement?.matches('input:not([readonly]), textarea'));
}
try {
  await page.waitForSelector('[data-leave-setup], [data-access-modes], [data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-access-modes], [data-home-hello]');
  }
  if (await page.locator('[data-access-modes]').count()) {
    await page.locator('[data-list-row="unlocked"]').click();
    await page.locator('[data-access-submit]').click();
    await page.locator('[data-leave-setup]').click();
  }
  await page.locator('[data-home-hello]').waitFor();
  await navigate('/care/regimen');
  await page.locator('[data-add]').click();
  await page.locator('[data-own]').click();
  await page.locator('#regimen-drug').fill(drug);
  await page.locator('#regimen-dose').fill('2');
  await page.locator('#regimen-dose-unit').fill('mg');
  await page.locator('#regimen-route').fill('oral');
  const started = await page.evaluate(() => { const d = new Date(Date.now() - 10 * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await fillDate(page, '#regimen-start', started);
  await page.locator('[data-save-regimen]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  await page.locator('[data-episode]', { hasText: drug }).last().click();
  await page.locator('#regimen-every').fill('5');
  await page.locator('[data-save-regimen]').click();
  await page.waitForFunction(() => document.querySelector('[data-regimen-status]').textContent.includes('unsaved'));
  await page.locator('[data-save-schedule]').click();
  await page.waitForFunction(() => document.querySelector('[data-regimen-status]').textContent.includes('Schedule saved'));
  await page.locator('[data-change-dose]').scrollIntoViewIfNeeded();
  await page.locator('[data-change-dose]').click();
  await page.locator('#change-dose').waitFor();
  await page.locator('#change-dose').fill('3');
  await page.locator('[data-save-change]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  await page.locator('[data-toast]', { hasText: 'changed to 3' }).waitFor();
  const rows = page.locator('[data-episode]', { hasText: drug });
  await page.waitForFunction((d) => [...document.querySelectorAll('[data-episode]')].filter((e) => e.textContent.includes(d)).length === 2, drug);
  assert.match(await rows.first().innerText(), /3 mg/);
  assert.match(await rows.last().innerText(), /2 mg/);
  await rows.first().click();
  assert.equal(await page.locator('#regimen-every').inputValue(), '5', 'the schedule carried over');
  await page.locator('[data-close-regimen]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  console.log('PASS native bridge: change writes two episodes and carries the schedule');
  await page.locator('[data-toast-action]').click();
  await page.waitForFunction((d) => [...document.querySelectorAll('[data-episode]')].filter((e) => e.textContent.includes(d)).length === 1, drug);
  assert.match(await rows.first().innerText(), /2 mg/);
  assert.deepEqual(errors, []);
  console.log('PASS native bridge: Undo restores the single episode');
} catch (error) {
  console.error(errors, await page.locator('body').innerText());
  throw error;
} finally {
  await browser.close();
  adb('forward', '--remove', `tcp:${port}`);
}
