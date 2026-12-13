import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';
import { makePdf } from '../pdf-fixture.mjs';

/* The lab import reads a PDF: its pages are drawn by the bundled renderer, each page goes to the
   lab reader (replaced here by a fixed text per page, as lab-entry-check does) and the rows reach
   the review sheet. A PDF the import will not take ends in a message with a way on, and a PDF
   whose pages hold no values ends where a photo with nothing readable does. Nothing of the PDF
   is kept: only confirmed rows are saved and Documents stays empty. */

const server = await createServer({ plugins: [{
  name: 'fixed-lab-recognition',
  enforce: 'pre',
  load(id) {
    if (id.endsWith('/src/lib/data/labs/ocr-engine.ts')) return `
      export function tesseractLabOcrEngine() {
        return { async recognize() {
          window.labOcrPages = (window.labOcrPages ?? 0) + 1;
          return { data: { text: (window.labOcrTexts ?? []).shift() ?? '' } };
        } };
      }
    `;
  }
}], optimizeDeps: { include: ['pdfjs-dist/legacy/build/pdf.mjs', 'pdfjs-dist/legacy/build/pdf.worker.mjs'] }, cacheDir: '.svelte-kit/lab-pdf-vite', server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const origin = new URL(server.resolvedUrls.local[0]).origin;
const offOrigin = [];
page.on('request', (request) => { if (!request.url().startsWith(origin) && !/^(data|blob):/.test(request.url())) offOrigin.push(request.url()); });

/* The sheet's views crossfade, so for a moment the leaving one is still in the DOM, inert. */
const live = (selector) => page.locator(`[data-ocr-state] > div:not([inert]) ${selector}`);
const pdf = (lines) => Buffer.from(makePdf(lines));
async function openImport() {
  await page.locator('[data-import-lab]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');
}
async function pickPdf(file, texts = []) {
  await page.evaluate((texts) => { window.labOcrTexts = texts; window.labOcrPages = 0; }, texts);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), live('[data-ocr-pick="pdf"]').click()]);
  await chooser.setFiles({ name: 'results.pdf', mimeType: 'application/pdf', buffer: file });
}
async function refusal(file, reason) {
  await pickPdf(file);
  await live(`[data-ocr-pdf-refused="${reason}"]`).waitFor();
  assert.equal(await page.evaluate(() => window.labOcrPages), 0, `${reason}: nothing was read`);
  const said = await live('[data-ocr-pdf-refused]').innerText();
  assert.ok(said.length > 20 && !/[{}]/.test(said), `${reason} says what to do, with its numbers filled in: ${said}`);
  await live('[data-ocr-retry]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');
}
const stored = (analyte) => page.evaluate(async (analyte) => {
  const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
  return bootState.journal.labs.getResults(analyte);
}, analyte);

const documentCount = () => page.evaluate(async () => {
  const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
  return (await bootState.journal.documents.getDocuments()).length;
});

try {
  await page.goto(`${server.resolvedUrls.local[0]}care/labs`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();

  /* Two pages, one reading each, rows from both on the review sheet. */
  const docsBefore = await documentCount();
  const had = { estradiol: (await stored('estradiol')).length, prolactin: (await stored('prolactin')).length };
  await openImport();
  await pickPdf(pdf(['Page one', 'Page two']), ['Date: 2026-08-12\nEstradiol 123,4 pg/mL', 'Prolactin 18,5 ng/mL']);
  await page.locator('#ocr-analyte-0').waitFor();
  assert.equal(await page.evaluate(() => window.labOcrPages), 2, 'both pages were read');
  assert.equal(await page.locator('#ocr-analyte-0').inputValue(), 'estradiol');
  assert.equal(await page.locator('#ocr-analyte-1').inputValue(), 'prolactin');
  assert.equal((await stored('estradiol')).length, had.estradiol, 'nothing is saved before the sheet is confirmed');
  const includes = page.locator('[data-ocr-state] input[type="checkbox"]');
  await includes.nth(1).uncheck();
  await page.locator('[data-ocr-save]').click();
  await page.waitForSelector('[data-ocr-state]', { state: 'detached' });
  assert.equal((await stored('estradiol')).length, had.estradiol + 1, 'the confirmed row is saved');
  assert.equal((await stored('prolactin')).length, had.prolactin, 'a row left out is not saved');
  assert.equal(await documentCount(), docsBefore, 'the PDF was not filed in Documents');
  console.log('PASS a two-page PDF reaches the review sheet, only confirmed rows are saved, nothing is filed');

  /* The ways a PDF is refused. */
  await openImport();
  assert.match(await page.locator('[data-ocr-state="picking"] p').innerText(), /10 pages and 25 MB/, 'the picker states the limits');
  await refusal(await readFile(new URL('../fixtures/lab-locked.pdf', import.meta.url)), 'password');
  await refusal(pdf(Array.from({ length: 11 }, (_, i) => `Page ${i + 1}`)), 'too-many-pages');
  await refusal(Buffer.concat([pdf(['Big']), Buffer.alloc(26 * 1024 * 1024)]), 'too-large');
  await refusal(Buffer.from('this is not a PDF at all'), 'unreadable');
  await refusal(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n%%EOF'), 'unreadable');
  console.log('PASS password, 11 pages, over 25 MB and unreadable PDFs each end in a message and the picker');

  /* Pages that draw but hold no values: the same end as a photo with nothing readable. */
  await pickPdf(pdf(['Cover letter']), ['Laboratory report\nPatient copy']);
  await page.locator('[data-ocr-state="no-rows"]').waitFor();
  assert.equal(await live('[data-ocr-manual]').count(), 1, 'type the values in');
  assert.equal(await live('[data-ocr-retry]').count(), 1, 'try another file');
  console.log('PASS a PDF with no readable values ends in the nothing-to-import sheet with both next steps');

  assert.deepEqual(offOrigin, [], 'no request left this origin');
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(error, errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
