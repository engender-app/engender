/* zipReader.ts's own tests.

   A member never has to be a real bomb to cost a lot: deflate expands up to
   1032 to 1, so a few dozen kilobytes on disk can claim tens of megabytes.
   fflate 0.8.4 refuses a central directory entry that claims more than 1032
   times its compressed size when the directory is scanned (error 13), which
   is what stopped the older forged-size fixtures, so `inflatingTo` builds the
   largest thing that still opens: a real member of zeros, a few dozen KB
   compressed, that inflates to `declaredSize` bytes. The ceiling has to
   refuse it from inside the filter, before fflate calls `new u8(...)` on
   the claimed size - that is the property every test here is checking. */

import assert from 'node:assert/strict';
import { strToU8, unzipSync, zipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { test } from 'vitest';
import { openZip, ZipFormatError, ZipTooLargeError } from './zipReader.ts';

const bombs = new Map<string, Uint8Array>();

/** A real one-member deflate zip whose member inflates to `declaredSize`
    zero bytes. Cached: compressing 65 MiB takes a moment. */
function inflatingTo(name: string, declaredSize: number): Uint8Array {
  const key = `${name}:${declaredSize}`;
  let bytes = bombs.get(key);
  if (!bytes) {
    bytes = zipSync({ [name]: [new Uint8Array(declaredSize), { level: 6 }] });
    bombs.set(key, bytes);
  }
  return bytes;
}

/** A real one-member deflate zip whose central directory is patched to
    declare `declaredSize` bytes, which fflate accepts while it is within
    1032 times the compressed size. Central directory layout (zh() in
    fflate): signature 'PK\x01\x02', then uncompressed size at offset+24
    from the signature. */
function declaring(name: string, content: string, declaredSize: number): Uint8Array {
  const forged = zipSync({ [name]: [strToU8(content), { level: 6 }] });
  const signature = [0x50, 0x4b, 0x01, 0x02];
  for (let i = 0; i + 4 <= forged.length; i++) {
    if (signature.every((byte, j) => forged[i + j] === byte)) {
      new DataView(forged.buffer, forged.byteOffset + i + 24, 4).setUint32(0, declaredSize, true);
      return forged;
    }
  }
  throw new Error('test fixture: no central directory record found');
}

test('a member declaring an enormous uncompressed size is refused, not allocated', () => {
  // Past any ceiling this test sets, from a few dozen KB on disk.
  const bytes = inflatingTo('huge.json', 65 * 1024 * 1024);
  const reader = openZip(bytes, 1_000_000);
  assert.throws(() => reader.read('huge.json'), ZipTooLargeError);
});

test('a member under the ceiling still reads normally', () => {
  const bytes = declaring('fine.json', 'small enough', 100);
  const reader = openZip(bytes, 1_000_000);
  const read = reader.read('fine.json');
  assert.equal(new TextDecoder().decode(read!), 'small enough');
});

test('members individually under the ceiling are refused once their running total crosses it', () => {
  const bytes = zipSync({
    'a.json': [strToU8('a'.repeat(200)), { level: 0 }],
    'b.json': [strToU8('b'.repeat(200)), { level: 0 }],
    'c.json': [strToU8('c'.repeat(200)), { level: 0 }]
  });
  const reader = openZip(bytes, 500);

  assert.equal(reader.read('a.json')!.length, 200);
  assert.equal(reader.read('b.json')!.length, 200);
  // 200 + 200 + 200 = 600 > 500: the third member is individually tiny and
  // well under the ceiling on its own, so this only fails on the running
  // total.
  assert.throws(() => reader.read('c.json'), ZipTooLargeError);
});

test('names() walks the central directory without decompressing anything, whatever a member declares', () => {
  const bytes = inflatingTo('huge.json', 65 * 1024 * 1024);
  const reader = openZip(bytes, 1_000_000);
  assert.deepEqual(reader.names(), ['huge.json']);
});

test('read() of a name the zip does not carry is null, not a refusal', () => {
  const bytes = zipSync({ 'a.json': [strToU8('a'), { level: 0 }] });
  const reader = openZip(bytes, 1_000_000);
  assert.equal(reader.read('missing.json'), null);
});

test('reading the same member twice bills the running total once, not twice', () => {
  // The real shape this guards: daylioBackup.ts's preview sniffs an
  // asset's bytes once (to pick an extension), and a later commit reads
  // the same asset again to write it - through the same reader, since the
  // preview's own closures are what the commit calls. A ceiling that
  // billed both reads would refuse a backup for double what it actually
  // holds.
  const bytes = zipSync({
    'a.json': [strToU8('a'.repeat(200)), { level: 0 }],
    'b.json': [strToU8('b'.repeat(200)), { level: 0 }]
  });
  const reader = openZip(bytes, 500);

  const first = reader.read('a.json')!;
  assert.equal(first.length, 200);
  // Would be 200 + 200 + 200 = 600 > 500 if the first member were billed
  // again here - it must not be, so the real total (200 + 200 = 400)
  // stays under the ceiling.
  assert.strictEqual(reader.read('a.json'), first);
  assert.equal(reader.read('b.json')!.length, 200);
});

/** Rename b.txt in both ZIP headers; zipSync's object input cannot encode duplicates. */
function duplicateMembers(): Uint8Array {
  const bytes = zipSync({
    'a.txt': [strToU8('aaaaaaaa'), { level: 6 }],
    'b.txt': [strToU8('bbbbbbbb'), { level: 6 }],
    'c.txt': [strToU8('c'), { level: 6 }]
  });
  for (let i = 0; i + 46 < bytes.length; i++) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + i);
    const signature = view.getUint32(0, true);
    const nameOffset = signature === 0x04034b50 ? 30 : signature === 0x02014b50 ? 46 : 0;
    if (nameOffset && bytes[i + nameOffset] === 0x62) bytes[i + nameOffset] = 0x61;
  }
  return bytes;
}

