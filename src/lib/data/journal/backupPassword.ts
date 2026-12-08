/* The web build's backup password (docs/adr/draft-web-backup-password.md).

   A device-local row in the journal's `pref` table, kept out of the preference catalogue on
   purpose. A catalogue key is loaded into the preference projection, which stays in memory
   across a lock (prefs/store.svelte.ts) and is mirrored or archived by key. A row the
   catalogue does not name is skipped by both (preferences.ts), so the password is read only
   through the open journal, and the journal is closed while locked. Archives carry portable
   keys only, so it travels in none, and Replace leaves it alone like every device-local
   row. Android keeps its own in the Keystore behind the bridge (ADR-0042). */

import type { SqliteDriver } from '../sqlite/driver';

const KEY = 'webBackupPassword';

export interface BackupPasswordStore {
  hasBackupPassword(): Promise<boolean>;
  /** Whether a typed password is the saved one. */
  backupPasswordMatches(typed: string): Promise<boolean>;
  setBackupPassword(password: string): Promise<void>;
  /** The saved password, for sealing and opening a backup. Null when none is set. */
  readBackupPassword(): Promise<string | null>;
}

export function makeBackupPasswordStore(driver: SqliteDriver): BackupPasswordStore {
  const read = async (): Promise<string | null> => {
    const [row] = await driver.query<{ value: string }>('SELECT value FROM pref WHERE key = ?', [KEY]);
    return row ? (JSON.parse(row.value) as string) : null;
  };
  return {
    hasBackupPassword: async () => (await read()) !== null,
    /* Either spelling of the same text is the saved password; a password saved before
       normalization stays as saved, which is how archives sealed by older builds still open. */
    backupPasswordMatches: async (typed) => {
      const saved = await read();
      return saved !== null && saved.normalize('NFC') === typed.normalize('NFC');
    },
    readBackupPassword: read,
    async setBackupPassword(password) {
      const value = JSON.stringify(password.normalize('NFC'));
      await driver.run('INSERT INTO pref (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = ?', [
        KEY, value, value
      ]);
    }
  };
}
