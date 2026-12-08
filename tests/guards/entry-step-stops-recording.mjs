/* Moving to another step of a new entry while recording stops the microphone
   and keeps the take, the same as tapping Stop. The break test found Back to
   an earlier step left the microphone live, with no indicator, until the
   editor was left.

   The oracle is the microphone track itself: getUserMedia is wrapped so the
   page can read every track's readyState. Fake devices stand in for a mic.

   Run against the demo build: VITE_DEMO=1 npm run build && node tests/guards/entry-step-stops-recording.mjs */
import assert from 'node:assert/strict';
import { launchChromium, previewBuild, settlePage, toEntryStepWith } from '../browser-harness.mjs';

const app = await previewBuild(process.cwd());
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
await context.grantPermissions(['microphone'], { origin: base });
await context.addInitScript(() => {
  window.micTracks = [];
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await original(constraints);
    window.micTracks.push(...stream.getAudioTracks());
    return stream;
  };
});
const page = await context.newPage();
page.setDefaultTimeout(15000);
const live = () => page.evaluate(() => window.micTracks.filter((track) => track.readyState === 'live').length);

try {
  await settlePage(page, base, '/entry/new/today?seedMood=4', 'light');
  await toEntryStepWith(page, '[data-entry-step="writing"]');
  const voice = page.locator('[data-section-chip="voice"]');
  if ((await voice.getAttribute('aria-expanded')) !== 'true') await voice.click();
  const recordings = () => page.locator('.recording-remove').count();
  const before = await recordings();
  await page.locator('[data-editor-section="voice"] .photo-add').first().click();
  await page.waitForFunction(() => window.micTracks.some((track) => track.readyState === 'live'));
  await page.waitForTimeout(1200);
  assert.equal(await live(), 1, 'the microphone is live while recording');

  await toEntryStepWith(page, '[data-entry-step="today"]');
  await page.waitForFunction(() => window.micTracks.every((track) => track.readyState === 'ended'), null, { timeout: 5000 })
    .catch(() => {});
  const after = await live();
  console.log('live tracks after Back to an earlier step:', after);
  assert.equal(after, 0, 'moving to an earlier step stops the microphone');

  await toEntryStepWith(page, '[data-entry-step="writing"]');
  if ((await page.locator('[data-editor-section="voice"]').count()) === 0) await page.locator('[data-section-chip="voice"]').click();
  await page.waitForFunction((n) => document.querySelectorAll('.recording-remove').length === n + 1, before);
  console.log('entry-step-stops-recording ok');
} finally {
  await browser.close();
  await app.close();
}
