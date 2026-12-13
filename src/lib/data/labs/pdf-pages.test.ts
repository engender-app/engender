import { DOCUMENT_SIZE_CEILING } from '../documents/limits';
import { describe, expect, test } from 'vitest';
import { LAB_PDF_MAX_PAGES, PdfRefusedError, renderLabPdfPages } from './pdf-pages';
import type { OpenPdf } from '../documents/pdf';

const PDF = new TextEncoder().encode('%PDF-1.4\n');

function opened(pageCount: number, failOn?: number): OpenPdf & { closed: boolean } {
  return {
    pageCount,
    closed: false,
    async page(number) {
      if (number === failOn) throw new Error('page will not draw');
      return { number } as unknown as ImageBitmap;
    },
    close() {
      this.closed = true;
    }
  };
}
const encode = async (page: ImageBitmap) => Uint8Array.of((page as unknown as { number: number }).number);

async function reason(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(PdfRefusedError);
    return (error as PdfRefusedError).reason;
  }
  return 'none';
}

describe('renderLabPdfPages', () => {
  test('returns every page in order and closes the document', async () => {
    const doc = opened(3);
    const pages = await renderLabPdfPages(PDF, async () => doc, encode);
    expect(pages.map((p) => p[0])).toEqual([1, 2, 3]);
    expect(doc.closed).toBe(true);
  });

  test('a file over the size ceiling is too-large before it is opened', async () => {
    let tried = false;
    const big = new Uint8Array(DOCUMENT_SIZE_CEILING + 1);
    big.set(PDF);
    expect(await reason(renderLabPdfPages(big, async () => ((tried = true), opened(1)), encode))).toBe('too-large');
    expect(tried).toBe(false);
  });

  test('more pages than the cap is too-many-pages, and nothing is rendered', async () => {
    const doc = opened(LAB_PDF_MAX_PAGES + 1);
    expect(await reason(renderLabPdfPages(PDF, async () => doc, encode))).toBe('too-many-pages');
    expect(doc.closed).toBe(true);
  });

  test('a password-protected file is password', async () => {
    const locked = async () => {
      throw Object.assign(new Error('No password given'), { name: 'PasswordException' });
    };
    expect(await reason(renderLabPdfPages(PDF, locked, encode))).toBe('password');
  });

  test('a PDF with no pages is unreadable', async () => {
    expect(await reason(renderLabPdfPages(PDF, async () => opened(0), encode))).toBe('unreadable');
  });

  test('a PDF whose every page fails to draw is unreadable', async () => {
    const doc = { ...opened(1, 1) } as OpenPdf;
    expect(await reason(renderLabPdfPages(PDF, async () => doc, encode))).toBe('unreadable');
  });

  test('one page failing is unreadable rather than a half-read report', async () => {
    expect(await reason(renderLabPdfPages(PDF, async () => opened(3, 2), encode))).toBe('unreadable');
  });

  test('a file that is not a PDF is unreadable', async () => {
    expect(await reason(renderLabPdfPages(new Uint8Array([1, 2, 3]), async () => opened(1), encode))).toBe('unreadable');
  });

  test('a PDF the renderer cannot parse is unreadable', async () => {
    const broken = async () => {
      throw new Error('Invalid PDF structure');
    };
    expect(await reason(renderLabPdfPages(PDF, broken, encode))).toBe('unreadable');
  });
});
