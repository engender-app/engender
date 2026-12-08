/* Packing and unpacking an archive: the payload and the photo files on one side, the framed
   container (container.ts) on the other.

   The body is the payload as JSON behind its own length, then every photo file it names,
   back to back, in manifest order. Nothing is base64'd - the whole point of a binary
   container is that a photo can travel as bytes rather than as a third more bytes of text -
   and nothing describes a file twice: the manifest inside the JSON says how long each one
   is, which is also what settles the chunk count before the first chunk is encrypted
   (ADR-0007).

   Both directions are streams. Packing holds one photo and one chunk; unpacking hands
   photos over one at a time as the body reaches them, so can write each file as it arrives
   instead of holding a restored journal's worth of images in memory. */

import { DecryptionFailedError } from '../../crypto/aesGcm';
import { deriveKey, randomSalt } from '../../crypto/argon2id';
import { resolveCredentialProfile } from '../../crypto/credential-consumers';
import type { Argon2Params } from '../../crypto/params';
import {
  CHUNK_SIZE,
  byteReader,
  chunkCountFor,
  frameArchive,
  readArchiveHeader,
  unframeArchive,
} from './container';
import { decodeArchive, encodeArchive } from './codec';
import type { ArchiveFile, ArchiveJournal, ArchivePayload, PortablePreferences } from './payload';

/** What an export is made of: the journal's snapshot, the preferences that
    travel with it (ADR-0003), and a way to read one photo file at a time. */
export interface ArchiveContents {
  journal: ArchiveJournal;
  preferences: PortablePreferences;
  files: ArchiveFile[];
  readFile(name: string): Promise<Uint8Array>;
  /** Optional batched read. Results align with `names`; null means missing. */
  readFiles?(names: string[]): Promise<(Uint8Array | null)[]>;
}

export interface OpenedArchive {
  payload: ArchivePayload;
  /** The photo files, in the order the manifest names them, as the body
      reaches them. Consuming this to the end is what proves the archive
      was whole: the chunk count and the tags are only checked as the
      bytes go past. */
  files: AsyncGenerator<{ name: string; bytes: Uint8Array<ArrayBuffer> }>;
}

export type KeyDerivation = (
  salt: Uint8Array<ArrayBuffer>,
  kdf: Argon2Params
) => Promise<Uint8Array<ArrayBuffer>>;

/** Watching a pack that is already under way. Both halves are optional and neither changes what comes out:
    an export packed without them is byte for byte the one packed with. */
export interface PackWatch {
  /** Plaintext body bytes handed to the encryptor, against the body's
      whole length. The total is known before the first chunk, because it
      is what settles the chunk count (ADR-0007), and it never moves.

      Bytes rather than photos, because a journal whose photos are all
      thumbnails and one that is mostly full-size JPEG are the same number
      of photos and very different amounts of work - and because the
      payload's own JSON is real work too on a decade of entries. */
  onProgress?(done: number, total: number): void;
  /** Stops the pack. Safe at any point: an interrupted export has written
      nothing to the journal, so cancelling only means trying again.
      The abort surfaces to the caller as an AbortError from
      whatever is draining the generator. */
  signal?: AbortSignal;
}

/* An archive may be exported with the password left empty, and hash-wasm refuses an empty
   Argon2 password. Such a file is meant to open for anyone, so it is sealed under this
   fixed phrase instead, and an empty field opens it again. Older archives required non-empty passwords and derive as before. */
const NO_PASSWORD = 'engender archive without a password';

/* A typed password is the same visible text precomposed (NFC) or decomposed (NFD), so new
   archives derive from the NFC form. Opening tries NFC first and, when that is refused and
   differs from what was typed, the typed string, which is how archives made before this
   were sealed. */
function archiveSecret(password: string): string {
  return password === '' ? NO_PASSWORD : password.normalize('NFC');
}

