/* The web key model (ADR-0018): a random 32-byte data key encrypts the Journal; the Journal
   passphrase only wraps that key. What persists beside the ciphertext is this metadata -
   salt, the Argon2id parameter set the wrap was made with, and the AES-GCM-wrapped key -
   none of which is usable without the passphrase.

   The parameters travel in the metadata rather than being read from params.ts at unlock
   time (ADR-0013's evolvability): re-tuning the constants changes keystores created after
   the change, and every older keystore keeps unlocking with the set it was written under.

   Changing the passphrase is rewrapKeystore(): unwrap with the old, wrap with the new,
   fresh salt, same data key - the Journal itself is never re-encrypted.

   Pure over bytes and strings; where the serialized form lives is its caller's decision. */

import { encrypt, decrypt, DecryptionFailedError } from './aesGcm.ts';
import { deriveKey, randomSalt } from './argon2id.ts';
import { resolveCredentialProfile } from './credential-consumers.ts';
import type { Argon2Params } from './params.ts';
import { parseWrap, toBase64, fromBase64 } from './wrapEncoding.ts';

/* What this build writes. Version 1 is still read: it is what every installation has on
   disk, and it predates the source field below (see parseKeystore). */
const KEYSTORE_VERSION = 2;
const READABLE_VERSIONS: readonly number[] = [1, 2];
const DATA_KEY_LENGTH = 32;

/** Where the wrapping secret came from (ADR-0041). The wrap is identical
    either way - this is what tells boot which gate to draw before anything
    has been typed, and which KDF profile the secret was priced under. A
    PIN's secret is not the four digits alone: data/journal-pin.ts binds
    them to a device secret first, which is what makes four digits
    defensible at all. A biometric's is a WebAuthn PRF output
    (data/journal-biometric.ts), which needs the two public values below
    before the authenticator can be asked for it. */
export type JournalSecretSource = 'passphrase' | 'pin' | 'biometric';

const SECRET_SOURCES: readonly JournalSecretSource[] = ['passphrase', 'pin', 'biometric'];

/** Which key the PIN was bound to when this keystore was wrapped (ADR-0041). `browser` is a
    non-extractable HMAC key in the WebView's own store, which is what every build before
    that ticket wrote and what the web still writes; `keystore` is an Android Keystore
    alias, which a copy of the app's directory does not contain.

    Recorded rather than inferred from the platform, because the wrap on disk and the
    platform can disagree: an Android journal made by an older build is bound to the browser
    key until something rewraps it, and guessing would derive the secret from the wrong key
    and read as a wrong PIN. */
export type PinBinding = 'browser' | 'keystore';

const PIN_BINDINGS: readonly PinBinding[] = ['browser', 'keystore'];

/** What biometric mode needs before it has a secret at all: the
    credential to ask, and the salt to ask it about. A PRF output is a
    function of both, so neither can be re-derived and both have to be kept.
    Neither is secret - the credential id is a handle the authenticator
    hands out in the clear, and the salt is an input, not a key - so they
    travel here with the wrap's other public parameters rather than needing
    somewhere protected of their own. */
export interface BiometricHandle {
  credentialId: Uint8Array<ArrayBuffer>;
  prfSalt: Uint8Array<ArrayBuffer>;
}

/* Two consumers per source per operation (ADR-0013). The unlock rows both
   select persisted parameters, so which one is used changes no bytes - it
   keeps the registry honest about who derives what, and it is what makes
   re-tuning one profile without touching the other possible. */
const CONSUMERS = {
  passphrase: {
    setup: 'journal-passphrase-setup',
    add: 'journal-passphrase-add',
    unlock: 'journal-passphrase-unlock',
    change: 'journal-passphrase-change'
  },
  pin: {
    setup: 'journal-pin-setup',
    add: 'journal-pin-add',
    unlock: 'journal-pin-unlock',
    change: 'journal-pin-change'
  },
  /* Biometric mode has no change row and needs none: there is no secret to replace, only a
     credential to mint again, which is a change of authenticator rather than of secret and
     is out of the scope. The key stays `change` so the record shape matches the other two. */
  biometric: {
    setup: 'journal-biometric-setup',
    add: 'journal-biometric-add',
    unlock: 'journal-biometric-unlock',
    change: 'journal-biometric-add'
  }
} as const satisfies Record<JournalSecretSource, Record<string, string>>;

