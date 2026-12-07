import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { changeBackupPassword, checkBackupNow, journalBackupPasswordDoor } from './backup-password.ts';
import { nativeAutoExport, type AutoExportStatus } from './native-auto-export-bridge.ts';

vi.mock('./native-auto-export-bridge.ts', () => ({
  nativeAutoExport: {
    status: vi.fn(),
    setPassword: vi.fn(),
    checkPassword: vi.fn()
  }
}));

const SAVED = 'the saved backup password';

const status = (hasPassword: boolean): AutoExportStatus => ({
  enabled: true,
  schedule: 'weekly',
  destinationUri: 'content://tree/backup',
  destinationLabel: 'backup',
  hasPassword,
  nextDueAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailureReason: null
});

/* "Back up now" used to save whatever was in the export password field as the backup
   password before every run, so a typo or an autofill re-keyed every later backup with
   nobody told. */
describe('checkBackupNow', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(nativeAutoExport.status).mockResolvedValue(status(true));
    vi.mocked(nativeAutoExport.setPassword).mockResolvedValue();
    vi.mocked(nativeAutoExport.checkPassword).mockImplementation(async ({ password }) => ({ matches: password === SAVED }));
  });

  test('a typed password that is not the saved one is refused, and the saved one stays', async () => {
    expect(await checkBackupNow('the saved backup passwrod')).toEqual({ ok: false, problem: 'mismatch' });
    expect(nativeAutoExport.setPassword).not.toHaveBeenCalled();
  });

  test('an empty field backs up with the saved password', async () => {
    expect(await checkBackupNow('')).toEqual({ ok: true });
    expect(nativeAutoExport.setPassword).not.toHaveBeenCalled();
  });

  test('typing the saved password again changes nothing', async () => {
    expect(await checkBackupNow(SAVED)).toEqual({ ok: true });
    expect(nativeAutoExport.setPassword).not.toHaveBeenCalled();
  });

  test('with no saved password it asks for one rather than taking the field', async () => {
    vi.mocked(nativeAutoExport.status).mockResolvedValue(status(false));
    expect(await checkBackupNow('a long enough new password')).toEqual({ ok: false, problem: 'no-password' });
    expect(nativeAutoExport.setPassword).not.toHaveBeenCalled();
  });
});

describe('changeBackupPassword', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(nativeAutoExport.setPassword).mockResolvedValue();
  });

  test('saves only when the new password is typed the same twice', async () => {
    expect(await changeBackupPassword('a new backup password', 'a new backup pasword')).toBe('mismatch');
    expect(nativeAutoExport.setPassword).not.toHaveBeenCalled();
    expect(await changeBackupPassword('a new backup password', 'a new backup password')).toBe('saved');
    expect(nativeAutoExport.setPassword).toHaveBeenCalledExactlyOnceWith({ password: 'a new backup password' });
  });

  test('holds the archive password floor', async () => {
    expect(await changeBackupPassword('', '')).toBe('missing');
    expect(await changeBackupPassword('short', 'short')).toBe('too-short');
    expect(nativeAutoExport.setPassword).not.toHaveBeenCalled();
  });
});

/* The web build's password lives in the journal (journal/backupPassword.ts) and goes through
   the same two doors as Android's, so the field and the typed-twice rules hold there too. */
describe('the web build, over the journal', () => {
  const journalArchive = () => {
    let saved: string | null = null;
    return {
      saved: () => saved,
      hasBackupPassword: async () => saved !== null,
      backupPasswordMatches: async (typed: string) => typed === saved,
      setBackupPassword: async (password: string) => { saved = password; }
    };
  };

  test('asks for a password first, then refuses a different one in the field', async () => {
    const archive = journalArchive();
    const door = journalBackupPasswordDoor(archive);
    expect(await checkBackupNow('a long enough new password', door)).toEqual({ ok: false, problem: 'no-password' });
    expect(archive.saved()).toBeNull();
    expect(await changeBackupPassword('a new backup password', 'a new backup pasword', door)).toBe('mismatch');
    expect(await changeBackupPassword('short', 'short', door)).toBe('too-short');
    expect(await changeBackupPassword(SAVED, SAVED, door)).toBe('saved');
    expect(await checkBackupNow('', door)).toEqual({ ok: true });
    expect(await checkBackupNow(SAVED, door)).toEqual({ ok: true });
    expect(await checkBackupNow('the saved backup passwrod', door)).toEqual({ ok: false, problem: 'mismatch' });
    expect(archive.saved()).toBe(SAVED);
    expect(nativeAutoExport.status).not.toHaveBeenCalled();
  });
});

/* The export screen used to call setPassword from "Back up now" and from the
   schedule switch, each with the export field's contents. Only the
   typed-twice change may write the saved password. */
test('nothing but changeBackupPassword writes the saved backup password, on Android or the web', () => {
  const root = new URL('../../../', import.meta.url);
  const writers = ['lib/', 'routes/'].flatMap((dir) =>
    readdirSync(fileURLToPath(new URL(dir, root)), { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(ts|svelte)$/.test(name) && !name.endsWith('.test.ts') && !name.includes('paraglide'))
      .map((name) => `${dir}${name}`)
      .filter((path) => readFileSync(fileURLToPath(new URL(path, root)), 'utf8').match(/\.set(Backup)?Password\(/))
  );
  expect(writers).toEqual(['lib/data/archive/backup-password.ts']);
});
