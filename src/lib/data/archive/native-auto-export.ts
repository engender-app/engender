import { isNative } from '#lib/platform.ts';
import type { PreferenceValues } from '../prefs/catalogue';
import type { ArchiveSnapshot } from '../journal/archive';
import { backupFileName } from './deliver';
import { packArchive, type KeyDerivation, type PackWatch } from './pack';
import { verifyArchive } from '../journal/restore';
import { portablePreferences } from './payload';
import { nextDueAt } from './backup-schedule';
import { nativeAutoExport, type AutoExportStatus } from './native-auto-export-bridge';

// Large archives can overflow argument limits if one giant spread is used.
const BASE64_CHUNK = 0x8000;

interface AndroidAutoExportSource {
  snapshot: ArchiveSnapshot;
  snapshotAt?: number;
  preferences: PreferenceValues;
}

type AndroidAutoExportResult =
  | { outcome: 'ok'; writtenAt: number }
  | { outcome: 'staged' }
  | { outcome: 'needs-destination' }
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; reason: string };

interface AndroidAutoExportDeps {
  now?(): number;
  scheduled?: boolean;
  recordBackup(at: number): void;
  /** Called, with the time, only when the archive just delivered was read back through the
      same key derivation while it was packed (opened, parsed, passed the restore checks, every
      photo read to its end) and native confirmed the bytes in the folder. Never for a staged
      backup. "Back up now" on the export screen shares this run, so it stamps too. */
  recordVerified?(at: number): void;
  /** How far the pack has got, and a way to stop it. Passed by the export screen's "Back up now"; the scheduler
      leaves it out, since nobody is watching a background run. */
  watch?: PackWatch;
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
};

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const reasonText = (error: unknown): string => {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return 'auto-export failed';
};

const isDestinationFailure = (message: string): boolean =>
  message.includes('destination-revoked');

const isTransientFailure = (message: string): boolean =>
  message.includes('verification-failed') || message.includes('destination-full') || message.includes('partial-write');


export function isDue(status: Pick<AutoExportStatus, 'enabled' | 'destinationUri' | 'hasPassword' | 'schedule' | 'lastSuccessAt'>, now: number): boolean {
  if (!status.enabled || !status.destinationUri || !status.hasPassword) return false;
  return now >= nextDueAt(status);
}

async function disable(status: AutoExportStatus) {
  if (!status.enabled) return;
  await nativeAutoExport.configure({ enabled: false, schedule: status.schedule });
}

/* While the archive is packed, each piece is also handed to the same open the manual
   check runs (verifyArchive), with the same key derivation, so Android can say a backup
   was read back and not only that its bytes arrived. The packing loop pushes pieces and
   the reader pulls them. Exactly one piece is in flight: push() resolves only once the
   reader has taken the piece, so memory holds a piece, never the archive. The reader
   derives the key itself (a second native call per run, on purpose: it checks that
   deriving for a salt gives the same key again, the path a restore takes).

   A file that does not decrypt or parse is a hard failure: push() throws as soon as the
   reader has failed, so a bad key stops the run early, and the backup is not delivered.
   A file that opens but would not pass the restore checks is still delivered, so nobody
   is left without a copy; it is only never counted as verified, and the cause is logged. */
function readBackWhilePacking(derivation: KeyDerivation) {
  let slot: { piece: Uint8Array; taken: () => void } | null = null;
  let wake: (() => void) | null = null;
  let closed = false;
  let opened = false;
  let hardFailure: Error | null = null;
  /* The one way the reader ends, whether the archive is complete, the reader is done or
     the run is over. A piece still waiting is released, or the packing loop would wait
     forever on a reader that is gone. */
  const close = () => {
    closed = true;
    slot?.taken();
    slot = null;
    wake?.();
  };
  const source: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        while (!slot) {
          if (closed) return { done: true as const, value: undefined };
          await new Promise<void>((resolve) => (wake = resolve));
        }
        const { piece, taken } = slot;
        slot = null;
        taken();
        return { done: false as const, value: piece };
      },
      return: async () => {
        close();
        return { done: true as const, value: undefined };
      }
    })
  };
  const result = verifyArchive(source, derivation, undefined, () => (opened = true)).then(
    () => true,
    (cause) => {
      if (!opened) hardFailure = new Error('verification-failed', { cause });
      else console.warn('the backup opens but would not restore; delivered, not counted as verified', cause);
      return false;
    }
  ).finally(close);
  return {
    push: (piece: Uint8Array) => {
      if (hardFailure) throw hardFailure;
      if (closed) return Promise.resolve();
      return new Promise<void>((taken) => {
        slot = { piece, taken };
        wake?.();
      });
    },
    /** The whole archive has been pushed. True when it also passed the restore checks. */
    async done() {
      close();
      const verified = await result;
      if (hardFailure) throw hardFailure;
      return verified;
    },
    /** The run is over, however it ended. Nothing is awaited: the reader's own outcome is
        already handled above, so a stopped run leaves no rejection behind. */
    abandon: close
  };
}

