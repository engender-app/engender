import assert from 'node:assert/strict';
import { test } from 'vitest';
import { ARCHIVE_FILE_EXTENSION } from './container.ts';
import { exportFileName } from './deliver.ts';

/* deliverFile itself is a Blob, a share sheet and an anchor click: the
   browser tier drives it through a real download (archive-probe.ts). What
   can be tested here is the name that file arrives under, which is the part
   a person reads. */

test('the file name is backup and the day, whatever the journal is called', () => {
  assert.equal(exportFileName(ARCHIVE_FILE_EXTENSION, 20676), 'backup-2026-08-11.gnd');
  assert.equal(exportFileName('.csv', 20676), 'backup-2026-08-11.csv');
});
