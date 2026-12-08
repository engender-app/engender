/* Custom scales: a name names one scale, and a blank one is refused instead of
   falling back to a default that several scales could share. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { journalWithBuiltIns } from './test-support.ts';

const scale = (name: string) => ({ name, low: 'low', high: 'high', min: 0, max: 100 });

test('a scale whose name matches another, ignoring case and surrounding spaces, is refused', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.dimensions.addCustomDimension(scale('Voice'));
  for (const again of ['Voice', 'voice', 'VOICE', '  Voice ']) {
    await assert.rejects(journal.dimensions.addCustomDimension(scale(again)), /already a scale/, JSON.stringify(again));
  }
  const names = (await journal.dimensions.getDimensions()).map((d) => d.name.toLowerCase());
  assert.equal(names.filter((n) => n === 'voice').length, 1);
});

test('a blank scale name is refused', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(journal.dimensions.addCustomDimension(scale('')), /blank/);
  await assert.rejects(journal.dimensions.addCustomDimension(scale('  \n ')), /blank/);
});

test('renaming a scale onto another is refused; changing its own case is not', async () => {
  const { journal } = await journalWithBuiltIns();
  const a = await journal.dimensions.addCustomDimension(scale('Alpha'));
  await journal.dimensions.addCustomDimension(scale('Beta'));
  await assert.rejects(journal.dimensions.renameCustomDimension(a.key, { name: ' beta', low: 'l', high: 'h' }), /already a scale/);
  await assert.rejects(journal.dimensions.renameCustomDimension(a.key, { name: '', low: 'l', high: 'h' }), /blank/);
  await journal.dimensions.renameCustomDimension(a.key, { name: 'ALPHA', low: 'l', high: 'h' });
  assert.equal((await journal.dimensions.getDimensions()).find((d) => d.key === a.key)?.name, 'ALPHA');
});

test('a legacy duplicate scale keeps its name through an edit of its ends', async () => {
  const { journal, db } = await journalWithBuiltIns();
  const a = await journal.dimensions.addCustomDimension(scale('Twin'));
  db.raw.prepare('UPDATE gender_dimension SET name = ? WHERE key = ?').run('twin', a.key);
  const b = await journal.dimensions.addCustomDimension(scale('Other'));
  db.raw.prepare('UPDATE gender_dimension SET name = ? WHERE key = ?').run('Twin', b.key);
  await journal.dimensions.renameCustomDimension(b.key, { name: 'Twin', low: 'new low', high: 'new high' });
  assert.equal((await journal.dimensions.getDimensions()).find((d) => d.key === b.key)?.low, 'new low');
});
