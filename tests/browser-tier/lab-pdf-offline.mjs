/* A built app, installed once, then with the origin gone: the lab import reads a PDF page with the
   real renderer and the real OCR engine from the service worker's caches, and the rows reach the
   review sheet. The PDF renderer is outside the shell precache, so opening the import sheet online
   once is what keeps it. Needs a build made with VITE_DEMO=1 (the demo unlocks itself):
   node tests/browser-tier/lab-pdf-offline.mjs */
import assert from 'node:assert/strict';
import { launchBrowser } from '../browser-harness.mjs';
import { serveBuild } from '../serve-build.mjs';
import { makePdf } from '../pdf-fixture.mjs';

const server = await serveBuild('.');
const origin = `http://localhost:${server.httpServer.address().port}`;
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
page.setDefaultTimeout(120000);
const errors = [];
const external = [];
page.on('pageerror', (error) => errors.push(error.message));
context.on('request', (request) => { if (new URL(request.url()).origin !== origin && !/^(data|blob):/.test(request.url())) external.push(request.url()); });

try {
  await page.goto(`${origin}/care/labs`);
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  // The first load is not controlled by the worker that installs during it.
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
  await page.reload();
  await page.waitForSelector('[data-app-root][data-boot="ready"]');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const pdfCached = () => page.evaluate(async () => {
    const paths = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname);
    return { worker: paths.filter((p) => /\/workers\/pdf-worker-[^/]+\.js$/.test(p)).length, fonts: paths.filter((p) => p.startsWith('/pdf-fonts/')).length };
  });
  assert.deepEqual(await pdfCached(), { worker: 0, fonts: 0 }, 'a fresh install holds no PDF renderer');

  await page.locator('[data-import-lab]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');
  let kept = { worker: 0, fonts: 0 };
  for (let i = 0; i < 60 && (!kept.worker || !kept.fonts); i++) { kept = await pdfCached(); if (!kept.worker || !kept.fonts) await page.waitForTimeout(500); }
  assert.ok(kept.worker === 1 && kept.fonts > 0, `opening the import sheet keeps the renderer: ${JSON.stringify(kept)}`);
  console.log(`PASS opening the sheet online keeps the PDF worker and ${kept.fonts} fonts`);

  await server.close();
  await context.setOffline(true);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-ocr-pick="pdf"]').click()]);
  await chooser.setFiles({ name: 'results.pdf', mimeType: 'application/pdf', buffer: Buffer.from(makePdf(['Estradiol 123.4 pg/mL'])) });
  await page.waitForSelector('[data-ocr-state="review"], [data-ocr-state="no-rows"], [data-ocr-pdf-refused], [data-ocr-state="recognition-failed"]');
  assert.equal(await page.locator('[data-ocr-state="review"]').count(), 1, `offline PDF read ended in ${await page.locator('[data-ocr-state]').first().getAttribute('data-ocr-state')}`);
  assert.equal(await page.locator('#ocr-analyte-0').inputValue(), 'estradiol');
  assert.equal(await page.locator('#ocr-value-0').inputValue(), '123.4');
  console.log('PASS with the origin gone a PDF is drawn, read and reaches the review sheet: estradiol 123.4');

  assert.deepEqual(external, [], 'nothing left the origin');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close().catch(() => {});
}
