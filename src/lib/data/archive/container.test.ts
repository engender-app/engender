import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { DecryptionFailedError, encrypt } from '../../crypto/aesGcm.ts';
import { ARCHIVE_ARGON2_PARAMS } from '../../crypto/params.ts';
import {
  ARCHIVE_FORMAT_VERSION,
  CorruptArchiveError,
  MIN_CHUNK_SIZE,
  UnsupportedArchiveError,
  byteReader,
  chunkCountFor,
  collect,
  frameArchive,
  readArchiveHeader,
  u32,
  unframeArchive,
  type ArchiveHeader
} from './container.ts';

const key = () => crypto.getRandomValues(new Uint8Array(32));
const salt = () => crypto.getRandomValues(new Uint8Array(16));

/** A body of `length` bytes, delivered in pieces that do not line up with
    any chunk boundary - the framing has to be indifferent to how the
    source happens to hand its bytes over. */
async function* body(length: number, piece = 7000): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < length; at += piece) {
    const size = Math.min(piece, length - at);
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) bytes[i] = (at + i) % 251;
    yield bytes;
  }
}

const expected = async (length: number) => collect(body(length));

const CHUNK = MIN_CHUNK_SIZE;

function headerFor(length: number, chunkSize: number): ArchiveHeader {
  return {
    formatVersion: ARCHIVE_FORMAT_VERSION,
    kdf: ARCHIVE_ARGON2_PARAMS,
    salt: salt(),
    chunkSize,
    totalChunks: chunkCountFor(length, chunkSize)
  };
}

async function framed(length: number, chunkSize = CHUNK): Promise<{ k: Uint8Array<ArrayBuffer>; bytes: Uint8Array<ArrayBuffer> }> {
  const k = key();
  return { k, bytes: await collect(frameArchive(k, headerFor(length, chunkSize), body(length))) };
}

/** Reads an archive back the way the app does: header first, then the body. */
async function unframe(k: Uint8Array<ArrayBuffer>, bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const reader = byteReader(oneShot(bytes));
  const { header, headerBytes } = await readArchiveHeader(reader);
  return collect(unframeArchive(reader, header, headerBytes, k));
}

async function* oneShot(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

/** Builds header bytes straight from a JSON object, bypassing `encodeHeader`
    and its `ArchiveHeader` typing - the malformed-header tests need to put
    values in that a well-typed caller could never construct. */
function rawHeader(json: unknown): Uint8Array<ArrayBuffer> {
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  const header = new Uint8Array(12 + bytes.length);
  header.set(new TextEncoder().encode('GDIARY'), 0);
  const view = new DataView(header.buffer);
  view.setUint16(6, ARCHIVE_FORMAT_VERSION);
  view.setUint32(8, bytes.length);
  header.set(bytes, 12);
  return header;
}

function validHeaderJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kdf: ARCHIVE_ARGON2_PARAMS,
    salt: base64(salt()),
    chunkSize: CHUNK,
    totalChunks: 1,
    ...overrides
  };
}

test('an archive framed before seal/open existed - each chunk hand-concatenated from encrypt() - still unframes', async () => {
  const k = key();
  const length = 3000;
  const chunkSize = CHUNK;
  const header = headerFor(length, chunkSize);

  // headerBytes is otherwise private to encodeHeader(); recovered off a real
  // frame rather than reimplemented, since only the chunk framing below is
  // what this test means to build the old way.
  const real = await collect(frameArchive(k, header, body(length)));
  const { headerBytes } = await readArchiveHeader(byteReader(oneShot(real)));

  const pieces: Uint8Array[] = [headerBytes];
  let index = 0;
  for await (const chunk of rechunked(body(length), chunkSize)) {
    const aad = concatBytes(headerBytes, u32(index));
    const { nonce, ciphertext } = await encrypt(k, chunk as Uint8Array<ArrayBuffer>, aad as Uint8Array<ArrayBuffer>);
    const framedChunk = new Uint8Array(nonce.length + ciphertext.length);
    framedChunk.set(nonce);
    framedChunk.set(ciphertext, nonce.length);
    pieces.push(framedChunk);
    index += 1;
  }
  const handBuilt = concatAll(pieces);

  assert.deepEqual(await unframe(k, handBuilt), await expected(length));
});

