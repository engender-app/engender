/* Lab results and hair removal keep their provider as plain text, and the provider fields
   suggest from the appointments' providers without linking to them. A released-format Archive
   (the committed golden one) restores those strings untouched and writes them back the same. */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { openArchive } from '../archive/pack.ts';
import { archivePath, emptyDevice, GOLDEN_PASSWORD, oneShot } from './golden-archive-fixture.ts';

test('the golden archive round-trips lab and hair removal provider text and the provider list unchanged', async () => {
  const opened = await openArchive(oneShot(new Uint8Array(readFileSync(archivePath))), GOLDEN_PASSWORD);
  const before = opened.payload.journal;
  assert.ok(before.labResults.some((r) => r.provider !== ''), 'the fixture carries a lab provider');
  assert.ok(before.hairRemovalSessions.some((s) => s.provider !== ''), 'the fixture carries a hair removal provider');

  const target = await emptyDevice();
  await target.archive.replace({ journal: before, files: opened.files });
  const after = (await target.archive.snapshot()).journal;

  assert.deepEqual(after.labResults.map((r) => r.provider), before.labResults.map((r) => r.provider));
  assert.deepEqual(after.hairRemovalSessions.map((s) => s.provider), before.hairRemovalSessions.map((s) => s.provider));
  assert.deepEqual(after.providers, before.providers);
});