export async function* packArchive(
  contents: ArchiveContents,
  keyOrPassword: string | KeyDerivation,
  kdf: Argon2Params = resolveCredentialProfile('archive-export'),
  watch: PackWatch = {}
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  watch.signal?.throwIfAborted();
  const encoded = await encodeArchive(contents);

  const salt = randomSalt();
  const key =
    typeof keyOrPassword === 'function'
      ? await keyOrPassword(salt, kdf)
      : await deriveKey(archiveSecret(keyOrPassword), salt, kdf);

  yield* frameArchive(
    key,
    {
      formatVersion: encoded.formatVersion,
      kdf,
      salt,
      chunkSize: CHUNK_SIZE,
      totalChunks: chunkCountFor(encoded.bodyLength, CHUNK_SIZE)
    },
    watched(encoded.body, encoded.bodyLength, watch)
  );
}

/* Counted on the way in rather than on the way out: what comes out of
   frameArchive is ciphertext plus a header and a tag per chunk, so its
   lengths would report against a total the body's own length is not. The
   count leads the encryption by at most one chunk, which is the shape of
   every streamed progress report. */
async function* watched(
  body: AsyncGenerator<Uint8Array>,
  bodyLength: number,
  watch: PackWatch
): AsyncGenerator<Uint8Array> {
  let done = 0;
  watch.onProgress?.(0, bodyLength);
  for await (const piece of body) {
    watch.signal?.throwIfAborted();
    done += piece.length;
    watch.onProgress?.(done, bodyLength);
    yield piece;
  }
}

/** Reads an archive far enough to hand back its payload. The header is
    checked first, so an unknown format is refused before the password is
    put anywhere near a key derivation that takes a second. */
export async function openArchive(
  source: AsyncIterable<Uint8Array>,
  keyOrPassword: string | KeyDerivation,
  /** The second try for a derivation: how an older build derived the same secret. */
  asSavedDerivation?: KeyDerivation
): Promise<OpenedArchive> {
  const first = typeof keyOrPassword === 'function' ? keyOrPassword : archiveSecret(keyOrPassword);
  const retryable =
    typeof keyOrPassword === 'function'
      ? asSavedDerivation
      : keyOrPassword !== '' && first !== keyOrPassword
        ? keyOrPassword
        : undefined;
  if (retryable === undefined) return openArchiveOnce(source, first);
  /* The typed password changes under NFC, so an archive made before normalization may be
     sealed under the typed form. The payload is read, and so authenticated, before the first
     try returns; the bytes pulled until then are kept so the second try can read them again.
     That is the payload's own size, which openArchive holds in memory anyway. */
  const iterator = source[Symbol.asyncIterator]();
  const pulled: Uint8Array[] = [];
  let recording = true;
  const recorded: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        const next = await iterator.next();
        if (!next.done && recording) pulled.push(next.value);
        return next;
      }
    })
  };
  let handedOver = false;
  try {
    try {
      const opened = await openArchiveOnce(recorded, first);
      handedOver = true;
      return opened;
    } catch (error) {
      if (!(error instanceof DecryptionFailedError)) throw error;
    }
    recording = false;
    const replay = pulled.splice(0);
    async function* again(): AsyncGenerator<Uint8Array> {
      yield* replay;
      for (let next = await iterator.next(); !next.done; next = await iterator.next()) yield next.value;
    }
    const opened = await openArchiveOnce(again(), retryable);
    handedOver = true;
    return opened;
  } finally {
    recording = false;
    pulled.length = 0;
    if (!handedOver) await iterator.return?.();
  }
}

async function openArchiveOnce(
  source: AsyncIterable<Uint8Array>,
  keyOrSecret: string | KeyDerivation
): Promise<OpenedArchive> {
  const reader = byteReader(source);
  const { header, headerBytes } = await readArchiveHeader(reader);
  const kdf = resolveCredentialProfile('archive-import', { persistedParams: header.kdf });
  /* A derivation is the saved backup password behind the Android bridge (folder sync), the
     same door packing an auto-export uses. */
  const key = typeof keyOrSecret === 'function'
    ? await keyOrSecret(header.salt, kdf)
    : await deriveKey(keyOrSecret, header.salt, kdf, { mainThread: false });
  const plaintext = byteReader(unframeArchive(reader, header, headerBytes, key));
  return decodeArchive(plaintext, header.formatVersion);
}
