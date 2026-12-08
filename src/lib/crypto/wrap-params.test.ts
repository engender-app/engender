import { describe, it, expect } from 'vitest';
import { createKeystore, serializeKeystore, parseKeystore } from './keystore.ts';
import { parseRecoveryWrap } from './recoveryWrap.ts';

/* A keystore.json or recovery-key.json comes off disk or out of
   a restore, and its KDF parameters are allocated against before any
   passphrase is checked. The archive header bounds them; the wraps must too. */

// JSON has no Infinity: this sentinel is swapped for 1e999 in the text, which parses to Infinity.
const INF = '__INF__';
const HOSTILE: [string, string, unknown][] = [
  ['memorySize 2^31', 'memorySize', 2 ** 31],
  ['memorySize Infinity', 'memorySize', INF],
  ['memorySize negative', 'memorySize', -1],
  ['memorySize fraction', 'memorySize', 1.5],
  ['memorySize zero', 'memorySize', 0],
  ['iterations 2^31', 'iterations', 2 ** 31],
  ['iterations negative', 'iterations', -3],
  ['iterations fraction', 'iterations', 2.5],
  ['parallelism 2^31', 'parallelism', 2 ** 31],
  ['hashLength 2^31', 'hashLength', 2 ** 31],
  ['hashLength 31', 'hashLength', 31]
];

const text = (o: object) => JSON.stringify(o).replace(`"${INF}"`, '1e999');

async function baseWrap(): Promise<Record<string, unknown>> {
  const { metadata } = await createKeystore('test passphrase');
  return JSON.parse(serializeKeystore(metadata));
}

describe('persisted KDF parameters are bounded before the KDF runs', () => {
  it('sanity: untouched wraps still parse', async () => {
    const raw = await baseWrap();
    expect(() => parseKeystore(text(raw))).not.toThrow();
    expect(() => parseRecoveryWrap(text({ ...raw, version: 1 }))).not.toThrow();
  });
  it('a non-number (NaN written as a string, null) is already rejected', async () => {
    const raw = await baseWrap();
    for (const v of ['NaN', null]) {
      expect(() => parseKeystore(text({ ...raw, params: { ...(raw.params as object), memorySize: v } }))).toThrow();
    }
  });
  for (const [name, field, value] of HOSTILE) {
    it(`parseKeystore rejects ${name}`, async () => {
      const raw = await baseWrap();
      expect(() => parseKeystore(text({ ...raw, params: { ...(raw.params as object), [field]: value } }))).toThrow();
    });
    it(`parseRecoveryWrap rejects ${name}`, async () => {
      const raw = await baseWrap();
      expect(() =>
        parseRecoveryWrap(text({ version: 1, kdf: raw.kdf, salt: raw.salt, nonce: raw.nonce, wrappedKey: raw.wrappedKey,
          params: { ...(raw.params as object), [field]: value } }))
      ).toThrow();
    });
  }
});

/* Every profile a release has written into keystore.json or recovery-key.json
   (git history of params.ts: alpha PIN, journal/recovery, PIN encryption since 1.0). */
const WRITTEN_PROFILES: [string, number, number][] = [
  ['alpha PIN', 8192, 1],
  ['journal passphrase and recovery key', 49152, 2],
  ['PIN encryption', 65536, 4]
];

describe('every profile a release wrote still parses', () => {
  for (const [name, memorySize, iterations] of WRITTEN_PROFILES) {
    it(`${name} (${memorySize} KiB x ${iterations})`, async () => {
      const raw = await baseWrap();
      const params = { memorySize, iterations, parallelism: 1, hashLength: 32 };
      expect(parseKeystore(text({ ...raw, params })).params).toEqual(params);
      expect(parseRecoveryWrap(text({ ...raw, version: 1, params })).params).toEqual(params);
    });
  }
});
