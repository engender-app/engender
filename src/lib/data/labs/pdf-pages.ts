/* A PDF the person picks for the lab import, turned into page images for the
   lab reader (ADR-0065's scope note). The PDF is read here and dropped: it
   is not stored, and no text layer is used. The pages go to the same
   recognizer as a photo. */

import { isPdf } from '../documents/bytes';
import { DOCUMENT_SIZE_CEILING } from '../documents/limits';
import { openPdf, type OpenPdf } from '../documents/pdf';

/** A lab report is a few pages; every page is a full recognition pass. */
export const LAB_PDF_MAX_PAGES = 10;
export { DOCUMENT_SIZE_CEILING as LAB_PDF_MAX_BYTES };

/** Long edge of a rendered page, about 200 dpi on A4, which is what the
    reader needs for table text. */
const PAGE_EDGE = 2400;

export type PdfRefusalReason = 'password' | 'too-large' | 'too-many-pages' | 'unreadable';

export class PdfRefusedError extends Error {
  readonly reason: PdfRefusalReason;

  constructor(reason: PdfRefusalReason, options?: ErrorOptions) {
    super(`The lab import refused this PDF: ${reason}`, options);
    this.name = 'PdfRefusedError';
    this.reason = reason;
  }
}

/** Refuses a size on disk before any of the file is read. */
export function refuseLargePdf(byteLength: number): void {
  if (byteLength > DOCUMENT_SIZE_CEILING) throw new PdfRefusedError('too-large');
}

async function pagePng(bitmap: ImageBitmap): Promise<Uint8Array> {
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2d canvas context to encode a page with');
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/** Every page of the PDF as an image, in order. A file that is not a PDF,
    has no pages, or has a page that will not draw is `unreadable`: reading
    only some of a report would leave values out without saying so. */
export async function renderLabPdfPages(
  bytes: Uint8Array,
  open: (bytes: Uint8Array) => Promise<OpenPdf> = openPdf,
  encode: (page: ImageBitmap) => Promise<Uint8Array> = pagePng
): Promise<Uint8Array[]> {
  refuseLargePdf(bytes.length);
  if (!isPdf(bytes)) throw new PdfRefusedError('unreadable');

  let document: OpenPdf;
  try {
    document = await open(bytes);
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') throw new PdfRefusedError('password', { cause: error });
    throw new PdfRefusedError('unreadable', { cause: error });
  }

  try {
    if (document.pageCount < 1) throw new PdfRefusedError('unreadable');
    if (document.pageCount > LAB_PDF_MAX_PAGES) throw new PdfRefusedError('too-many-pages');
    const pages: Uint8Array[] = [];
    for (let number = 1; number <= document.pageCount; number++) {
      try {
        pages.push(await encode(await document.page(number, PAGE_EDGE)));
      } catch (error) {
        throw new PdfRefusedError('unreadable', { cause: error });
      }
    }
    return pages;
  } finally {
    document.close();
  }
}
