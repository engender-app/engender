/* A file the editor could not read says so.

   Adding a recording or a video from a file reads the whole file, and a read can fail: the
   provider goes away, the device runs short of memory. Both handlers once had no catch, so
   the button did nothing and said nothing.

   A source contract, like EntryEditor.gates.test.ts: a `.svelte` file has no node-tier
   mount. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const editor = readFileSync(root + '/src/lib/components/EntryEditor.svelte', 'utf8');

const body = (name: string) => {
  const start = editor.indexOf(`async function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  return editor.slice(start, editor.indexOf('\n  }\n', start));
};

describe('adding a file the editor cannot read', () => {
  it('addRecordingFile catches the failure and tells the person', () => {
    expect(body('addRecordingFile')).toMatch(/catch \(error\) \{[^}]*toast\(m\.picker_failed\(\)\)/);
  });

  // A video comes through the store, which owns the camera and picker refusals.
  it('a video the store cannot take is told to the person there', () => {
    const store = readFileSync(root + '/src/lib/stores/videoRecording.ts', 'utf8');
    expect(store).toMatch(/catch \(error\) \{[\s\S]*?toast\(m\.picker_failed\(\)\)/);
  });
});
