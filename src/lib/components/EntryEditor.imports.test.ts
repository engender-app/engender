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
  it.each(['addRecordingFile', 'addVideoFile'])('%s catches the failure and tells the person', (name) => {
    expect(body(name)).toMatch(/catch \(error\) \{[^}]*toast\(m\.picker_failed\(\)\)/);
  });
});
