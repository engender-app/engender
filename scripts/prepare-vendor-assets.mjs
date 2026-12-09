/* OCR installs as one immutable generation. Recognition still loads the
   library only when requested. PDF fonts remain in the shell (ADR-0065). */
import { mkdir, copyFile, readdir, rm, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { installWasm } from './wasm.mjs';

const root = process.cwd();
installWasm(resolve(root, 'node_modules'));
const ocr = [
  ['tesseract.js/dist/tesseract.esm.min.js', 'tesseract.esm.min.js'],
  ['tesseract.js/dist/tesseract.min.js.LICENSE.txt', 'tesseract.min.js.LICENSE.txt'],
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'worker.min.js.LICENSE.txt'],
  ['tesseract.js-core/tesseract-core.wasm.js', 'tesseract-core.wasm.js'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang-data/eng.traineddata'],
  ['@tesseract.js-data/pol/4.0.0_best_int/pol.traineddata.gz', 'lang-data/pol.traineddata']
];
/* The LSTM-only models: ocr-engine.ts runs OEM 1, so the 4.0.0 files' legacy
   engine data was 13.7 MB of the APK nobody read. Both sets gave the same
   text and word confidences on the OCR probe's fixtures (2026-12-09). */
/* tesseract.js falls back to jsdelivr for any path its caller leaves out.
   ocr-engine.ts passes them all, so the fallbacks never load, but they would
   still ship in the APK; stripped, they are paths on the app's own origin.
   The generation hashes these written bytes, as ocr-offline.mjs does. */
const CDN = 'https://cdn.jsdelivr.net/npm/';
const files = [];
for (const [from, name] of ocr) {
  const bytes = await readFile(resolve(root, 'node_modules', from));
  const text = name.endsWith('.js') ? bytes.toString('utf8') : '';
  files.push([name, text.includes(CDN) ? Buffer.from(text.replaceAll(CDN, '')) : bytes]);
}
const hash = createHash('sha256');
for (const [name, bytes] of files) {
  hash.update(name + '\0');
  hash.update(createHash('sha256').update(bytes).digest());
}
const generation = hash.digest('hex');
const prefix = `/tesseract/${generation}/`;
await rm(resolve(root, 'static/tesseract'), { recursive: true, force: true });
async function copy(from, to) {
  const target = resolve(root, to);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, from), target);
}
for (const [name, bytes] of files) {
  const target = resolve(root, `static${prefix}${name}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
await mkdir(resolve(root, 'src/lib/pwa'), { recursive: true });
await writeFile(resolve(root, 'src/lib/pwa/ocr-assets.generated.ts'),
  `// Written by prepare-vendor-assets.mjs.\nexport const OCR_ASSET_PREFIX = ${JSON.stringify(prefix)};\n`);
await writeFile(resolve(root, 'static/tesseract/assets.json'),
  JSON.stringify({ generation, assets: ocr.map(([, name]) => prefix + name) }, null, 2) + '\n');

const fonts = 'node_modules/pdfjs-dist/standard_fonts';
for (const name of await readdir(resolve(root, fonts))) {
  await copy(join(fonts, name), `static/pdf-fonts/${name}`);
}
console.log(`Prepared OCR generation ${generation} and local PDF fonts`);