async function* rechunked(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Uint8Array> {
  let held = new Uint8Array(0);
  for await (const piece of source) {
    const combined = concatBytes(held, piece);
    let at = 0;
    while (combined.length - at >= size) {
      yield combined.subarray(at, at + size);
      at += size;
    }
    held = combined.subarray(at);
  }
  if (held.length > 0) yield held;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const both = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
}

function concatAll(pieces: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = pieces.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

test('round-trips a body that spans several chunks', async () => {
  const { k, bytes } = await framed(CHUNK * 4 + 904);
  assert.deepEqual(await unframe(k, bytes), await expected(CHUNK * 4 + 904));
});

test('round-trips a body shorter than one chunk', async () => {
  const { k, bytes } = await framed(10);
  assert.deepEqual(await unframe(k, bytes), await expected(10));
});

test('round-trips a body that is an exact multiple of the chunk size', async () => {
  const { k, bytes } = await framed(CHUNK * 4, CHUNK);
  assert.deepEqual(await unframe(k, bytes), await expected(CHUNK * 4));
});

test('the header is plaintext: magic, version, KDF parameters and salt read without a key', async () => {
  const k = key();
  const header = headerFor(CHUNK * 4 + 904, CHUNK);
  const bytes = await collect(frameArchive(k, header, body(CHUNK * 4 + 904)));

  assert.equal(new TextDecoder().decode(bytes.subarray(0, 6)), 'GDIARY');

  const { header: read } = await readArchiveHeader(byteReader(oneShot(bytes)));
  assert.equal(read.formatVersion, ARCHIVE_FORMAT_VERSION);
  assert.deepEqual(read.kdf, ARCHIVE_ARGON2_PARAMS);
  assert.deepEqual(read.salt, header.salt);
  assert.equal(read.chunkSize, CHUNK);
  assert.equal(read.totalChunks, 5);
});

test('a header asking for absurd KDF memory is refused as unreadable, before any derivation', async () => {
  const json = validHeaderJson({ kdf: { ...ARCHIVE_ARGON2_PARAMS, memorySize: ARCHIVE_ARGON2_PARAMS.memorySize * 9999 } });
  await assert.rejects(
    readArchiveHeader(byteReader(oneShot(rawHeader(json)))),
    (error: Error) => error instanceof CorruptArchiveError
  );
});

test('a header asking for absurd KDF iterations is refused as unreadable, before any derivation', async () => {
  const json = validHeaderJson({ kdf: { ...ARCHIVE_ARGON2_PARAMS, iterations: ARCHIVE_ARGON2_PARAMS.iterations * 9999 } });
  await assert.rejects(
    readArchiveHeader(byteReader(oneShot(rawHeader(json)))),
    (error: Error) => error instanceof CorruptArchiveError
  );
});

test('forged KDF output lengths are refused before derivation', async () => {
  for (const hashLength of [16, 64, 1_000_000]) {
    const json = validHeaderJson({ kdf: { ...ARCHIVE_ARGON2_PARAMS, hashLength } });
    await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(json)))), CorruptArchiveError);
  }
});

test('forged KDF parallelism above one is refused before derivation', async () => {
  for (const parallelism of [2, 4, 1_000_000]) {
    const json = validHeaderJson({ kdf: { ...ARCHIVE_ARGON2_PARAMS, parallelism } });
    await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(json)))), CorruptArchiveError);
  }
});

test('the measured two-times profile is accepted without doubling memory', async () => {
  const heavier = { memorySize: 65536, iterations: 6, parallelism: 1, hashLength: 32 };
  const json = validHeaderJson({ kdf: heavier });
  const { header } = await readArchiveHeader(byteReader(oneShot(rawHeader(json))));
  assert.deepEqual(header.kdf, heavier);
});

test('an invalid base64 salt fails as CorruptArchiveError, not a raw DOMException', async () => {
  const json = validHeaderJson({ salt: 'not valid base64!!!' });
  await assert.rejects(
    readArchiveHeader(byteReader(oneShot(rawHeader(json)))),
    (error: Error) => error instanceof CorruptArchiveError
  );
});

test('every chunk gets its own nonce', async () => {
  const { bytes } = await framed(CHUNK * 4 + 904, CHUNK);
  const nonces = new Set<string>();
  let at = 12 + headerJsonLength(bytes);
  for (let i = 0; i < 5; i++) {
    nonces.add(String(bytes.subarray(at, at + 12)));
    at += 12 + CHUNK + 16;
  }
  assert.equal(nonces.size, 5);
});