test('two duplicate eight-byte members are rejected before any read under a ten-byte ceiling', () => {
  assert.throws(() => openZip(duplicateMembers(), 10), /duplicate ZIP member name/);
});

for (const requestedName of ['a.txt', 'c.txt', 'missing.txt']) {
  test(`duplicates reject reads starting with ${requestedName}, even above their total size`, () => {
    assert.throws(() => openZip(duplicateMembers(), 100).read(requestedName), /duplicate ZIP member name/);
  });
}

test('duplicate validation precedes decompression of either duplicate payload', () => {
  const bytes = duplicateMembers();
  // Unsupported compression would throw if either duplicate reached decompression.
  for (let i = 0; i + 46 < bytes.length; i++) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + i);
    if (view.getUint32(0, true) === 0x02014b50 && bytes[i + 46] === 0x61) {
      view.setUint16(10, 99, true);
    }
  }
  assert.throws(() => unzipSync(bytes), /unknown compression type/);
  assert.throws(() => openZip(bytes, 100), /duplicate ZIP member name/);
});

test('many distinct members exhaust the shared budget without charging cached reads again', () => {
  const bytes = zipSync(Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => [`${i}.txt`, strToU8('12345678')])
  ));
  const reader = openZip(bytes, 10 * 8);
  assert.equal(reader.names().length, 100);
  for (let i = 0; i < 10; i++) {
    const first = reader.read(`${i}.txt`)!;
    assert.equal(first.length, 8);
    assert.strictEqual(reader.read(`${i}.txt`), first);
  }
  assert.throws(() => reader.read('10.txt'), ZipTooLargeError);
  assert.throws(() => reader.read('99.txt'), ZipTooLargeError);
});

test('prefix sniffing leaves assets uncached and bills each member once', () => {
  const bytes = zipSync({
    'before.bin': new Uint8Array(1024 * 1024),
    'photo.bin': new Uint8Array(1024 * 1024).fill(42),
    'after.bin': new Uint8Array(1024 * 1024)
  });
  const reader = openZip(bytes, 3 * 1024 * 1024);
  const first = reader.readPrefix('photo.bin', 12)!;
  assert.equal(first.length, 12);
  assert.deepEqual([...first], Array(12).fill(42));
  first.fill(0);
  assert.deepEqual([...reader.readPrefix('photo.bin', 12)!], Array(12).fill(42));
  assert.equal(reader.read('photo.bin')!.length, 1024 * 1024);
  assert.equal(reader.read('before.bin')!.length, 1024 * 1024);
  assert.equal(reader.read('after.bin')!.length, 1024 * 1024);
});

test('prefix sniffing refuses a forged oversized member before inflating', () => {
  assert.throws(() => openZip(inflatingTo('photo.bin', 65 * 1024 * 1024), 100).readPrefix('photo.bin', 12), ZipTooLargeError);
});

