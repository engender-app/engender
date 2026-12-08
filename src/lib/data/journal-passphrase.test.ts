import { test, expect, vi, beforeEach } from 'vitest';
import { createKeystore, unlockPassphraseKeystore, wrapDataKey, type KeystoreMetadata } from '../crypto/keystore.ts';
import { DecryptionFailedError } from '../crypto/aesGcm.ts';
import { JOURNAL_ARGON2_PARAMS } from '../crypto/params.ts';

let stored: KeystoreMetadata | null = null;
const writes: KeystoreMetadata[] = [];
vi.mock('./keystore-file', () => ({
  readKeystoreFile: async () => stored,
  writeKeystoreFile: async (metadata: KeystoreMetadata) => { writes.push(metadata); stored = metadata; }
}));
vi.mock('./credential-ownership', () => ({
  changeCredentials: async <T>(work: () => Promise<T>) => work()
}));
vi.mock('./recovery-key', () => ({ withoutPendingRecoveryKeyOwned: async <T>(work: (f: () => void) => Promise<T>) => work(() => {}) }));
vi.mock('./journal-initialization', () => ({ initializeJournal: async <T>(work: () => Promise<T>) => work() }));

const { unlockJournalPassphrase, unlockJournalPassphraseAndNormalize, changeJournalPassphrase } = await import('./journal-passphrase.ts');

const NFC = 'zażółćab'.normalize('NFC');
const NFD = NFC.normalize('NFD');
const dataKey = crypto.getRandomValues(new Uint8Array(32));

async function legacyNfdKeystore(): Promise<KeystoreMetadata> {
  return { version: 2, secretSource: 'passphrase', ...(await wrapDataKey(dataKey, NFD, JOURNAL_ARGON2_PARAMS)) };
}

beforeEach(() => { stored = null; writes.length = 0; });

test('the verify path opens a legacy NFD keystore and writes nothing', async () => {
  stored = await legacyNfdKeystore();
  expect(await unlockJournalPassphrase(NFD)).toEqual(dataKey);
  expect(writes).toHaveLength(0);
});

test('a real unlock of a legacy NFD keystore rewraps it so NFC opens in a single derivation', async () => {
  stored = await legacyNfdKeystore();
  expect(await unlockJournalPassphraseAndNormalize(NFD)).toEqual(dataKey);
  expect(writes).toHaveLength(1);
  const opened = await unlockPassphraseKeystore(stored!, NFC);
  expect(opened.dataKey).toEqual(dataKey);
  expect(opened.rawSpelling).toBe(false);
  // NFD now opens through the NFC form too.
  expect((await unlockPassphraseKeystore(stored!, NFD)).rawSpelling).toBe(false);
});

test('no write when another tab changed the keystore meanwhile', async () => {
  const legacy = await legacyNfdKeystore();
  const other = (await createKeystore('someone else wrote this')).metadata;
  stored = legacy;
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  /* The unlock reads once; every later read, the rewrap's own re-read among them, finds the
     other tab's keystore. */
  const files = await import('./keystore-file');
  const read = vi.spyOn(files, 'readKeystoreFile');
  read.mockResolvedValueOnce(legacy).mockResolvedValue(other);

  expect(await unlockJournalPassphraseAndNormalize(NFD)).toEqual(dataKey);
  expect(writes).toHaveLength(0);
  spy.mockRestore();
  read.mockRestore();
});

test('a legacy NFD keystore changes to a new passphrase and the new one opens either spelling', async () => {
  stored = await legacyNfdKeystore();
  await changeJournalPassphrase(NFD, 'brand new passphrase żółć');
  expect(writes).toHaveLength(1);
  const opened = await unlockPassphraseKeystore(stored!, 'brand new passphrase żółć'.normalize('NFD'));
  expect(opened.dataKey).toEqual(dataKey);
  expect(opened.rawSpelling).toBe(false);
  await expect(unlockPassphraseKeystore(stored!, NFD)).rejects.toThrow(DecryptionFailedError);
});
