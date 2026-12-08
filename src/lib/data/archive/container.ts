/* Archive container (ADR-0007). Read the plaintext version and KDF
   parameters before key derivation. The body streams in roughly
   1 MB AES-256-GCM chunks, each with its own nonce.

   Authenticate the full header and chunk index as AAD. The authenticated
   count, salt and KDF parameters bind the prefix and detect missing,
   reordered or relabeled chunks. `codec.ts` versions the body and
   `pack.ts` selects its codec. Streaming bounds buffering per chunk. */

import { DecryptionFailedError, open, seal, SEAL_OVERHEAD } from '../../crypto/aesGcm';
import { ARCHIVE_ARGON2_MAX_PARAMS, type Argon2Params } from '../../crypto/params';
import { ARCHIVE_FORMAT_VERSION, MAX_PAYLOAD_JSON_BYTES } from './codec';
import { CorruptArchiveError, u32 } from './wire';

/** "GDIARY". Ahead of the version, so a file from a format that changes
    everything after byte 6 is still recognisably one of ours. */
const MAGIC = new Uint8Array([0x47, 0x44, 0x49, 0x41, 0x52, 0x59]);

/** magic, u16 format version, u32 header JSON length. */
const PREFIX_LENGTH = MAGIC.length + 2 + 4;

/** A header this long is not one of ours, whatever the magic says; the
    length is read off an untrusted file and allocated against. */
const MAX_HEADER_JSON = 64 * 1024;

export { ARCHIVE_FORMAT_VERSION } from './codec';

/** Import work budget for the numbers a header carries, which are read
    before anything is authenticated. The app has only ever written
    CHUNK_SIZE chunks; the floor leaves room for tests and future tuning
    while keeping a hostile file from asking for one decryption per byte. */
export const MIN_CHUNK_SIZE = 64 * 1024;

/** Largest body a header may declare. Chunk count times chunk size must stay
    within it, which at the floor is 131072 chunks and at 1 MiB is 8192. */
export const MAX_ARCHIVE_BODY_BYTES = 8 * 1024 * 1024 * 1024;

/** Roughly 1 MB (ADR-0007). Small enough that peak memory stays bounded on
    a phone, large enough that the 28 bytes of nonce and tag per chunk are
    noise. */
export const CHUNK_SIZE = 1024 * 1024;

export const ARCHIVE_FILE_EXTENSION = '.gnd';

/** What backups were called before they became `.gnd`, after the app's first name. Older
    files and the backups of a phone on an older build still carry it, so whatever finds
    backups by name takes both. Restore reads the contents, never the name. Android keeps
    the same pair in FolderArchives.java. */
export const LEGACY_ARCHIVE_FILE_EXTENSION = '.ttbackup';

/** The file is not something this build can read at all: not an archive,
    or an archive from a later format version. Distinct from a decryption
    failure because it is decided from the plaintext header, which anyone
    holding the file can read anyway - so saying so tells an attacker
    nothing and tells the user something useful. */
/** Which of the two refusals it was. The screen picks its wording from this
    rather than from the message: the message is a diagnostic and stays
    English for the console, while the sentence a person reads has to exist
    in both catalogues. */
type UnsupportedArchiveKind = 'not-an-archive' | 'newer-version';

export class UnsupportedArchiveError extends Error {
  readonly kind: UnsupportedArchiveKind;

  constructor(kind: UnsupportedArchiveKind, message: string) {
    super(message);
    this.name = 'UnsupportedArchiveError';
    this.kind = kind;
  }
}

/* ArchiveHeader stays exported only for its own test. */
export interface ArchiveHeader {
  formatVersion: number;
  kdf: Argon2Params;
  salt: Uint8Array<ArrayBuffer>;
  chunkSize: number;
  totalChunks: number;
}

/** Byte pieces held until enough have arrived to hand `n` of them over.
    Shared by the reader below and the re-chunker: both take a stream whose
    pieces are whatever size the source felt like and cut it at sizes of
    their own. */
class Buffered {
  #pieces: Uint8Array[] = [];
  length = 0;

  push(piece: Uint8Array): void {
    this.#pieces.push(piece);
    this.length += piece.length;
  }

  /** The first `n` bytes, as one array. `n` must not exceed `length`. */
  take(n: number): Uint8Array<ArrayBuffer> {
    const taken = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      const piece = this.#pieces[0];
      const wanted = Math.min(piece.length, n - at);
      taken.set(piece.subarray(0, wanted), at);
      at += wanted;
      if (wanted === piece.length) this.#pieces.shift();
      else this.#pieces[0] = piece.subarray(wanted);
    }
    this.length -= n;
    return taken;
  }
}

export interface ByteReader {
  /** Exactly `n` bytes, or CorruptArchiveError if the stream ends first. */
  readExactly(n: number): Promise<Uint8Array<ArrayBuffer>>;
  /** Up to `n` bytes, or fewer if the stream ends first. */
  readAtMost(n: number): Promise<Uint8Array<ArrayBuffer>>;
  /** True when the stream has no bytes left. Pulls from the source to find
      out, so it also runs whatever checks the source makes on its way to
      being exhausted. */
  atEnd(): Promise<boolean>;
}

