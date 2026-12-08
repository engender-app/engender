import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isPdf } from '../../../src/lib/data/documents/bytes';
import { THUMB_EDGE, THUMB_QUALITY } from '../../../src/lib/data/photos/normalize-pixels';
import { DEMO_DOCUMENT_TEXT, demoDocumentPdf, demoPreOpClearance } from '../../../src/lib/data/demo/demoDocument';
import { DEMO_DOCUMENT_THUMBS } from '../../../src/lib/data/demo/demoDocumentThumbs';

describe.each(['en', 'pl'] as const)('the %s demo document', (locale) => {
  it('is a PDF with its thumbnail already stored', () => {
    const file = demoPreOpClearance(locale);
    expect('pdfBytes' in file && isPdf(file.pdfBytes)).toBe(true);
    const thumb = 'thumb' in file ? file.thumb : null;
    expect(thumb && thumb.byteLength).toBeGreaterThan(500);
    expect([...thumb!.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  it('has a thumbnail rendered from the current PDF (run npm run render:demo-thumbs if this fails)', () => {
    // The same hash scripts/render-demo-thumbs.mjs writes.
    const source = createHash('sha256')
      .update(demoDocumentPdf(DEMO_DOCUMENT_TEXT[locale]))
      .update(`|${THUMB_EDGE}|${THUMB_QUALITY}`)
      .digest('hex');
    expect(DEMO_DOCUMENT_THUMBS[locale].source).toBe(source);
  });
});

it('each locale has its own thumbnail', () => {
  expect(DEMO_DOCUMENT_THUMBS.en.jpeg).not.toBe(DEMO_DOCUMENT_THUMBS.pl.jpeg);
});

it('anything but pl gets the English document', () => {
  expect(demoPreOpClearance('de' as 'en')).toEqual(demoPreOpClearance('en'));
});