for (const level of [0, 6] as const) {
  test(`prefix sniffing reads only the selected member's range (compression ${level})`, () => {
    const bytes = zipSync({
      'before.bin': [new Uint8Array(256 * 1024), { level: 0 }],
      'photo.bin': [new Uint8Array(128 * 1024).fill(42), { level }],
      'after.bin': [new Uint8Array(256 * 1024), { level: 0 }]
    });
    const ranges: [number, number][] = [];
    const observed = new Proxy(bytes, {
      get(target, property) {
        if (property === 'subarray') return (start: number, end: number) => {
          ranges.push([start, end]);
          return target.subarray(start, end);
        };
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
    const reader = openZip(observed);
    ranges.length = 0;
    const prefix = reader.readPrefix('photo.bin', 12)!;
    assert.deepEqual([...prefix], Array(12).fill(42));
    assert.ok(ranges.length > 0);
    assert.ok(ranges.every(([start, end]) => start > 256 * 1024 && end - start <= 1024),
      'prefix reads must not traverse preceding members or submit unbounded compressed chunks');
    prefix.fill(0);
    assert.deepEqual([...reader.readPrefix('photo.bin', 12)!], Array(12).fill(42));
  });
}

function descriptorZip(deflate: boolean, signed: boolean): Uint8Array {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => { if (error) throw error; chunks.push(chunk); });
  const member = deflate ? new ZipDeflate('photo.bin') : new ZipPassThrough('photo.bin');
  zip.add(member);
  member.push(new Uint8Array(4096).fill(42), true);
  zip.end();
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  if (signed) return bytes;
  const view = new DataView(bytes.buffer);
  const central = view.getUint32(bytes.length - 6, true);
  assert.equal(view.getUint32(central - 16, true), 0x08074b50);
  const unsigned = new Uint8Array(bytes.length - 4);
  unsigned.set(bytes.subarray(0, central - 16));
  unsigned.set(bytes.subarray(central - 12), central - 16);
  new DataView(unsigned.buffer).setUint32(unsigned.length - 6, central - 4, true);
  return unsigned;
}

for (const deflate of [false, true]) {
  for (const signed of [false, true]) {
    test(`central ranges preserve ${deflate ? 'deflated' : 'stored'} ${signed ? 'signed' : 'unsigned'} descriptors`, () => {
      const bytes = descriptorZip(deflate, signed);
      const reader = openZip(bytes);
      assert.deepEqual(reader.readPrefix('photo.bin', 12), unzipSync(bytes)['photo.bin'].subarray(0, 12));
      assert.deepEqual(reader.read('photo.bin'), new Uint8Array(4096).fill(42));
    });
  }
}

function zip64(level: 0 | 6): Uint8Array {
  const bytes = zipSync({ 'photo.bin': [new Uint8Array(4096).fill(42), { level, extra: { 0x7a7a: new Uint8Array(24) } }] });
  const original = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  const central = original.getUint32(end + 16, true);
  const compressed = original.getUint32(central + 20, true);
  const extra = central + 46 + original.getUint16(central + 28, true);
  original.setUint16(extra, 1, true); // fflate 0.8.4 refuses a caller-supplied ZIP64 extra id, so rename one
  original.setUint32(extra + 4, 4096, true);
  original.setUint32(extra + 12, compressed, true);
  original.setUint32(extra + 20, 0, true);
  original.setUint32(central + 20, 0xffffffff, true);
  original.setUint32(central + 24, 0xffffffff, true);
  original.setUint32(central + 42, 0xffffffff, true);
  const result = new Uint8Array(bytes.length + 76);
  result.set(bytes.subarray(0, end));
  result.set(bytes.subarray(end), end + 76);
  const view = new DataView(result.buffer);
  view.setUint32(end, 0x06064b50, true);
  view.setUint32(end + 4, 44, true);
  view.setUint32(end + 24, 1, true);
  view.setUint32(end + 32, 1, true);
  view.setUint32(end + 40, end - central, true);
  view.setUint32(end + 48, central, true);
  view.setUint32(end + 56, 0x07064b50, true);
  view.setUint32(end + 64, end, true);
  view.setUint32(end + 72, 1, true);
  return result;
}

for (const level of [0, 6] as const) {
  test(`ZIP64 offsets and sizes preserve prefix and complete reads (compression ${level})`, () => {
    const bytes = zip64(level);
    assert.equal(unzipSync(bytes)['photo.bin'].length, 4096, 'fixture is accepted by the existing decoder');
    const reader = openZip(bytes);
    assert.deepEqual(reader.readPrefix('photo.bin', 12), new Uint8Array(12).fill(42));
    assert.deepEqual(reader.read('photo.bin'), new Uint8Array(4096).fill(42));
  });
}

test('prefix and full reads share the declared cumulative ceiling', () => {
  const reader = openZip(zipSync({ a: new Uint8Array(8), b: new Uint8Array(8) }), 10);
  assert.equal(reader.readPrefix('a', 2)!.length, 2);
  assert.equal(reader.read('a')!.length, 8);
  assert.throws(() => reader.readPrefix('b', 2), ZipTooLargeError);
  assert.equal(reader.readPrefix('missing', 2), null);
});

test('prefix sniffing refuses truncated member ranges and corrupt deflate streams', () => {
  const bytes = zipSync({ a: [strToU8('valid content'), { level: 6 }] });
  const view = new DataView(bytes.buffer);
  const central = view.getUint32(bytes.length - 6, true);
  const truncated = bytes.slice();
  new DataView(truncated.buffer).setUint32(central + 20, bytes.length, true);
  assert.throws(() => openZip(truncated).readPrefix('a', 12), ZipFormatError);
  const corrupt = bytes.slice();
  corrupt[31] = 7; // Reserved DEFLATE block type at the local payload start.
  assert.throws(() => openZip(corrupt).readPrefix('a', 12));
  assert.throws(() => openZip(bytes.subarray(0, bytes.length - 10)));
});

/* ---- input budget ---- */

const MIB = 1024 * 1024;

test('a member declaring more than the per-member limit is refused before fflate allocates it', () => {
  // 65 MiB of zeros in a few dozen KB, past a 64 MiB member limit. A real
  // 257 MiB member would cross the default 256 MiB limit but costs a quarter
  // of a gigabyte to build, and fflate 0.8.4 refuses a bigger claim than
  // 1032 times the compressed size.
  const reader = openZip(inflatingTo('backup.daylio', 65 * MIB), undefined, { memberBytes: 64 * MIB });
  assert.throws(() => reader.read('backup.daylio'), ZipTooLargeError);
  assert.throws(() => reader.readPrefix('backup.daylio', 12), ZipTooLargeError);
});

test('the default per-member ceiling applies when no options are passed', () => {
  // A stored member is not subject to fflate's 1032 to 1 check, so a few bytes on disk can
  // claim 257 MiB (one over the default 256 MiB) without building anything that large.
  const bytes = zipSync({ 'backup.daylio': [strToU8('tiny'), { level: 0 }] });
  const signature = [0x50, 0x4b, 0x01, 0x02];
  const at = bytes.findIndex((_, i) => signature.every((byte, j) => bytes[i + j] === byte));
  new DataView(bytes.buffer, bytes.byteOffset + at + 24, 4).setUint32(0, 257 * MIB, true);
  const reader = openZip(bytes);
  assert.throws(() => reader.read('backup.daylio'), ZipTooLargeError);
  assert.throws(() => reader.readPrefix('backup.daylio', 4), ZipTooLargeError);
});

test('a read can name a tighter limit than the reader default', () => {
  const reader = openZip(inflatingTo('backup.daylio', 65 * MIB));
  assert.throws(() => reader.read('backup.daylio', 64 * MIB), ZipTooLargeError);
});

test('members that each fit a member limit are refused once together they pass the total', () => {
  const bytes = zipSync({
    'a.bin': [strToU8('a'.repeat(300)), { level: 0 }],
    'b.bin': [strToU8('b'.repeat(300)), { level: 0 }]
  });
  const reader = openZip(bytes, 500, { memberBytes: 400 });
  assert.equal(reader.read('a.bin')!.length, 300);
  assert.throws(() => reader.read('b.bin'), ZipTooLargeError);
});

test('a zip over the entry limit is refused while its directory is scanned', () => {
  const members: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (let i = 0; i <= 20_000; i++) members[`m${i}`] = [new Uint8Array(0), { level: 0 }];
  assert.throws(() => openZip(zipSync(members)), ZipTooLargeError);
  assert.throws(() => openZip(zipSync({ a: [strToU8('a'), { level: 0 }], b: [strToU8('b'), { level: 0 }] }), 1000, { entries: 1 }), ZipTooLargeError);
});

test('an overlong entry name, or too many name bytes in total, is refused', () => {
  assert.throws(() => openZip(zipSync({ ['n'.repeat(1025)]: [strToU8('a'), { level: 0 }] })), ZipTooLargeError);
  const members: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (let i = 0; i < 5000; i++) members[`${'n'.repeat(900)}${i}`] = [new Uint8Array(0), { level: 0 }];
  assert.throws(() => openZip(zipSync(members)), ZipTooLargeError);
});

test('a zip at the entry limit with ordinary names still opens', () => {
  const members: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (let i = 0; i < 20_000; i++) members[`/assets/photos/2026/1/${String(i).padStart(32, '0')}`] = [new Uint8Array(0), { level: 0 }];
  assert.equal(openZip(zipSync(members)).names().length, 20_000);
});

test('a member first accepted by a prefix read still meets a tighter limit on a later full read', () => {
  const reader = openZip(inflatingTo('backup.daylio', 65 * MIB));
  reader.readPrefix('backup.daylio', 12);
  assert.throws(() => reader.read('backup.daylio', 64 * MIB), ZipTooLargeError);
});