/** The wrap on its own: a data key sealed under a secret, plus the public
    values needed to open it again. Nothing here says where the secret came
    from or where the bytes are kept, which is what makes it the shape two
    different files can share - the access mode's keystore below, and the
    recovery wrap that ADR-0054 keeps in its own file. Extracted so there
    is one derive-and-seal in the app rather than a second one that drifts
    from it. */
export interface DataKeyWrap {
  kdf: 'argon2id';
  params: Argon2Params;
  salt: Uint8Array<ArrayBuffer>;
  nonce: Uint8Array<ArrayBuffer>;
  wrappedKey: Uint8Array<ArrayBuffer>;
}

/** Seals a data key under a secret at the given cost. The caller picks the
    cost from the credential registry, because which profile applies is a
    property of what the secret is for rather than of the sealing. */
export async function wrapDataKey(
  dataKey: Uint8Array<ArrayBuffer>,
  secret: string,
  params: Argon2Params
): Promise<DataKeyWrap> {
  const salt = randomSalt();
  const wrappingKey = await deriveKey(secret, salt, params);
  try {
    const { nonce, ciphertext } = await encrypt(wrappingKey, dataKey);
    return { kdf: 'argon2id', params, salt, nonce, wrappedKey: ciphertext };
  } finally {
    wrappingKey.fill(0);
  }
}

/** Recovers the data key, or throws DecryptionFailedError. Derives under
    the parameters the wrap was written with rather than the current
    constants (ADR-0013's evolvability), which is why they travel in it. */
export async function unwrapDataKey(
  wrap: DataKeyWrap,
  secret: string
): Promise<Uint8Array<ArrayBuffer>> {
  const wrappingKey = await deriveKey(secret, wrap.salt, wrap.params);
  try {
    return await decrypt(wrappingKey, wrap.nonce, wrap.wrappedKey);
  } finally {
    wrappingKey.fill(0);
  }
}

export interface KeystoreMetadata extends DataKeyWrap {
  version: typeof KEYSTORE_VERSION;
  secretSource: JournalSecretSource;
  /** Present exactly when `secretSource` is `'biometric'`, enforced on the
      way in and on the way out: a biometric keystore without it is a journal
      nothing can open, and that has to fail by name rather than as a wrong
      secret. Attached by the caller that minted the credential rather than
      by `wrap`, which stays blind to where a secret came from. */
  biometric?: BiometricHandle;
  /** Present exactly when `secretSource` is `'pin'`, and enforced on the way
      out for the same reason the handle above is: a PIN keystore that does
      not say which key its secret was bound to is one a later boot has to
      guess about, and the wrong guess is a journal that will not open.
      Attached by data/journal-pin.ts, which owns both bindings. */
  pinBinding?: PinBinding;
}

/** Mints a fresh random data key and wraps it under the secret. The
    returned data key goes to the database and the file stores, and only
    ever lives in memory; the metadata is what may be persisted. */
export async function createKeystore(
  secret: string,
  params?: Argon2Params,
  secretSource: JournalSecretSource = 'passphrase'
): Promise<{ metadata: KeystoreMetadata; dataKey: Uint8Array<ArrayBuffer> }> {
  const dataKey = crypto.getRandomValues(new Uint8Array(DATA_KEY_LENGTH));
  const chosen = params ?? resolveCredentialProfile(CONSUMERS[secretSource].setup);
  try {
    return { metadata: await wrap(dataKey, secret, chosen, secretSource), dataKey };
  } catch (error) {
    dataKey.fill(0);
    throw error;
  }
}

export async function wrapDataKeyWithSecret(
  dataKey: Uint8Array<ArrayBuffer>,
  secret: string,
  params?: Argon2Params,
  secretSource: JournalSecretSource = 'passphrase'
): Promise<KeystoreMetadata> {
  return wrap(dataKey, secret, params ?? resolveCredentialProfile(CONSUMERS[secretSource].add), secretSource);
}

