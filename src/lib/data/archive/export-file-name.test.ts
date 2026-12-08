/* red-team I5: a backup file lands in Downloads, a share sheet and a cloud
   folder where anyone with the phone can read its name. */
import { describe, it, expect } from 'vitest';
import { exportFileName, backupFileName } from './deliver.ts';

const REVEALING = /journal|diary|engender|trans|ola|gnd/i;

describe('red-team I5: export file names', () => {
  it('export names carry neither the chosen name nor the app word', () => {
    for (const ext of ['.gnd', '.csv', '.json']) {
      const base = exportFileName(ext, 20_000);
      expect(base).toBe(`backup-2024-10-04${ext}`);
      expect(base.replace(/\.gnd$/, '')).not.toMatch(REVEALING);
    }
  });

  it('auto-backup names are backup-auto-DATE and carry neither the chosen name nor the app word', () => {
    const name = backupFileName(0);
    expect(name).toMatch(/^backup-auto-\d{4}-\d{2}-\d{2}-19700101T000000Z\.gnd$/);
    expect(name.replace(/\.gnd$/, '')).not.toMatch(REVEALING);
  });
});
