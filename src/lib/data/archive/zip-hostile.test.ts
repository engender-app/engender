/* red-team J3: zip shapes the other zipReader tests do not build. */
import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { openZip } from './zipReader.ts';
import { htmlToText } from './html.ts';

/** Real deflate member whose central record (and local header) declare `declared` bytes. */
function lyingSmall(content: Uint8Array, declared: number): Uint8Array {
  const out = zipSync({ 'a.bin': [content, { level: 9 }] }).slice();
  const view = new DataView(out.buffer);
  for (let i = 0; i + 30 < out.length; i++) {
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, declared, true);
    if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, declared, true);
  }
  return out;
}

describe('red-team J3: zip reader', () => {
  it('a member declaring 10 bytes but inflating to 8 MiB is refused or truncated, never returned whole', () => {
    const zip = lyingSmall(new Uint8Array(8 * 1024 * 1024), 10);
    const reader = openZip(zip);
    let result: Uint8Array | null | undefined;
    try { result = reader.read('a.bin'); } catch { return; }
    expect(result === null || result!.length <= 10).toBe(true);
  });

  it('a high-ratio member under the cap is allowed but bills its declared size', () => {
    const zip = zipSync({ 'z.bin': [new Uint8Array(40 * 1024 * 1024), { level: 9 }] });
    expect(zip.length).toBeLessThan(100 * 1024);
    const reader = openZip(zip, 50 * 1024 * 1024);
    expect(reader.read('z.bin')!.length).toBe(40 * 1024 * 1024);
    // a second bomb pushes the running total past the 50 MiB ceiling
    const two = zipSync({ 'a.bin': new Uint8Array(30 * 1024 * 1024), 'b.bin': new Uint8Array(30 * 1024 * 1024) });
    const r2 = openZip(two, 50 * 1024 * 1024);
    r2.read('a.bin');
    expect(() => r2.read('b.bin')).toThrow();
  });

  it('nested zip, ../ and absolute and backslash member names are plain names the reader returns as opaque bytes', () => {
    const inner = zipSync({ 'x.txt': strToU8('inner') });
    const zip = zipSync({ 'inner.zip': inner, '../../etc/passwd': strToU8('x'), '/abs': strToU8('x'), 'a\\b': strToU8('x') });
    const reader = openZip(zip);
    expect(reader.names().sort()).toEqual(['../../etc/passwd', '/abs', 'a\\b', 'inner.zip']);
    expect(reader.read('inner.zip')!.length).toBe(inner.length);
  });

  it('duplicate names are refused', () => {
    const zip = zipSync({ 'a.txt': strToU8('1'), 'b.txt': strToU8('2') }).slice();
    const text = new TextDecoder('latin1').decode(zip);
    let patched = text.replace(/b\.txt/g, 'a.txt');
    const out = Uint8Array.from(patched, (c) => c.charCodeAt(0));
    expect(() => openZip(out)).toThrow();
  });
});

describe('red-team J3: Daylio note HTML converter stays linear on adversarial input', () => {
  const N = 50_000;
  const cases: [string, string][] = [
    ['unmatched <', '<'.repeat(N)],
    ['unmatched <script>', '<script>'.repeat(N / 8)],
    ['unmatched <style>', '<style>'.repeat(N / 7)],
    ['<a<a<a', '<a'.repeat(N / 2)],
    ['spaces then no newline', ' '.repeat(N) + 'x'],
    ['tabs-space newline run', ('\t ').repeat(N / 2) + '\n'],
    ['&#x without ;', '&#x'.repeat(N / 3)],
    ['& + long name no ;', '&' + 'a'.repeat(N)],
    ['many &amp', '&amp'.repeat(N / 4)],
    ['<br', '<br '.repeat(N / 4)],
    ['</p unclosed', '</p '.repeat(N / 4)],
    ['nested tag openers', '<div>'.repeat(N / 5)]
  ];
  for (const [name, input] of cases) {
    it(`${name}: 50 KB under 1 s`, () => {
      const t = performance.now();
      htmlToText(input);
      expect(performance.now() - t).toBeLessThan(1000);
    });
  }
});
