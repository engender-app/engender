/* Another device's archive, opened with the saved backup password and handed to the import
   screen's own Merge (journal.archive.merge, ADR-0098). Folder sync's one Merge path, on
   Android (folder-sync.ts) and on the web (web-folder-sync.ts). Kept apart from both so the
   web build's lazy chunk carries no Android bridge. */

import { archiveFailureKind } from './failure';
import { spaceShortage } from '../spaceShortage';
import { openArchive, type KeyDerivation } from './pack';
import type { RestoreContents } from '../journal/restore';
import type { FolderSyncOutcome } from './native-auto-export-bridge';

interface MergeDeps {
  /** Archive Merge, the import screen's own (journal.archive.merge). */
  merge(contents: RestoreContents): Promise<void>;
  /** Stops it before Merge writes. Once Merge has begun it finishes: Merge has no rollback
      part way through. */
  signal?: AbortSignal;
}

/** Opens another device's archive with the saved backup password and hands it to Merge.
    Throws only an abort, and only before Merge has written anything; every other way it can
    end is an outcome, which the caller records so the folder's position can move. */
export async function mergeArchive(
  source: AsyncIterable<Uint8Array>,
  key: string | KeyDerivation,
  deps: MergeDeps,
  asSavedKey?: KeyDerivation
): Promise<FolderSyncOutcome> {
  try {
    const { payload, files } = await openArchive(source, key, asSavedKey);
    deps.signal?.throwIfAborted();
    await deps.merge({
      journal: payload.journal,
      preferences: payload.preferences,
      files,
      fileCount: payload.files.length
    });
    return 'merged';
  } catch (error) {
    /* A lock during the open stays a lock even when the open then fails on
       its own (a wrong password, say): the archive is tried again next time
       rather than reported and moved past while nobody was looking. */
    if ((error as Error)?.name === 'AbortError' || deps.signal?.aborted) throw error;
    console.error('folder sync could not merge an archive', error);
    /* A full device is not the archive's fault: reported as what it is, and left to be
       tried again (finding 1). */
    if (spaceShortage(error) === 'device') return 'no-space';
    return archiveFailureKind(error);
  }
}
