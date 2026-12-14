/* Export & import's "Move to another device" row and sheet, at the level a grep can hold.
   The sheet is copy, and copy about another screen drifts: its third step names setup's
   own button, and its last line names what a backup leaves behind. So the button's words
   come from setup's key, and each thing the line names is held to the code that keeps it
   out of a backup. If one of these fails, the sheet's wording is what needs reading. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { portablePreferences } from '../../../src/lib/data/archive/payload';
import { PREFERENCE_DEFAULTS } from '../../../src/lib/data/prefs/catalogue';
import { restoreSteps } from '../../../src/lib/onboarding/steps';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const screen = readFileSync(root + 'src/routes/settings/export/+page.svelte', 'utf8');
const setup = readFileSync(root + 'src/routes/onboarding/+page.svelte', 'utf8');
const markup = screen.slice(screen.indexOf('</script>'));
const sheet = markup.match(/<Sheet bind:open=\{moveSheet\}[\s\S]*?<\/Sheet>/)?.[0] ?? '';
const catalogues = ['en', 'pl'].map((locale) => ({
  locale,
  messages: JSON.parse(readFileSync(`${root}messages/${locale}.json`, 'utf8')) as Record<string, string>
}));

describe('the move to another device row', () => {
  it('sits under the encrypted export and opens a sheet', () => {
    const row = markup.indexOf('data-move-device');
    expect(row).toBeGreaterThan(markup.indexOf('data-export'));
    expect(row).toBeLessThan(markup.indexOf('{#if native}'));
    expect(markup.split('\n').find((line) => line.includes('data-move-device'))).toContain('onclick={() => (moveSheet = true)}');
    expect(sheet).not.toBe('');
  });

  it('lists three steps, what stays behind, and a way out', () => {
    expect(sheet.match(/<li>/g)).toHaveLength(3);
    expect(sheet).toContain('{m.exp_move_left_behind()}');
    expect(sheet).toContain('{m.close()}');
  });

  it("names setup's own button for the restore, in setup's words", () => {
    expect(setup).toMatch(/data-restore-start[^>]*>\s*<span>\{m\.ob_have_backup\(\)\}<\/span>/);
    expect(sheet).toContain('m.exp_move_step_restore({ button: m.ob_have_backup() })');
    for (const { locale, messages } of catalogues) {
      expect(messages.exp_move_step_restore, locale).toContain('{{button}}');
    }
  });

  it('names as left behind only what a backup does not carry', () => {
    // The lock and disguise are asked again when a backup is restored during setup.
    expect(restoreSteps()).toEqual(expect.arrayContaining(['lock', 'disguise']));
    // Disguise, the lock timing, scheduled backups and the accessibility switches: none is
    // among the preferences an encrypted backup is packed with (archive/backup.ts).
    const carried = Object.keys(portablePreferences(PREFERENCE_DEFAULTS));
    for (const key of [
      'disguise',
      'lockAfter',
      'autoExportEnabled',
      'autoExportSchedule',
      'a11yTextSizeBoost',
      'a11yLegibilityBoost',
      'a11yMotionReduce'
    ]) {
      expect(carried, key).not.toContain(key);
    }
    // The recovery key's wrap is a file beside the keystore, outside the journal, and
    // nothing that builds a backup reads it.
    for (const file of ['payload.ts', 'pack.ts', 'backup.ts']) {
      const source = readFileSync(`${root}src/lib/data/archive/${file}`, 'utf8');
      expect(source, file).not.toMatch(/recovery-key|recoveryWrap|recoveryKey/i);
    }
  });

  it('has every string in both languages, kept short', () => {
    for (const { locale, messages } of catalogues) {
      const keys = ['exp_move_title', 'exp_move_step_export', 'exp_move_step_copy', 'exp_move_step_restore', 'exp_move_left_behind'];
      for (const key of keys) expect(messages[key], `${locale} ${key}`).toBeTruthy();
      const words = keys.map((key) => messages[key]).join(' ').split(/\s+/).length;
      expect(words, `${locale} word count`).toBeLessThanOrEqual(50);
    }
  });
});
