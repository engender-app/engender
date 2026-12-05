/* The backup password's two doors.

   "Back up now" used to save whatever was in the export password field as the password for
   every later backup, with no confirmation and no comparison with the saved one. A typo or
   an autofill therefore sealed every scheduled backup under a password nobody knew, and
   retention, which keeps five, pushed the last good one out after five of them.

   Now the two acts are apart. Running a backup only ever reads the saved password (behind
   the bridge, through deriveKey); a password typed into the export field is checked against
   it and a mismatch is refused, never adopted. Setting or changing the saved password is
   its own step, typed twice, and nothing else calls setPassword.

   The same rules hold on the web, where the saved password is a row in the journal
   (journal/backupPassword.ts) rather than a Keystore entry: each platform is a door. */

import { archivePasswordProblem } from './password';
import { androidAutoExport } from './android-auto-export-bridge';
import type { BackupPasswordStore } from '../journal/backupPassword';

/** Where the saved backup password lives. None of the three hands it back. */
interface BackupPasswordDoor {
  has(): Promise<boolean>;
  matches(typed: string): Promise<boolean>;
  save(password: string): Promise<void>;
}

const androidDoor: BackupPasswordDoor = {
  has: async () => (await androidAutoExport.status()).hasPassword,
  matches: async (password) => (await androidAutoExport.checkPassword({ password })).matches,
  save: (password) => androidAutoExport.setPassword({ password })
};

/** The web build's door, over the journal's archive area. */
export function journalBackupPasswordDoor(
  archive: Pick<BackupPasswordStore, 'hasBackupPassword' | 'backupPasswordMatches' | 'setBackupPassword'>
): BackupPasswordDoor {
  return {
    has: () => archive.hasBackupPassword(),
    matches: (typed) => archive.backupPasswordMatches(typed),
    save: (password) => archive.setBackupPassword(password)
  };
}

type BackupNowCheck = { ok: true } | { ok: false; problem: 'mismatch' | 'no-password' };

/** Whether "Back up now" may run with the saved password. An empty field is
    fine: the saved password is what the backup uses either way, and the
    field only matters when it disagrees. */
export async function checkBackupNow(typed: string, door: BackupPasswordDoor = androidDoor): Promise<BackupNowCheck> {
  if (!(await door.has())) return { ok: false, problem: 'no-password' };
  if (typed && !(await door.matches(typed))) return { ok: false, problem: 'mismatch' };
  return { ok: true };
}

type PasswordChange = 'saved' | 'missing' | 'too-short' | 'mismatch';

/** The one place the saved backup password is written. The archive floor
    applies to the new one (password.ts); the repeat has to match it. */
export async function changeBackupPassword(
  next: string,
  repeat: string,
  door: BackupPasswordDoor = androidDoor
): Promise<PasswordChange> {
  const problem = archivePasswordProblem(next);
  if (problem) return problem;
  if (next !== repeat) return 'mismatch';
  await door.save(next);
  return 'saved';
}
