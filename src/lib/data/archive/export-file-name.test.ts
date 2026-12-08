/* red-team I5: a backup file lands in Downloads, a share sheet and a cloud
   folder where anyone with the phone can read its name. */
import { describe, it, expect } from 'vitest';
import { exportFileName, backupFileName } from './deliver.ts';

const REVEALING = /journal|diary|engender|trans|ola|gnd/i;

describe('red-team I5: export file names', () => {
  it('disguised names carry neither the chosen name nor the app word', () => {
    for (const ext of ['.gnd', '.csv', '.json']) {
      expect(exportFileName('Ola', ext, 20_000, true).replace(/\.gnd$/, '')).not.toMatch(REVEALING);
    }
    expect(backupFileName('Ola', 0, true).replace(/\.gnd$/, '')).not.toMatch(REVEALING);
  });

  it.fails('red-team gap I5: the default name leaks neither the chosen journal name nor the word journal', () => {
    const base = exportFileName('Ola', '.csv', 20_000, false);
    expect(base).not.toMatch(/ola|journal/i);
  });

  it.fails('red-team gap I5: the default auto-backup name leaks neither the chosen name nor the word journal', () => {
    expect(backupFileName('Ola', 0, false)).not.toMatch(/ola|journal/i);
  });
});
