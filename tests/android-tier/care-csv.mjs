/* Run against a disposable emulator with the demo debug APK installed:
   node tests/android-tier/care-csv.mjs emulator-5554 [applicationId]
   The doses and the lab results each save as a CSV through the native file hand-off: the
   system "save as" dialog opens with the file named for the days it covers, saving it writes
   that area's rows, and the screen says that it worked. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial ?? '')) throw new Error('Pass an emulator serial');
const pkg = process.argv[3] ?? 'dev.engender.app';
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
adb('shell', 'am', 'force-stop', pkg);
adb('shell', 'pm', 'clear', pkg);
adb('shell', 'rm -f /sdcard/Download/doses-*.csv /sdcard/Download/labs-*.csv');
const activity = adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', pkg).trim().split('\n').at(-1);
adb('shell', 'am', 'start', '-W', '-n', activity);
await new Promise((resolve) => setTimeout(resolve, 1000));
const pid = adb('shell', 'pidof', pkg).trim().split(/\s+/)[0];
const port = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`).trim();
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/* The WebView's first page can take a moment after a fresh install. */
let page;
for (let i = 0; i < 60 && !page; i++) {
  page = browser.contexts()[0]?.pages()[0];
  if (!page) await sleep(500);
}
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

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

/* The system dialog is not the page: read it through uiautomator. */
function screenNodes() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/care-csv-ui.xml');
  const xml = adb('shell', 'cat', '/sdcard/care-csv-ui.xml');
  return [...xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?resource-id="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => ({
    text: m[1], id: m[2], x: (Number(m[3]) + Number(m[5])) / 2, y: (Number(m[4]) + Number(m[6])) / 2
  }));
}
async function untilNode(find, what) {
  for (let i = 0; i < 40; i++) {
    const node = find(screenNodes());
    if (node) return node;
    await sleep(500);
  }
  throw new Error(`the system dialog never showed ${what}`);
}

async function save(stem) {
  await page.locator('[data-save-csv]').click();
  await page.locator('[data-confirm-plain]').click();
  const name = await untilNode((nodes) => nodes.find((n) => new RegExp(`^${stem}-\\d{4}-\\d\\d-\\d\\d-to-\\d{4}-\\d\\d-\\d\\d\\.csv$`).test(n.text)), `a ${stem} file name`);
  const button = await untilNode((nodes) => nodes.find((n) => n.text.toUpperCase() === 'SAVE' && /button|save/i.test(n.id)), 'a Save button');
  adb('shell', 'input', 'tap', String(Math.round(button.x)), String(Math.round(button.y)));
  await page.waitForFunction(() => document.body.innerText.includes('CSV exported'));
  /* The provider reports the write done a beat before the listing shows it. */
  let found;
  for (let i = 0; i < 20 && !found; i++) {
    found = adb('shell', 'ls', '/sdcard/Download').split('\n').find((line) => line.trim() === name.text);
    if (!found) await sleep(250);
  }
  assert.ok(found, `${name.text} is not in Downloads`);
  for (let i = 0; i < 20; i++) {
    const text = adb('shell', 'cat', `/sdcard/Download/${name.text}`);
    if (text) return text;
    await sleep(250);
  }
  throw new Error(`${name.text} is empty`);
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

  await navigate('/care/doses');
  await page.locator('[data-add]').click();
  await page.locator('#dose-amount').fill('2');
  await page.locator('[data-save-dose]').click();
  await page.waitForSelector('[data-dose]');
  const doses = await save('doses');
  assert.match(doses, /^date,time,drug,dose,unit,route,site,vehicle,status\n\d{4}-\d\d-\d\d,\d\d:\d\d,,2,[^,]*,Oral,,,Taken\n$/);
  console.log('PASS doses saved through the system dialog: the one dose logged, worded as the screen words it');

  await navigate('/care/labs');
  await page.locator('[data-add]').click();
  await page.locator('#lab-analyte').selectOption('custom');
  await page.locator('#lab-custom-analyte').fill('SHBG');
  await page.locator('#lab-value').fill('61');
  await page.locator('#lab-unit').fill('nmol/L');
  await page.locator('[data-save-lab]').click();
  await page.waitForSelector('[data-lab-result]');
  const labs = await save('labs');
  const [head, ...rows] = labs.trimEnd().split('\n');
  assert.equal(head, 'date,time,analyte,value,unit,provider,note');
  assert.ok(rows.length > 1 && rows.every((row) => row.split(',').length === 7), 'every lab row has the header\'s seven fields');
  assert.match(rows.at(-1), /^\d{4}-\d\d-\d\d,,SHBG,61,nmol\/L,,$/);
  console.log(`PASS lab results saved through the system dialog: ${rows.length} rows, the new one last`);
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(errors, await page.locator('body').innerText());
  throw error;
} finally {
  await browser.close();
  adb('forward', '--remove', `tcp:${port}`);
}
