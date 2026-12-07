/* The public demo's one PDF document. The seed runs during boot, and
   drawing a first-page thumbnail there loads the PDF renderer (pdf.js, its
   worker and a font, 684 KB gzip) that Home never uses. So the thumbnail is
   stored with the fixture instead: demoDocumentThumbs.ts holds the JPEG
   that documents/pdf.ts's renderPdfThumbnail produces for each locale's
   file. Regenerate it with the same renderer whenever the text, the page
   or THUMB_EDGE changes. */

import type { DocumentFile } from '../documents/accept';
import type { PersonaLocale } from './persona';
import { DEMO_DOCUMENT_THUMBS } from './demoDocumentThumbs';

const TEXT: Record<PersonaLocale, string> = {
  en: 'Cleared for surgery.',
  pl: 'Zakwalifikowano do zabiegu.'
};

export function demoPreOpClearance(locale: PersonaLocale): DocumentFile {
  const thumb = Uint8Array.from(atob(DEMO_DOCUMENT_THUMBS[locale]), (c) => c.charCodeAt(0));
  return { pdfBytes: demoDocumentPdf(TEXT[locale]), thumb };
}

/** A minimal, valid one-page PDF, built the same way
    tests/pdf-fixture.mjs is - independently, since src/ cannot import from
    tests/: precise object offsets are what make this a file pdf.js will
    actually open, not just a header with bytes after it. */
export function demoDocumentPdf(text: string): Uint8Array {
  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [4 0 R] /Count 1 >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const stream = `BT /F1 24 Tf 60 760 Td (${text}) Tj ET`;
  objects[4] =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>';
  objects[5] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = pdf.length;
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}

