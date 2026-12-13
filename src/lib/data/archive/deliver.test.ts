import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { ARCHIVE_FILE_EXTENSION } from './container.ts';
import { deliverBlobs, exportFileName } from './deliver.ts';

/* deliverFile itself is a Blob, a share sheet and an anchor click: the
   browser tier drives it through a real download (archive-probe.ts). What
   can be tested here is the name that file arrives under, which is the part
   a person reads. */

test('the file name is backup and the day, whatever the journal is called', () => {
  assert.equal(exportFileName(ARCHIVE_FILE_EXTENSION, 20676), 'backup-2026-08-11.gnd');
  assert.equal(exportFileName('.csv', 20676), 'backup-2026-08-11.csv');
});

afterEach(() => { vi.unstubAllGlobals(); });

const three = ['a.jpg', 'b.jpg', 'c.jpg'].map((fileName) => ({ fileName, blob: new Blob([fileName], { type: 'image/jpeg' }) }));

test('several files go to one share sheet as several files', async () => {
  const share = vi.fn(async () => {});
  vi.stubGlobal('navigator', { canShare: () => true, share });
  assert.equal(await deliverBlobs(three), 'shared');
  assert.equal(share.mock.calls.length, 1);
  assert.deepEqual((share.mock.calls[0] as unknown as [{ files: File[] }])[0].files.map((f) => f.name), ['a.jpg', 'b.jpg', 'c.jpg']);
});

test('a closed share sheet is a cancel, and nothing is downloaded behind it', async () => {
  const click = vi.fn();
  vi.stubGlobal('navigator', { canShare: () => true, share: async () => { throw new DOMException('closed', 'AbortError'); } });
  vi.stubGlobal('document', { createElement: () => ({ click }) });
  assert.equal(await deliverBlobs(three), 'cancelled');
  assert.equal(click.mock.calls.length, 0);
});

test('without file sharing every file is downloaded', async () => {
  const click = vi.fn();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('document', { createElement: () => ({ click }) });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
  assert.equal(await deliverBlobs(three), 'downloaded');
  assert.equal(click.mock.calls.length, 3);
});