function headerJsonLength(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset).getUint32(8);
}

test('a wrong password fails, and says only that', async () => {
  const { bytes } = await framed(CHUNK * 4 + 904);
  await assert.rejects(unframe(key(), bytes), DecryptionFailedError);
});

test('a file that is not an archive is refused before anything is decrypted', async () => {
  const notAnArchive = new TextEncoder().encode('PK this is a zip, actually, and quite a long one');
  await assert.rejects(unframe(key(), notAnArchive), (error: unknown) => {
    assert.ok(error instanceof UnsupportedArchiveError);
    assert.equal(error.kind, 'not-an-archive');
    return true;
  });
});

test('a file too short to hold a header is refused as not an archive', async () => {
  await assert.rejects(unframe(key(), new Uint8Array([1, 2, 3])), (error: unknown) => {
    assert.ok(error instanceof UnsupportedArchiveError);
    assert.equal(error.kind, 'not-an-archive');
    return true;
  });
});

test('a higher format version is refused, without deriving a key or decrypting', async () => {
  const { bytes } = await framed(CHUNK * 4 + 904);
  const newer = new Uint8Array(bytes);
  new DataView(newer.buffer).setUint16(6, ARCHIVE_FORMAT_VERSION + 1);

  await assert.rejects(
    readArchiveHeader(byteReader(oneShot(newer))),
    (error: unknown) => {
      assert.ok(error instanceof UnsupportedArchiveError);
      assert.equal(error.kind, 'newer-version');
      assert.match(error.message, /newer version/);
      return true;
    }
  );
});

test('truncating the last chunk mid-way is a damaged file, the key is right', async () => {
  const { k, bytes } = await framed(CHUNK * 4 + 904, CHUNK);
  await assert.rejects(unframe(k, bytes.subarray(0, bytes.length - 200)), CorruptArchiveError);
});

test('dropping a whole chunk fails, rather than yielding a short body', async () => {
  const { k, bytes } = await framed(CHUNK * 4 + 904, CHUNK);
  // Exactly one framed chunk off the end: the bytes that remain are all
  // individually valid, so only the chunk count in the AAD catches this.
  const short = bytes.subarray(0, bytes.length - (12 + CHUNK + 16));
  await assert.rejects(unframe(k, short), (error: Error) => error instanceof CorruptArchiveError || error instanceof DecryptionFailedError);
});

test('bytes appended to the end are a damaged file, the key is right', async () => {
  const { k, bytes } = await framed(CHUNK * 4 + 904, CHUNK);
  const longer = new Uint8Array(bytes.length + 32);
  longer.set(bytes);
  await assert.rejects(unframe(k, longer), CorruptArchiveError);
});

test('an oversized final frame is refused without pulling its 8 MiB tail', async () => {
  const { k, bytes } = await framed(CHUNK);
  let pulled = 0;
  async function* oversized() {
    yield bytes;
    for (let at = 0; at < 8 * 1024 * 1024; at++) {
      pulled++;
      assert.ok(pulled <= 2, 'the reader must stop at the first extra byte');
      yield new Uint8Array(1);
    }
  }
  const reader = byteReader(oversized());
  const { header, headerBytes } = await readArchiveHeader(reader);
  await assert.rejects(collect(unframeArchive(reader, header, headerBytes, k)), CorruptArchiveError);
  assert.equal(pulled, 1);
});

// Pulls the archive one byte at a time: 1.4 s locally, over 5 s on a CI runner.
test('a final frame and oversized tail split into small pieces stop after bounded reads', { timeout: 20_000 }, async () => {
  const { k, bytes } = await framed(CHUNK);
  let pulled = 0;
  async function* pieces() {
    for (const byte of bytes) {
      pulled++;
      yield new Uint8Array([byte]);
    }
    for (let at = 0; at < 8 * 1024 * 1024; at += 17) {
      pulled += 17;
      assert.ok(pulled <= bytes.length + 34, 'the reader must not drain the tail');
      yield new Uint8Array(17);
    }
  }
  const reader = byteReader(pieces());
  const { header, headerBytes } = await readArchiveHeader(reader);
  await assert.rejects(collect(unframeArchive(reader, header, headerBytes, k)), CorruptArchiveError);
  assert.equal(pulled, bytes.length + 17);
});

