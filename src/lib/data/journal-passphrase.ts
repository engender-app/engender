/* The web passphrase flows, one level above the pure keystore:
   each of these is "the keystore math plus where the metadata lives", so
   boot and the settings screen share one spelling of setup, unlock and
   change instead of each composing keystore.ts with keystore-file.ts
   themselves.

   The returned data keys live in memory and nowhere else. A page unload
   drops them, which is exactly ADR-0018's session rule: the passphrase is
   required again after the browser process ends. */

import { changeCredentials } from './credential-ownership';
import { withoutPendingRecoveryKeyOwned } from './recovery-key';
import type { KeystoreMetadata } from '../crypto/keystore';
import { createKeystore, rewrapKeystore, unlockPassphraseKeystore, wrapDataKeyWithSecret } from '../crypto/keystore';
import { initializeJournal } from './journal-initialization';
import { readKeystoreFile, writeKeystoreFile } from './keystore-file';

/** One floor, shared by the setup screen and the change screen, so the two
    cannot drift into accepting different passphrases. A floor and nothing
    more: strength ultimately comes from the KDF cost (ADR-0013) and the
    person's own choice, and copy - not code - is what pushes toward a
    password manager. */
export const MIN_PASSPHRASE_LENGTH = 8;

/** First run: mints the data key, wraps it under the passphrase, persists
    the metadata, hands back the key for this session. */
export async function setupJournalPassphrase(passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  return initializeJournal(async () => {
    const { metadata, dataKey } = await createKeystore(passphrase);
    await writeKeystoreFile(metadata);
    return dataKey;
  });
}

/** The access-mode operation owns credential mutation through cleanup. */
export async function addJournalPassphrase(
  dataKey: Uint8Array<ArrayBuffer>,
  passphrase: string,
  current: () => void = () => {},
  beforeCredentialWrite: () => void = () => {}
): Promise<void> {
  const metadata = await wrapDataKeyWithSecret(dataKey, passphrase);
  current();
  beforeCredentialWrite();
  await writeKeystoreFile(metadata, current);
}

/** Proves a passphrase against the stored keystore: throws DecryptionFailedError on a wrong
    one, KeystoreUnreadableError on a keystore this build cannot read. Writes nothing, so
    it is safe inside a flow that is itself waiting on credential approval. */
export async function unlockJournalPassphrase(passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  return (await openPassphraseKeystore(passphrase)).dataKey;
}

/** The real unlock, from boot or the lock screen. As above, and when only the typed
    spelling opened a keystore sealed before normalization, rewraps it under the NFC form. */
export async function unlockJournalPassphraseAndNormalize(passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  const { dataKey, rawSpelling, metadata } = await openPassphraseKeystore(passphrase);
  if (rawSpelling) await rewrapToNormalizedSpelling(metadata, dataKey, passphrase);
  return dataKey;
}

async function openPassphraseKeystore(passphrase: string) {
  const metadata = await readKeystoreFile();
  if (metadata === null) throw new Error('no keystore to unlock - boot decides setup vs unlock before calling this');
  return { metadata, ...(await unlockPassphraseKeystore(metadata, passphrase)) };
}

/** Rewraps the same data key under a new passphrase. Throws DecryptionFailedError when the
    current passphrase is wrong, before anything is written. A new recovery key nobody
    confirmed is discarded with the change. */
export async function changeJournalPassphrase(current: string, next: string): Promise<void> {
  return changeCredentials(async () => {
    const metadata = await readKeystoreFile();
    if (metadata === null) throw new Error('no keystore to rewrap');
    const rewrapped = await rewrapKeystore(metadata, current, next);
    // Proven first: a wrong passphrase touches nothing, the pending key included.
    await withoutPendingRecoveryKeyOwned((doNotRestorePending) => {
      doNotRestorePending();
      return writeKeystoreFile(rewrapped);
    });
  });
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

/* A passphrase set before normalization only opened as typed. Now that it
   has, seal the same data key under the NFC form so later unlocks need one
   derivation. Best effort: the journal is already open, and a
   failed or busy rewrite is logged and leaves the old keystore, which still opens. */
async function rewrapToNormalizedSpelling(
  metadata: KeystoreMetadata,
  dataKey: Uint8Array<ArrayBuffer>,
  passphrase: string
): Promise<void> {
  try {
    const rewrapped = await wrapDataKeyWithSecret(dataKey, passphrase, metadata.params);
    await changeCredentials(async () => {
      // Another tab may have changed the passphrase since this one read it.
      const latest = await readKeystoreFile();
      if (latest === null || !sameBytes(latest.salt, metadata.salt)) return;
      await writeKeystoreFile(rewrapped);
    });
  } catch (error) {
    console.warn('could not rewrap the passphrase under its NFC form', error);
  }
}
