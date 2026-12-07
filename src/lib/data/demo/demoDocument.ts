/* The public demo's one PDF document. The seed runs during boot, and
   drawing a first-page thumbnail there loads the PDF renderer (pdf.js, its
   worker and a font, 684 KB gzip) that Home never uses. So the thumbnail is
   stored with the fixture instead: demoDocumentThumbs.ts holds the JPEG
   that documents/pdf.ts's renderPdfThumbnail produces for each locale's
   file, with a hash of what it was rendered from. When the text below, the
   PDF builder, THUMB_EDGE or THUMB_QUALITY change, tests/node/tooling/
   demo-document.test.ts fails; run npm run render:demo-thumbs. */

import type { DocumentFile } from '../documents/accept';
import type { PersonaLocale } from './persona';
import { DEMO_DOCUMENT_THUMBS } from './demoDocumentThumbs';

export const DEMO_DOCUMENT_TEXT: Record<PersonaLocale, string> = {
  en: 'Cleared for surgery.',
  pl: 'Zakwalifikowano do zabiegu.'
};

/** Anything but Polish is English, as the persona's own text choice is. */
export function demoPreOpClearance(locale: PersonaLocale): DocumentFile {
  const key = locale === 'pl' ? 'pl' : 'en';
  const thumb = Uint8Array.from(atob(DEMO_DOCUMENT_THUMBS[key].jpeg), (c) => c.charCodeAt(0));
  return { pdfBytes: demoDocumentPdf(DEMO_DOCUMENT_TEXT[key]), thumb };
}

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