test('an oversized final frame already buffered in one piece is refused', async () => {
  const { k, bytes } = await framed(CHUNK);
  const oversized = new Uint8Array(bytes.length + 8 * 1024 * 1024);
  oversized.set(bytes);
  await assert.rejects(unframe(k, oversized), CorruptArchiveError);
});

test('a final frame too short for plaintext retains its corruption failure', async () => {
  const { k, bytes } = await framed(CHUNK);
  const short = bytes.subarray(0, 12 + headerJsonLength(bytes) + 28);
  await assert.rejects(unframe(k, short), {
    name: 'CorruptArchiveError',
    message: 'the archive ends before chunk 1 of 1'
  });
});

test('a bad tag on a full final frame retains its authentication failure', async () => {
  const { k, bytes } = await framed(CHUNK);
  bytes[bytes.length - 1] ^= 0xff;
  await assert.rejects(unframe(k, bytes), DecryptionFailedError);
});

test('reordering two chunks fails authentication', async () => {
  const { k, bytes } = await framed(CHUNK * 4 + 904, CHUNK);
  const framedChunk = 12 + CHUNK + 16;
  const start = 12 + headerJsonLength(bytes);
  const swapped = new Uint8Array(bytes);
  const first = bytes.subarray(start, start + framedChunk);
  const second = bytes.subarray(start + framedChunk, start + 2 * framedChunk);
  swapped.set(second, start);
  swapped.set(first, start + framedChunk);

  await assert.rejects(unframe(k, swapped), DecryptionFailedError);
});

test('editing the chunk count in the plaintext header fails authentication', async () => {
  const { k, bytes } = await framed(CHUNK * 4 + 904, CHUNK);
  const text = new TextDecoder().decode(bytes.subarray(12, 12 + headerJsonLength(bytes)));
  const tampered = new TextEncoder().encode(text.replace('"totalChunks":5', '"totalChunks":4'));
  assert.equal(tampered.length, headerJsonLength(bytes), 'the tampered header must be the same length');
  const edited = new Uint8Array(bytes);
  edited.set(tampered, 12);

  await assert.rejects(unframe(k, edited), DecryptionFailedError);
});

test('a body longer than the header declares is refused rather than written', async () => {
  const header = headerFor(CHUNK - 24, CHUNK);
  await assert.rejects(collect(frameArchive(key(), header, body(CHUNK * 4 + 904))), /longer than/);
});

test('a body shorter than the header declares is refused rather than written', async () => {
  const header = headerFor(CHUNK * 4 + 904, CHUNK);
  await assert.rejects(collect(frameArchive(key(), header, body(CHUNK - 24))), /shorter than/);
});


for (const index of [0, 5]) {
  test(`a wrong magic byte at index ${index} is refused as not-an-archive`, async () => {
    const bytes = rawHeader(validHeaderJson());
    bytes[index] ^= 0xff;
    await assert.rejects(readArchiveHeader(byteReader(oneShot(bytes))), (error: unknown) => {
      assert.ok(error instanceof UnsupportedArchiveError);
      assert.equal(error.kind, 'not-an-archive');
      return true;
    });
  });
}

test('format version zero is refused as not-an-archive', async () => {
  const bytes = rawHeader(validHeaderJson());
  new DataView(bytes.buffer).setUint16(6, 0);
  await assert.rejects(readArchiveHeader(byteReader(oneShot(bytes))), (error: unknown) => {
    assert.ok(error instanceof UnsupportedArchiveError);
    assert.equal(error.kind, 'not-an-archive');
    return true;
  });
});

test('unreadable header JSON is refused as corrupt', async () => {
  const bytes = rawHeader(validHeaderJson());
  bytes[12] = '!'.charCodeAt(0);
  await assert.rejects(readArchiveHeader(byteReader(oneShot(bytes))), CorruptArchiveError);
});

for (const field of ['memorySize', 'iterations', 'parallelism', 'hashLength', 'chunkSize', 'totalChunks']) {
  for (const value of [0, -1, 1.5, '1', null, undefined]) {
    test(`header ${field} refuses ${String(value)} as corrupt`, async () => {
      const json = field === 'chunkSize' || field === 'totalChunks'
        ? validHeaderJson({ [field]: value })
        : validHeaderJson({ kdf: { ...ARCHIVE_ARGON2_PARAMS, [field]: value } });
      await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(json)))), CorruptArchiveError);
    });
  }
}

test('a missing KDF object is refused as corrupt', async () => {
  await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ kdf: undefined }))))), CorruptArchiveError);
});

