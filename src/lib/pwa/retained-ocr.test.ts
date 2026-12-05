import { describe, expect, test } from 'vitest';
import { retainedOcr, retainPreviousOcr } from './retained-ocr';

function store(entries: Record<string, Record<string, string | Uint8Array>>) {
  const contents = new Map(Object.entries(entries).map(([name, rows]) => [name, new Map(Object.entries(rows))]));
  return {
    keys: async () => [...contents.keys()],
    delete: async (name: string) => contents.delete(name),
    open: async (name: string) => {
      const rows = contents.get(name)!;
      return {
        keys: async () => [...rows.keys()].map(path => new Request('https://journal.example' + path)),
        delete: async (request: Request) => rows.delete(new URL(request.url).pathname),
        match: async (request: Request) => {
          const body = rows.get(new URL(request.url).pathname);
          return body === undefined ? undefined : new Response(body as BodyInit);
        }
      };
    }
  } as unknown as CacheStorage;
}

const OLD = 'a'.repeat(64), CURRENT = 'b'.repeat(64);

describe('retained OCR', () => {
  test('keeps an old generation while dropping unrelated old shell bytes', async () => {
    const caches = store({ 'engender-shell-old': { [`/tesseract/${OLD}/worker.js`]: 'old OCR',
      '/_app/immutable/chunks/other.js': 'other' },
      'engender-shell-current': { '/': 'current' }, foreign: { '/unrelated': 'foreign' } });
    await retainPreviousOcr(caches, 'engender-shell-current', '');
    expect((await (await caches.open('engender-shell-old')).keys()).map(request => new URL(request.url).pathname))
      .toEqual([`/tesseract/${OLD}/worker.js`]);
    expect(await caches.keys()).toEqual(['engender-shell-old', 'engender-shell-current', 'foreign']);
    const response = await retainedOcr(caches, 'engender-shell-current', new Request(`https://journal.example/tesseract/${OLD}/worker.js`), '');
    expect(await response!.text()).toBe('old OCR');
    expect(await retainedOcr(caches, 'engender-shell-current', new Request('https://journal.example/unrelated'), '')).toBeUndefined();
  });

  test('reclaims a shell whose OCR already belongs to the current shell', async () => {
    const caches = store({ 'engender-shell-old': {
      [`/tesseract/${CURRENT}/worker.js`]: 'immutable OCR', '/_app/immutable/chunks/other.js': 'old'
    }, 'engender-shell-current': { [`/tesseract/${CURRENT}/worker.js`]: 'immutable OCR' } });
    await retainPreviousOcr(caches, 'engender-shell-current', '');
    expect(await caches.keys()).toEqual(['engender-shell-current']);
  });

  test.each(['/_app/immutable/chunks/C6xHUsg2.js', '/tesseract/worker.min.js', '/tesseract/lang-data/eng.traineddata.gz'])(
    'keeps no pre-generation OCR file such as %s', async (path) => {
      const caches = store({ 'engender-shell-old': { [path]: 'pre-generation OCR' } });
      await retainPreviousOcr(caches, 'engender-shell-current', '');
      expect(await caches.keys()).toEqual([]);
      expect(await retainedOcr(caches, 'engender-shell-current', new Request('https://journal.example' + path), '')).toBeUndefined();
    });
});
