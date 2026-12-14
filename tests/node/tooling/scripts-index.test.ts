/* scripts/README.md groups every npm script by purpose. It is read against
   package.json, so a script added without an entry fails here, and so does
   an entry for a script that no longer exists. */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const root = new URL('../../../', import.meta.url);
const scripts = Object.keys(JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).scripts);
const indexed = [...readFileSync(new URL('scripts/README.md', root), 'utf8').matchAll(/^- `npm (?:run )?([^`]+)`/gm)].map((m) => m[1]);
// npm runs these by itself; the index covers the commands a person types.
const typed = scripts.filter((name) => !['postinstall', 'precheck', 'pretest'].includes(name));

test('every npm script has an entry in scripts/README.md', () => {
  expect(typed.filter((name) => !indexed.includes(name))).toEqual([]);
});

test('every entry names an npm script that exists', () => {
  expect(indexed.filter((name) => !scripts.includes(name))).toEqual([]);
  expect(new Set(indexed).size).toBe(indexed.length);
});
