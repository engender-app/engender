/* The OCR scripts are vendored from tesseract.js, which falls back to
   cdn.jsdelivr.net for any path its caller leaves out. ocr-engine.ts passes
   all of them, so the fallbacks are never used, but they would still ship in
   the APK and read as a network dependency to anyone auditing it.
   prepare-vendor-assets.mjs strips them; this reads what it wrote. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const staticPath = fileURLToPath(new URL('../../../static/', import.meta.url));
const { assets } = JSON.parse(readFileSync(join(staticPath, 'tesseract/assets.json'), 'utf8')) as { assets: string[] };

test.each(assets.filter((asset) => asset.endsWith('.js')))('%s names no remote address', (asset) => {
  expect(readFileSync(join(staticPath, asset), 'utf8').match(/https?:\/\/[^"'\s)]*/g)).toBeNull();
});
