import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bannedPackWords, packFindings } from '../../../scripts/check-packs.mjs';

it('the bundled packs hold no banned stem', () => {
  expect(packFindings()).toEqual([]);
});

it('finds each stem in any case and inflection, and nothing in ordinary text', () => {
  expect(bannedPackWords('Transseksualizm\nok\nTRANSEKSUALNY tranny Hermafrodyta hermaphrodite Transvestit').map((found) => found.word)).toEqual([
    'Transseksu',
    'TRANSEKSU',
    'tranny',
    'Hermafrod',
    'hermaphrod',
    'Transvest'
  ]);
  expect(bannedPackWords('Transition, transgender, transport, Tranzycja, translation')).toEqual([]);
});

it('fails a pack file with a planted word, naming the file and line', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'packs-'));
  mkdirSync(join(dir, 'xx'));
  try {
    writeFileSync(join(dir, 'xx', 'en.json'), '{\n  "name": "Somewhere",\n  "caveat": "For every transsexual reader."\n}\n');
    expect(packFindings(dir).map(({ line, word }) => [line, word])).toEqual([[3, 'transsexu']]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
