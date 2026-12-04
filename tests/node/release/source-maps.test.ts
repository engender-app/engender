/* source-maps.mjs: a build's maps leave build/ before anything serves, caches or packs it,
   and a reported location reads back to source from them. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { mapLocation, moveSourceMaps } from '../../../scripts/source-maps.mjs';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'maps-'));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

it('moves every map out of the build, keeping its path, and leaves the rest', () => {
  const root = tree({
    'build/_app/immutable/chunks/a.js': 'a()',
    'build/_app/immutable/chunks/a.js.map': '{}',
    'build/_app/immutable/assets/b.css.map': '{}',
    'build/index.html': '<html>',
    'sourcemaps/stale.js.map': 'from the last build'
  });
  const moved = moveSourceMaps(join(root, 'build'), join(root, 'sourcemaps'));
  expect(moved).toBe(2);
  expect(existsSync(join(root, 'build/_app/immutable/chunks/a.js.map'))).toBe(false);
  expect(existsSync(join(root, 'build/_app/immutable/chunks/a.js'))).toBe(true);
  expect(readFileSync(join(root, 'sourcemaps/_app/immutable/chunks/a.js.map'), 'utf8')).toBe('{}');
  expect(existsSync(join(root, 'sourcemaps/_app/immutable/assets/b.css.map'))).toBe(true);
  expect(existsSync(join(root, 'sourcemaps/stale.js.map'))).toBe(false);
});

/* A map by hand: line 1 of the bundle, column 0 is src/a.ts 1:0, column 10 is src/b.ts 3:4
   named `readTile`. Segments are base64 VLQ: [col, source, line, column, name]. */
const MAP = {
  version: 3,
  sources: ['../../../src/a.ts', '../../../src/b.ts'],
  names: ['readTile'],
  mappings: 'AAAA,UCEIA'
};

it('reads a reported location back to its source, line, column and name', () => {
  const root = tree({ '_app/immutable/chunks/a.js.map': JSON.stringify(MAP) });
  expect(mapLocation(root, '/_app/immutable/chunks/a.js:1:12')).toEqual({
    source: 'src/b.ts',
    line: 3,
    column: 4,
    name: 'readTile'
  });
  expect(mapLocation(root, '/_app/immutable/chunks/a.js:1:3')).toEqual({ source: 'src/a.ts', line: 1, column: 0, name: null });
});

it('reads a location as the report shows it, without the build prefix', () => {
  const root = tree({ '_app/immutable/chunks/a.js.map': JSON.stringify(MAP) });
  expect(mapLocation(root, 'chunks/a.js:1:12').source).toBe('src/b.ts');
});

it('says so when there is no map for the file', () => {
  const root = tree({});
  expect(() => mapLocation(root, '/_app/immutable/chunks/none.js:1:1')).toThrow(/no map/);
});