export function byteReader(source: AsyncIterable<Uint8Array>): ByteReader {
  const iterator = source[Symbol.asyncIterator]();
  const buffered = new Buffered();
  let done = false;

  const pull = async (): Promise<boolean> => {
    if (done) return false;
    const next = await iterator.next();
    if (next.done) {
      done = true;
      return false;
    }
    buffered.push(next.value);
    return true;
  };

  return {
    async readExactly(n) {
      while (buffered.length < n) {
        if (!(await pull())) throw new CorruptArchiveError(`the file ends after ${buffered.length} of ${n} bytes`);
      }
      return buffered.take(n);
    },

    async readAtMost(n) {
      while (buffered.length < n && (await pull()));
      return buffered.take(Math.min(n, buffered.length));
    },

    async atEnd() {
      while (buffered.length === 0 && (await pull()));
      return buffered.length === 0;
    }
  };
}

/** Everything an async iterable of byte pieces yields, as one array. The
    whole point of the format is not needing this, and the delivery path
    does not - it hands the pieces to a Blob one at a time. This is for the
    tests and the browser probe, which assert against whole archives. */
export async function collect(source: AsyncIterable<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const buffered = new Buffered();
  for await (const piece of source) buffered.push(piece);
  return buffered.take(buffered.length);
}

/** How many chunks a body of `length` bytes takes. The count goes in the
    header, so the caller has to know the body's length before framing it. */
