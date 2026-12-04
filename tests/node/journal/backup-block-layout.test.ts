/* The two backup blocks on Export & import, at the level a grep can hold. Both lead with
   what happened (the last backup and "Back up now"), and only once there is something to
   back up: until a folder and a backup password exist, the settings that make one possible
   come first, and the status opens above them when they do. The password field shows a
   value, Saved or Not set, with Set or Change as its action. What each state paints, and
   that the status opens rather than cuts in, is measured per frame on a demo build for the
   ticket; the browser checks do not drive these blocks. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const screen = readFileSync(root + 'src/routes/settings/export/+page.svelte', 'utf8');
const script = screen.match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1] ?? '';
const markup = screen.slice(screen.indexOf('</script>'));

/** The markup of a platform's block: from its top-level `{#if}` to its own `{/if}`. */
function block(condition: string): string {
  const start = markup.indexOf(`\n  {#if ${condition}}\n`);
  if (start < 0) return '';
  return markup.slice(start, markup.indexOf('\n  {/if}\n', start));
}

const blocks = [
  { name: 'web', body: block('webFolder'), ready: 'webReady', settled: 'webSettled', pick: 'data-web-pick-folder' },
  { name: 'Android', body: block('android'), ready: 'autoReady', settled: 'autoSettled', pick: 'data-auto-pick-folder' }
];

describe.each(blocks)('the $name backup block', ({ name, body, ready, settled, pick }) => {
  it('opens its status only once a folder and a backup password exist', () => {
    expect(body, `${name} block found`).not.toBe('');
    const status = body.indexOf(`{#if ${ready}}`);
    expect(status, 'the status sits behind the ready condition').toBeGreaterThan(-1);
    // Through its progress bar, the status block's last element.
    const statusBlock = body.slice(status, body.indexOf('handle="auto-export"', status));
    expect(statusBlock).toContain('data-backup-status-block');
    expect(statusBlock).toContain('data-auto-backup-status');
    expect(statusBlock).toMatch(/onclick=\{backupNowTo\w+\}/);
    expect(body.match(/onclick=\{backupNowTo\w+\}/g), 'Back up now appears once').toHaveLength(1);
  });

  it('puts the status first, above the folder and password fields', () => {
    const status = body.indexOf('data-backup-status-block');
    expect(status).toBeGreaterThan(-1);
    expect(status).toBeLessThan(body.indexOf(pick));
    expect(status).toBeLessThan(body.indexOf('passwordField('));
  });

  it('opens the status in place on a change, and lets the first read lay it out at once', () => {
    const tag = body.match(/<div class="backup-status"[^>]*>/)?.[0] ?? '';
    expect(tag).toContain(`transition:disclose={{ skip: !${settled} }}`);
  });

  it('makes the folder field the picker, holding the folder name', () => {
    const button = body.match(new RegExp(`<button[^>]*${pick}[^>]*>`))?.[0] ?? '';
    expect(button).toContain('class="input pick press-wide"');
  });
});

describe('the ready conditions', () => {
  it('need the first read, a folder and a backup password', () => {
    expect(script).toMatch(/const webReady = \$derived\(webLoaded && webDestination !== null && autoHasPassword\)/);
    expect(script).toMatch(/const autoReady = \$derived\(autoLoaded && autoDestinationUri !== null && autoHasPassword && prefs\.autoExportEnabled\)/);
  });
});

describe('the backup password field', () => {
  const field = markup.match(/\{#snippet passwordField\(([^)]*)\)\}([\s\S]*?)\{\/snippet\}/)?.[2] ?? '';

  it('is one snippet both blocks render', () => {
    expect(field).not.toBe('');
    for (const { body } of blocks) expect(body).toMatch(/\{@render passwordField\(/);
  });

  it('shows a value, Saved or Not set, with Set or Change as its action', () => {
    const value = field.match(/<span class="pick-value[\s\S]*?<\/span>\s*<\/span>/)?.[0] ?? '';
    expect(value).toContain('m.exp_backup_password_value_saved()');
    expect(value).toContain('m.exp_backup_password_value_missing()');
    expect(value).not.toContain('m.exp_backup_password_change()');
    const action = field.match(/<span class="pick-action[\s\S]*?<\/span>\s*<\/span>/)?.[0] ?? '';
    expect(action).toContain('m.exp_backup_password_set()');
    expect(action).toContain('m.exp_backup_password_change()');
  });
});

describe('the web schedule', () => {
  const web = blocks[0].body;
  const status = web.slice(web.indexOf('{#if webReady}'), web.indexOf('handle="auto-export"'));

  it('keeps the failed and waiting lines with the last backup they qualify', () => {
    expect(status).toContain('data-web-last-failure');
    expect(status).toContain('data-web-waiting-since');
  });

  it('is a field after the password, its note the hint', () => {
    const schedule = web.indexOf('onChange={setWebSchedule}');
    expect(schedule).toBeGreaterThan(web.indexOf("passwordField('web'"));
    expect(web).toContain('<p class="pick-hint" data-web-schedule-note>');
  });
});

describe('folder sync', () => {
  it('is the last field of both blocks, after the schedule', () => {
    for (const { body } of blocks) {
      const sync = body.indexOf('{@render folderSyncRows()}');
      expect(sync).toBeGreaterThan(body.indexOf('{m.exp_schedule()}'));
      expect(body.slice(sync)).not.toContain('class="field"');
    }
  });

  it('takes the field form, its note and its outcome as hints', () => {
    const rows = markup.match(/\{#snippet folderSyncRows\(\)\}([\s\S]*?)\{\/snippet\}/)?.[1] ?? '';
    expect(rows).toContain('<div class="field" data-folder-sync-row>');
    expect(rows).toContain('<span class="field-label">{m.exp_folder_title()}</span>');
    expect(rows).toMatch(/<p class="pick-hint swap" data-folder-sync-state=/);
  });
});
