/* Android streams to private staging and verifies the save destination.
   Browsers try sharing, then downloading. A cancelled share means the
   backup was not delivered. Browser packing streams into one Blob because
   both a share File and a download URL require the finished archive. */

import { isNative } from '../../platform';
import { dateInputValueFromEpochDay, todayEpochDay } from '../epochDay';
import { ARCHIVE_FILE_EXTENSION } from './container';

/** Whether the file left, and how - so the caller can tell a cancelled
    share sheet from a delivered file. */
export type Delivery = 'shared' | 'downloaded' | 'cancelled';

/* navigator.share and canShare are not in TypeScript's DOM lib as
   file-capable, and canShare is absent from it entirely. */
type Sharing = {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[]; title?: string }) => Promise<void>;
};

/** `backup-2026-08-11.gnd`. The name carries neither the journal's name nor the app's: the
    file lands in Downloads, a share sheet or a cloud folder where anyone with the phone can
    read it. The extension is the caller's, because the plain export writes the same name
    with `.csv` and `.json` (F22). */
export function exportFileName(extension: string, epochDay: number = todayEpochDay()): string {
  return `backup-${dateInputValueFromEpochDay(epochDay)}${extension}`;
}

/** `journal-2026-01-18-to-2026-02-09.csv`: a slice of the journal is not a backup and must not
    be mistaken for one in a folder of them, so it is named for what it covers: `doses-` or
    `labs-` in front when the file holds only that. */
export function sliceFileName(extension: string, range: { start: number; end: number }, stem = 'journal'): string {
  return `${stem}-${dateInputValueFromEpochDay(range.start)}-to-${dateInputValueFromEpochDay(range.end)}${extension}`;
}

/** A backup written into the backup folder: `backup-auto-`, then the date and a stamp to the
    second, so a second backup on the same day is a second file. Android's and the web
    build's backups are named alike. */
export function backupFileName(at: number): string {
  const day = dateInputValueFromEpochDay(todayEpochDay());
  const stamp = new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `backup-auto-${day}-${stamp}${ARCHIVE_FILE_EXTENSION}`;
}

export async function deliverFile(file: {
  fileName: string;
  type: string;
  recordBackup?: boolean;
  body: AsyncIterable<Uint8Array>;
}): Promise<Delivery> {
  if (isNative()) return (await import('./native-file-delivery')).deliverNativeFile(file);
  const parts: BlobPart[] = [];
  for await (const piece of file.body) parts.push(piece as BlobPart);
  return deliverBlob(file.fileName, new Blob(parts, { type: file.type }));
}

/** The same hand-off for something already whole in memory: collage and timelapse come off
    a canvas as a Blob, and this is what keeps them on the one share path rather than
    growing a second one. */
export function deliverBlob(fileName: string, blob: Blob): Promise<Delivery> {
  return deliverBlobs([{ fileName, blob }]);
}

/** Several whole files in one hand-off: a single share sheet where the browser takes
    several files, one save per file on Android. Cancelling after some files have left
    still reports what left. */
export async function deliverBlobs(files: { fileName: string; blob: Blob }[]): Promise<Delivery> {
  if (isNative()) {
    const { deliverNativeFile } = await import('./native-file-delivery');
    let delivered = false;
    for (const { fileName, blob } of files) {
      const result = await deliverNativeFile({
        fileName,
        type: blob.type,
        body: (async function* () {
          for (let at = 0; at < blob.size; at += 1024 * 1024) {
            yield new Uint8Array(await blob.slice(at, at + 1024 * 1024).arrayBuffer());
          }
        })()
      });
      if (result === 'cancelled') break;
      delivered = true;
    }
    return delivered ? 'downloaded' : 'cancelled';
  }
  const sharing = navigator as Navigator & Sharing;
  const shared = files.map(({ fileName, blob }) => new File([blob], fileName, { type: blob.type }));
  if (sharing.canShare?.({ files: shared }) && sharing.share) {
    try {
      await sharing.share({ files: shared, title: shared.length === 1 ? shared[0].name : undefined });
      return 'shared';
    } catch (error) {
      // The one error worth reading: the user closed the sheet. Anything
      // else - no handler for the type, a share that failed - is still
      // worth falling back to a download for.
      if ((error as DOMException)?.name === 'AbortError') return 'cancelled';
    }
  }

  for (const { fileName, blob } of files) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }
  return 'downloaded';
}
