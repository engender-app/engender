/* Every deletion a screen offers runs through `undoable` and offers Undo (deleteUndo.ts),
   apart from the few named below with the reason each is not.

   A text scan of the screens and components for a journal delete called directly -
   `journal.<area>.delete…(`, `remove…(` or `purge…(` - rather than on the journal
   `undoable` hands its callback. Blind spots: a delete reached through another name for the
   journal, or one a helper module outside src/routes and src/lib/components calls, is not
   seen. */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'vitest';

const root = process.cwd();

const NOT_UNDOABLE: Record<string, string> = {
  'entries.deleteEntry': 'moves the entry to Trash, which is its own way back (phase 5 ticket 19)',
  'entries.purgeEntry': 'Delete forever, from Trash, is final on purpose (functional audit ticket 46)',
  'entries.purgeEntries': 'Empty Trash is Delete forever for every entry in it, so it is final too'
};

/* Deletes that are themselves an Undo: each takes back a record the same screen
   created a moment earlier, from that save's own toast. Named with the screen, so a
   new direct delete of the same kind elsewhere is still caught. */
const UNDO_OF_A_CREATION: Record<string, string> = {
  'doses.deleteDose in src/routes/care/doses/+page.svelte':
    'Undo on a dose logged from a waiting schedule slot; the slot waits again',
  'taper.deleteSession in src/routes/health/dilation/+page.svelte':
    'Undo on a session ticked from its row, only while it is still the blank tick'
};

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(svelte|ts)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

test('every deletion a screen offers can be undone, or is named here with the reason it cannot', () => {
  const direct = new Set<string>();
  for (const path of [...sources(join(root, 'src/routes')), ...sources(join(root, 'src/lib/components'))]) {
    for (const [, call] of readFileSync(path, 'utf8').matchAll(/\bjournal\.(\w+\.(?:delete|remove|purge)\w*)\(/g)) {
      const site = `${call} in ${relative(root, path)}`;
      if (!(call in NOT_UNDOABLE) && !(site in UNDO_OF_A_CREATION)) direct.add(site);
    }
  }
  assert.deepEqual([...direct].sort(), []);
});