async function nextArchivePiece(body: AsyncGenerator<Uint8Array>, signal?: AbortSignal) {
  if (!signal) return body.next();
  signal.throwIfAborted();
  let stop!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  try { return await Promise.race([body.next(), aborted]); }
  finally { signal.removeEventListener('abort', stop); }
}

/* Writes the file and says what happened. Whether a failure also reaches the
   phone is not decided here any more: it used to take a
   `trigger` argument whose only job was to gate `notifyFailure`, and the
   notice now answers to the unprompted registry - a preference, quiet hours
   and the disguise - which is the auto-export scheduler's business, since the
   scheduler is the only caller a notification was ever right for. */
export async function runNativeAutoExport(
  source: AndroidAutoExportSource,
  deps: AndroidAutoExportDeps
): Promise<AndroidAutoExportResult> {
  if (!isNative()) return { outcome: 'failed', reason: 'not-native' };

  const status = await nativeAutoExport.status();
  if (!status.destinationUri) {
    await disable(status);
    return { outcome: 'needs-destination' };
  }

  const writtenAt = deps.now?.() ?? Date.now();
  const fileName = backupFileName(writtenAt);
  const derivation: KeyDerivation = async (salt, kdf) => {
    const { key } = await nativeAutoExport.deriveKey({
      salt: toBase64(salt),
      kdf
    });
    if (!key) throw new Error('no-password');
    return fromBase64(key);
  };

  const body = packArchive(
    {
      journal: source.snapshot.journal,
      preferences: portablePreferences(source.preferences),
      files: source.snapshot.files,
      readFile: source.snapshot.readFile
    },
    derivation,
    undefined,
    deps.watch
  );

  let transferId: string | undefined;
  const readBack = readBackWhilePacking(derivation);
  try {
    deps.watch?.signal?.throwIfAborted();
    const { createSHA256 } = await import('hash-wasm');
    const digest = await createSHA256();
    ({ transferId } = await nativeAutoExport.beginBackup({ fileName, snapshotAt: source.snapshotAt ?? writtenAt, scheduled: deps.scheduled ?? false }));
    let byteLength = 0;
    while (true) {
      const next = await nextArchivePiece(body, deps.watch?.signal);
      if (next.done) break;
      const piece = next.value;
      deps.watch?.signal?.throwIfAborted();
      digest.update(piece);
      await readBack.push(piece);
      await nativeAutoExport.appendBackup({ transferId, offset: byteLength, base64: toBase64(piece) });
      byteLength += piece.length;
    }
    deps.watch?.signal?.throwIfAborted();
    // An archive that does not open is not delivered. One that opens but would not restore is.
    const verified = await readBack.done();
    const payload = { transferId, byteLength, sha256: digest.digest('hex') };
    let finished;
    try {
      finished = await nativeAutoExport.finishBackup(payload);
    } catch (error) {
      const first = reasonText(error);
      if (deps.scheduled || !isTransientFailure(first)) throw error;
      finished = await nativeAutoExport.finishBackup(payload);
    }
    if (finished.staged) return { outcome: 'staged' };
    if (finished.writtenAt == null) throw new Error('verification-failed');
    // Backup age describes the captured journal, not a later native delivery.
    deps.recordBackup(source.snapshotAt ?? writtenAt);
    if (verified) deps.recordVerified?.(Date.now());
    return { outcome: 'ok', writtenAt: finished.writtenAt };
  } catch (error) {
    /* A stopped pack is an answer, not a failure: no completed archive
       reached the folder and nothing was stamped, so the screen has
       nothing to apologise for and disabling the schedule on it would be
       wrong. Checked before the reason strings below, because an
       AbortError's message is not one of them. */
    if ((error as Error)?.name === 'AbortError') return { outcome: 'cancelled' };
    const reason = reasonText(error);
    if (isDestinationFailure(reason)) {
      await disable(status);
      return { outcome: 'needs-destination' };
    }
    return { outcome: 'failed', reason };
  } finally {
    readBack.abandon();
    // A pending read can finish later; it no longer owns native delivery.
    void body.return(undefined).catch(() => {});
    if (transferId) await nativeAutoExport.abortBackup({ transferId }).catch(() => {});
  }
}