export function chunkCountFor(length: number, chunkSize: number): number {
  return Math.ceil(length / chunkSize);
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function encodeHeader(header: ArchiveHeader): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(
    JSON.stringify({
      kdf: header.kdf,
      salt: base64(header.salt),
      chunkSize: header.chunkSize,
      totalChunks: header.totalChunks
    })
  );
  const bytes = new Uint8Array(PREFIX_LENGTH + json.length);
  bytes.set(MAGIC, 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(MAGIC.length, header.formatVersion);
  view.setUint32(MAGIC.length + 2, json.length);
  bytes.set(json, PREFIX_LENGTH);
  return bytes;
}

/** The plaintext header, and the exact bytes it was read from - the AAD is
    those bytes, so they cannot be re-encoded and have to be carried. */
export async function readArchiveHeader(
  reader: ByteReader
): Promise<{ header: ArchiveHeader; headerBytes: Uint8Array<ArrayBuffer> }> {
  const prefix = await reader.readExactly(PREFIX_LENGTH).catch(() => {
    throw new UnsupportedArchiveError('not-an-archive', 'this file is not a engender archive');
  });
  if (!MAGIC.every((byte, i) => prefix[i] === byte)) {
    throw new UnsupportedArchiveError('not-an-archive', 'this file is not a engender archive');
  }

  const view = new DataView(prefix.buffer, prefix.byteOffset);
  const formatVersion = view.getUint16(MAGIC.length);
  // Asymmetric on purpose (ADR-0007): a lower version is migrated after
  // the body is read, a higher one is refused here, before a key is
  // derived - this build cannot know what it would be agreeing to.
  if (formatVersion > ARCHIVE_FORMAT_VERSION) {
    throw new UnsupportedArchiveError('newer-version', 'this archive was made by a newer version of the app');
  }
  if (formatVersion < 1) throw new UnsupportedArchiveError('not-an-archive', 'this file is not a engender archive');

  const jsonLength = view.getUint32(MAGIC.length + 2);
  if (jsonLength > MAX_HEADER_JSON) throw new CorruptArchiveError('the archive header is not readable');
  const json = await reader.readExactly(jsonLength);

  const header = { formatVersion, ...parseHeaderJson(json) };
  return { header, headerBytes: concat(prefix, json) };
}

function parseHeaderJson(json: Uint8Array): Omit<ArchiveHeader, 'formatVersion'> {
  let parsed: { kdf?: Argon2Params; salt?: string; chunkSize?: number; totalChunks?: number } | null;
  try {
    parsed = JSON.parse(new TextDecoder().decode(json));
  } catch {
    throw new CorruptArchiveError('the archive header is not readable');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CorruptArchiveError('the archive header is not readable');
  }

  const { kdf, salt, chunkSize, totalChunks } = parsed;
  const counts = [kdf?.memorySize, kdf?.iterations, kdf?.parallelism, kdf?.hashLength, chunkSize, totalChunks];
  // Checked here rather than left to the KDF and the chunk loop: these
  // numbers come off a file from anywhere, and they are allocated against.
  if (typeof salt !== 'string' || !counts.every((n) => Number.isInteger(n) && (n as number) > 0)) {
    throw new CorruptArchiveError('the archive header is not readable');
  }
  if (chunkSize! < MIN_CHUNK_SIZE || totalChunks! * chunkSize! > MAX_ARCHIVE_BODY_BYTES) {
    throw new CorruptArchiveError('the archive header is not readable');
  }
  if (chunkSize! > CHUNK_SIZE * 16) throw new CorruptArchiveError('the archive header is not readable');
  if (kdf!.memorySize > ARCHIVE_ARGON2_MAX_PARAMS.memorySize || kdf!.iterations > ARCHIVE_ARGON2_MAX_PARAMS.iterations
    || kdf!.hashLength !== ARCHIVE_ARGON2_MAX_PARAMS.hashLength || kdf!.parallelism > ARCHIVE_ARGON2_MAX_PARAMS.parallelism) {
    throw new CorruptArchiveError('the archive header is not readable');
  }

  let saltBytes: Uint8Array<ArrayBuffer>;
  try {
    saltBytes = fromBase64(salt);
  } catch {
    throw new CorruptArchiveError('the archive header is not readable');
  }

  return { kdf: kdf!, salt: saltBytes, chunkSize: chunkSize!, totalChunks: totalChunks! };
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const both = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
}

function aadFor(headerBytes: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  return concat(headerBytes, u32(index));
}

export { CorruptArchiveError, u32 } from './wire';

/** Re-cuts a stream of arbitrary pieces into pieces of exactly `size`,
    plus whatever is left at the end. */
async function* rechunk(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const buffered = new Buffered();
  for await (const piece of source) {
    buffered.push(piece);
    while (buffered.length >= size) yield buffered.take(size);
  }
  if (buffered.length > 0) yield buffered.take(buffered.length);
}

/** The whole archive: the header, then the body in framed chunks. The
    header has to be complete before the first chunk is encrypted, so the
    caller resolves the body's length first (chunkCountFor). A body that
    turns out to be a different length than that is refused rather than
    written - the alternative is an archive nothing can read back. */
export async function* frameArchive(
  key: Uint8Array<ArrayBuffer>,
  header: ArchiveHeader,
  body: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const headerBytes = encodeHeader(header);
  yield headerBytes;

  let index = 0;
  for await (const chunk of rechunk(body, header.chunkSize)) {
    if (index >= header.totalChunks) throw new Error('the archive body is longer than its header declares');
    yield await seal(key, chunk, aadFor(headerBytes, index));
    index += 1;
  }
  if (index !== header.totalChunks) throw new Error('the archive body is shorter than its header declares');
}

/** The decrypted body, chunk by chunk. Every chunk but the last is exactly
    `chunkSize` plaintext, so their framed lengths are known; the last one
    may be shorter. Extra bytes beyond a full final frame are refused before
    decryption; appended bytes within that limit fail authentication. */
export async function* unframeArchive(
  reader: ByteReader,
  header: ArchiveHeader,
  headerBytes: Uint8Array,
  key: Uint8Array<ArrayBuffer>
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  for (let index = 0; index < header.totalChunks; index++) {
    const last = index === header.totalChunks - 1;
    const framed = last
      ? await reader.readAtMost(SEAL_OVERHEAD + header.chunkSize)
      : await reader.readExactly(SEAL_OVERHEAD + header.chunkSize);
    if (last && !(await reader.atEnd())) {
      throw new CorruptArchiveError('the final archive chunk exceeds its declared size');
    }
    if (framed.length <= SEAL_OVERHEAD) {
      throw new CorruptArchiveError(`the archive ends before chunk ${index + 1} of ${header.totalChunks}`);
    }
    try {
      yield await open(key, framed, aadFor(headerBytes, index));
    } catch (error) {
      if (error instanceof DecryptionFailedError && (await keyIsRight(key, framed, index))) {
        throw new CorruptArchiveError(`chunk ${index + 1} of ${header.totalChunks} is damaged`);
      }
      throw error;
    }
  }
}

/** A failed tag check means a wrong key or a damaged file (cut short, flipped
    byte), and GCM cannot tell which. The key can be checked on its own. An
    earlier chunk that opened proves it. For the first chunk, the first six
    bytes read without the tag check (CTR, the keystream GCM uses from
    counter 2) are the body's u32 JSON length and `{"` only under the right
    key. */
/** `seal` puts a 12-byte nonce first. */
const NONCE_LENGTH = 12;
/** The u32 JSON length, `{` and `"`. */
const PROBE_LENGTH = 6;

async function keyIsRight(key: Uint8Array<ArrayBuffer>, framed: Uint8Array<ArrayBuffer>, index: number): Promise<boolean> {
  if (index > 0) return true;
  if (framed.length - SEAL_OVERHEAD < PROBE_LENGTH) return false;
  const counter = new Uint8Array(16);
  counter.set(framed.subarray(0, NONCE_LENGTH));
  counter[15] = 2;
  let head: Uint8Array<ArrayBuffer>;
  try {
    // A key of the wrong length is a header that lied, which reads as a wrong password like it does in decrypt().
    const cryptoKey = await crypto.subtle.importKey('raw', key, 'AES-CTR', false, ['decrypt']);
    head = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 32 }, cryptoKey, framed.subarray(NONCE_LENGTH, NONCE_LENGTH + PROBE_LENGTH))
    );
  } catch {
    return false;
  }
  const jsonLength = new DataView(head.buffer).getUint32(0);
  return head[4] === 0x7b && head[5] === 0x22 && jsonLength <= MAX_PAYLOAD_JSON_BYTES;
}
