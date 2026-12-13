/* Run against a disposable emulator with the demo debug APK installed:
   node tests/android-tier/lab-pdf.mjs emulator-5554 [applicationId]
   The lab import takes a PDF through the native ACTION_OPEN_DOCUMENT picker and the Photos
   bridge, draws it with the bundled renderer, reads it with the packaged OCR engine and shows
   the row on the review sheet, with Wi-Fi and mobile data off. A password-protected PDF ends in
   its message instead. The emulator's network settings are put back. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { makePdf } from '../pdf-fixture.mjs';

const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial ?? '')) throw new Error('Pass an emulator serial');
const pkg = process.argv[3] ?? 'dev.engender.app.test';
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync('.claude', { recursive: true });
const files = { 'lab-pdf-results.pdf': Buffer.from(makePdf(['Estradiol 123.4 pg/mL'])), 'lab-pdf-locked.pdf': readFileSync(new URL('../fixtures/lab-locked.pdf', import.meta.url)) };
for (const [name, bytes] of Object.entries(files)) {
  writeFileSync(`.claude/${name}`, bytes);
  adb('push', `.claude/${name}`, `/sdcard/Download/${name}`);
  adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', `file:///sdcard/Download/${name}`);
}
adb('shell', 'am', 'force-stop', pkg);
adb('shell', 'pm', 'clear', pkg);
const activity = adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', pkg).trim().split('\n').at(-1);
adb('shell', 'am', 'start', '-W', '-n', activity);
await sleep(1000);
const pid = adb('shell', 'pidof', pkg).trim().split(/\s+/)[0];
const port = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`).trim();
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
let page;
for (let i = 0; i < 60 && !page; i++) { page = browser.contexts()[0]?.pages()[0]; if (!page) await sleep(500); }
page.setDefaultTimeout(120000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const wifi = adb('shell', 'settings', 'get', 'global', 'wifi_on').trim();
const mobile = adb('shell', 'settings', 'get', 'global', 'mobile_data').trim();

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
function nodes() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/lab-pdf-ui.xml');
  return [...adb('shell', 'cat', '/sdcard/lab-pdf-ui.xml').matchAll(/<node\b[^>]*>/g)].map((m) => m[0]);
}
function tapLabel(label) {
  const node = nodes().find((n) => n.includes(`text="${label}"`) || n.includes(`content-desc="${label}"`));
  if (!node) return false;
  const [l, t, r, b] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).slice(1).map(Number);
  adb('shell', 'input', 'tap', String(Math.round((l + r) / 2)), String(Math.round((t + b) / 2)));
  return true;
}
async function pickFromDownloads(name) {
  await page.locator('[data-ocr-pick="pdf"]').click();
  for (let i = 0; i < 40 && !nodes().some((n) => n.includes(`text="${name}"`)); i++) {
    if (!tapLabel('Show roots')) await sleep(500);
    else { await sleep(800); tapLabel('Downloads'); await sleep(800); }
  }
  assert.ok(tapLabel(name), `the system picker lists ${name}`);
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
  await navigate('/care/labs');
  adb('shell', 'svc', 'wifi', 'disable');
  adb('shell', 'svc', 'data', 'disable');
  await page.locator('[data-import-lab]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');

  await pickFromDownloads('lab-pdf-locked.pdf');
  await page.locator('[data-ocr-pdf-refused="password"]').waitFor();
  console.log('PASS a password-protected PDF picked on Android ends in its message');
  await page.locator('[data-ocr-retry]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');

  await pickFromDownloads('lab-pdf-results.pdf');
  await page.waitForSelector('[data-ocr-state="review"], [data-ocr-state="no-rows"], [data-ocr-state="recognition-failed"]');
  assert.equal(await page.locator('[data-ocr-state="review"]').count(), 1, 'the PDF reached the review sheet');
  assert.equal(await page.locator('#ocr-analyte-0').inputValue(), 'estradiol');
  assert.equal(await page.locator('#ocr-value-0').inputValue(), '123.4');
  console.log('PASS with Wi-Fi and data off, a PDF picked on Android is drawn, read and reaches the review sheet');
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(errors, await page.locator('body').innerText().catch(() => ''));
  throw error;
} finally {
  adb('shell', 'svc', 'wifi', wifi === '0' ? 'disable' : 'enable');
  adb('shell', 'svc', 'data', mobile === '0' ? 'disable' : 'enable');
  await browser.close();
  adb('forward', '--remove', `tcp:${port}`);
  for (const name of Object.keys(files)) { adb('shell', 'rm', '-f', `/sdcard/Download/${name}`); unlinkSync(`.claude/${name}`); }
  adb('shell', 'rm', '-f', '/sdcard/lab-pdf-ui.xml');
}
