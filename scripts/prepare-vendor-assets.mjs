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
  ['@tesseract.js-data/eng/4.0.0/eng.traineddata.gz', 'lang-data/eng.traineddata'],
  ['@tesseract.js-data/pol/4.0.0/pol.traineddata.gz', 'lang-data/pol.traineddata']
];
const hash = createHash('sha256');
for (const [from, name] of ocr) {
  hash.update(name + '\0');
  hash.update(createHash('sha256').update(await readFile(resolve(root, 'node_modules', from))).digest());
}
const generation = hash.digest('hex');
const prefix = `/tesseract/${generation}/`;
await rm(resolve(root, 'static/tesseract'), { recursive: true, force: true });
async function copy(from, to) {
  const target = resolve(root, to);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, from), target);
}
for (const [from, name] of ocr) await copy(`node_modules/${from}`, `static${prefix}${name}`);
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
