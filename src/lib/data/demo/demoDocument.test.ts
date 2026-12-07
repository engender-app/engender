import { test } from 'vitest';
import assert from 'node:assert/strict';
import { isPdf } from '../documents/bytes';
import { demoPreOpClearance } from './demoDocument';

for (const locale of ['en', 'pl'] as const) {
  test(`the ${locale} demo document is a PDF with its thumbnail already stored`, () => {
    const file = demoPreOpClearance(locale);
    assert.ok('pdfBytes' in file);
    assert.ok(isPdf(file.pdfBytes));
    assert.ok(file.thumb && file.thumb.byteLength > 500);
    assert.deepEqual([...file.thumb.slice(0, 3)], [0xff, 0xd8, 0xff]);
  });
}

test('each locale has its own thumbnail', () => {
  const [en, pl] = (['en', 'pl'] as const).map((locale) => demoPreOpClearance(locale));
  assert.ok('thumb' in en && 'thumb' in pl);
  assert.notDeepEqual(en.thumb, pl.thumb);
});