test('a non-string salt is refused even when its coercion would be valid base64', async () => {
  for (const salt of [1234, null]) {
    await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ salt }))))), CorruptArchiveError);
  }
});

test('the chunk-size ceiling accepts 16 MiB and refuses one byte more', async () => {
  const maximum = 16 * 1024 * 1024;
  const { header } = await readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize: maximum })))));
  assert.equal(header.chunkSize, maximum);
  await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize: maximum + 1 }))))), CorruptArchiveError);
});

test('the header JSON ceiling accepts 64 KiB and refuses one byte more', async () => {
  for (const length of [64 * 1024, 64 * 1024 + 1]) {
    const bytes = new Uint8Array(12 + length).fill(0x20);
    bytes.set(rawHeader(validHeaderJson()));
    new DataView(bytes.buffer).setUint32(8, length);
    const reading = readArchiveHeader(byteReader(oneShot(bytes)));
    if (length === 64 * 1024) assert.equal((await reading).header.totalChunks, 1);
    else await assert.rejects(reading, CorruptArchiveError);
  }
});

test('the chunk-size floor accepts 64 KiB and refuses one byte less', async () => {
  const floor = MIN_CHUNK_SIZE;
  const { header } = await readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize: floor })))));
  assert.equal(header.chunkSize, floor);
  await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize: floor - 1 }))))), CorruptArchiveError);
  await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize: 1 }))))), CorruptArchiveError);
});

test('the chunk count is capped so the body cannot exceed 8 GiB, whatever the chunk size', async () => {
  const GiB = 1024 ** 3;
  for (const [chunkSize, ok] of [[1024 * 1024, 8192], [64 * 1024, 131072], [16 * 1024 * 1024, 512]] as const) {
    const { header } = await readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize, totalChunks: ok })))));
    assert.equal(header.totalChunks * header.chunkSize, 8 * GiB);
    await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize, totalChunks: ok + 1 }))))), CorruptArchiveError);
  }
  await assert.rejects(readArchiveHeader(byteReader(oneShot(rawHeader(validHeaderJson({ chunkSize: 1, totalChunks: 4_000_000 }))))), CorruptArchiveError);
});

test('a header with a one-byte chunk and millions of chunks is refused before a key is derived or a chunk is read', async () => {
  const { openArchive } = await import('./pack.ts');
  const argon2 = await import('../../crypto/argon2id.ts');
  const derive = vi.spyOn(argon2, 'deriveKey').mockRejectedValue(new Error('unexpected KDF derivation'));
  try {
    await assert.rejects(openArchive(oneShot(rawHeader(validHeaderJson({ chunkSize: 1, totalChunks: 4_000_000 }))), 'synthetic-password'), CorruptArchiveError);
    assert.equal(derive.mock.calls.length, 0);
  } finally { derive.mockRestore(); }
});

/** A body that starts like a real one: a u32 JSON length, then the JSON. */
async function* realBody(length: number): AsyncGenerator<Uint8Array> {
  const json = new TextEncoder().encode('{"a":"' + 'x'.repeat(length - 4 - 8) + '"}');
  yield u32(json.length);
  yield json;
}

async function framedReal(length: number, chunkSize = CHUNK) {
  const k = key();
  return { k, bytes: await collect(frameArchive(k, headerFor(length, chunkSize), realBody(length))) };
}

test('a final frame cut short is damaged when the key is right', async () => {
  const { k, bytes } = await framedReal(5000);
  await assert.rejects(unframe(k, bytes.subarray(0, bytes.length - 1200)), CorruptArchiveError);
});

test('a final frame cut short still reads as a wrong key when the key is wrong', async () => {
  const { bytes } = await framedReal(5000);
  await assert.rejects(unframe(key(), bytes.subarray(0, bytes.length - 1200)), DecryptionFailedError);
});

test('a flipped byte under the right key is a damaged file', async () => {
  const { k, bytes } = await framedReal(5000);
  const flipped = bytes.slice();
  flipped[flipped.length - 20] ^= 1;
  await assert.rejects(unframe(k, flipped), CorruptArchiveError);
});

test('a later final frame cut short is damaged, the earlier chunk proved the key', async () => {
  const { k, bytes } = await framedReal(CHUNK + 5000);
  await assert.rejects(unframe(k, bytes.subarray(0, bytes.length - 1200)), CorruptArchiveError);
});