/** Recovers the data key, or throws DecryptionFailedError - a wrong secret
    and a corrupted keystore are deliberately the same failure (aesGcm.ts),
    and callers show only "that was not right". */
export async function unlockKeystore(
  metadata: KeystoreMetadata,
  secret: string
): Promise<Uint8Array<ArrayBuffer>> {
  return (await unlockPassphraseKeystore(metadata, secret)).dataKey;
}

/** A passphrase is the same visible text whether a keyboard sends it
    precomposed (NFC) or decomposed (NFD), so new wraps derive from the NFC
    form. Nobody else's secret is touched: a PIN is digits, and the
    biometric and recovery secrets are bytes the app made. */
function sealedSecret(secret: string, source: JournalSecretSource): string {
  return source === 'passphrase' ? secret.normalize('NFC') : secret;
}

/** `unlockKeystore` that also says whether the keystore only opened under
    the typed string as it was. Passphrases set before normalization were
    derived from whatever the keyboard sent, so a passphrase keystore is
    tried as NFC first and, only if that is refused and differs from what
    was typed, as typed. The second try costs one more Argon2id run (about
    1 s at the journal profile on a phone) and happens only for text that
    NFC changes and that failed already. `rawSpelling` tells the caller to
    rewrap under NFC so later unlocks need one run. */
export async function unlockPassphraseKeystore(
  metadata: KeystoreMetadata,
  secret: string
): Promise<{ dataKey: Uint8Array<ArrayBuffer>; rawSpelling: boolean }> {
  /* Resolved and then thrown away: both unlock rows select persisted
     parameters, so this changes no bytes. What it does is keep the registry
     honest about who derives what - the row has to exist and has to name
     this source's profile, or the call throws here rather than deriving
     under whatever the metadata happened to carry. */
  resolveCredentialProfile(CONSUMERS[metadata.secretSource].unlock, { persistedParams: metadata.params });
  const sealed = sealedSecret(secret, metadata.secretSource);
  try {
    return { dataKey: await unwrapDataKey(metadata, sealed), rawSpelling: false };
  } catch (error) {
    if (sealed === secret || !(error instanceof DecryptionFailedError)) throw error;
    return { dataKey: await unwrapDataKey(metadata, secret), rawSpelling: true };
  }
}

/** Changes the secret by rewrapping the same data key: fresh salt, fresh
    nonce, current parameter constants. Throws without side effects when the
    current secret is wrong.

    Also how the access mode changes: naming a different
    `newSource` rewraps under that source's profile, and the Journal itself
    is never re-encrypted either way. Omitting it keeps the source the
    keystore already had, which is the plain change-my-secret case. */
export async function rewrapKeystore(
  metadata: KeystoreMetadata,
  currentSecret: string,
  newSecret: string,
  params?: Argon2Params,
  newSource: JournalSecretSource = metadata.secretSource
): Promise<KeystoreMetadata> {
  const dataKey = await unlockKeystore(metadata, currentSecret);
  try {
    return await wrap(dataKey, newSecret, params ?? resolveCredentialProfile(CONSUMERS[newSource].change), newSource);
  } finally {
    dataKey.fill(0);
  }
}

async function wrap(
  dataKey: Uint8Array<ArrayBuffer>,
  secret: string,
  params: Argon2Params,
  secretSource: JournalSecretSource
): Promise<KeystoreMetadata> {
  return { version: KEYSTORE_VERSION, secretSource, ...(await wrapDataKey(dataKey, sealedSecret(secret, secretSource), params)) };
}

/* --- the persisted form: JSON with base64 byte fields ------------------- */

export function serializeKeystore(metadata: KeystoreMetadata): string {
  /* The one place every persisted keystore passes through, so it is where
     biometric mode's invariant is worth enforcing: `wrap` builds metadata
     without a handle and the caller attaches one, and a path that forgot to
     would otherwise write a file that parses, names biometric mode, and
     cannot be opened by anything. Callers serialize before they truncate. */
  if (metadata.secretSource === 'biometric' && !metadata.biometric) {
    throw new KeystoreUnreadableError('a biometric keystore needs its credential id and PRF salt to be openable');
  }
  if (metadata.secretSource === 'pin' && !metadata.pinBinding) {
    throw new KeystoreUnreadableError('a PIN keystore has to name the key its PIN was bound to');
  }
  return JSON.stringify({
    version: metadata.version,
    kdf: metadata.kdf,
    secretSource: metadata.secretSource,
    params: metadata.params,
    salt: toBase64(metadata.salt),
    nonce: toBase64(metadata.nonce),
    wrappedKey: toBase64(metadata.wrappedKey),
    ...(metadata.biometric
      ? {
          credentialId: toBase64(metadata.biometric.credentialId),
          prfSalt: toBase64(metadata.biometric.prfSalt)
        }
      : {}),
    ...(metadata.pinBinding ? { pinBinding: metadata.pinBinding } : {})
  });
}

/** Thrown for a keystore this build cannot read - a newer format version
    (the SchemaTooNewError situation, on the key side) or a file that is
    not a keystore at all. Distinct from DecryptionFailedError on purpose:
    this one is not "wrong passphrase" and retyping won't fix it. */
export class KeystoreUnreadableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KeystoreUnreadableError';
  }
}

export function parseKeystore(serialized: string): KeystoreMetadata {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(serialized) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error();
  } catch {
    throw new KeystoreUnreadableError('keystore file is not JSON');
  }
  if (typeof raw.version !== 'number' || !READABLE_VERSIONS.includes(raw.version)) {
    throw new KeystoreUnreadableError(
      `keystore format version ${String(raw.version)} is not one this build reads (${READABLE_VERSIONS.join(', ')})`
    );
  }
  /* Version 1 predates the field and could only ever have been a
     passphrase: device-bound keys have never lived in this file
     (data/device-bound-journal.ts keeps its own). Absent means passphrase;
     present means it has to be a source this build knows, because guessing
     would price the KDF under the wrong profile. */
  const secretSource = raw.secretSource ?? 'passphrase';
  if (typeof secretSource !== 'string' || !SECRET_SOURCES.includes(secretSource as JournalSecretSource)) {
    throw new KeystoreUnreadableError(`keystore names a secret source this build does not have: ${String(secretSource)}`);
  }
  const wrap = parseWrap(raw, 'keystore file', KeystoreUnreadableError);
  /* Biometric mode's two public values, required exactly when it is the
     source. Missing means a keystore nothing can ever open, and saying so
     here keeps it out of the gate, where it would arrive as an unlock that
     mysteriously never succeeds. */
  let biometric: BiometricHandle | undefined;
  if (secretSource === 'biometric') {
    if (typeof raw.credentialId !== 'string' || typeof raw.prfSalt !== 'string') {
      throw new KeystoreUnreadableError('a biometric keystore is missing its credential id or PRF salt');
    }
    try {
      biometric = { credentialId: fromBase64(raw.credentialId), prfSalt: fromBase64(raw.prfSalt) };
    } catch {
      throw new KeystoreUnreadableError('keystore file has unreadable base64');
    }
  }

  /* Absent means the browser key, which is the only binding that existed and still the only
     one the web has. A value this build does not know fails by name rather than falling
     back to that default: the fallback would derive the secret from a key that did not wrap
     this file, which arrives at the gate as a wrong PIN. */
  let pinBinding: PinBinding | undefined;
  if (secretSource === 'pin') {
    const named = raw.pinBinding ?? 'browser';
    if (typeof named !== 'string' || !PIN_BINDINGS.includes(named as PinBinding)) {
      throw new KeystoreUnreadableError(`keystore names a PIN binding this build does not have: ${String(named)}`);
    }
    pinBinding = named as PinBinding;
  }


  return {
    version: KEYSTORE_VERSION,
    ...wrap,
    secretSource: secretSource as JournalSecretSource,
    ...(biometric ? { biometric } : {}),
    ...(pinBinding ? { pinBinding } : {})
  };
}
