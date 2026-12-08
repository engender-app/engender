/* red-team J6: every leading formula character, in every attacker-reachable
   text field of the plain CSV (note, custom tag label, custom dimension name). */
import { describe, expect, it } from 'vitest';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import type { ArchiveEntry, ArchiveJournal } from './payload.ts';
import { journalCsv, type PlainNaming } from './plain.ts';

const naming: PlainNaming = { dimensionName: (k) => k, tagLabel: (id) => id };

function journal(text: string): ArchiveJournal {
  const entry = {
    uuid: 'e', epochDay: 20468, timestamp: 0, mood: null, note: text, dims: { d: 1 }, tags: ['t'], photos: [],
    recordings: [], videos: [], bodyRegions: {}, starred: false, presentationId: null
  } as unknown as ArchiveEntry;
  return {
    ...emptyArchiveJournal(),
    dimensions: [{ key: 'd', name: text, low: '', high: '', min: 0, max: 10, builtIn: false, hidden: false }],
    tagGroups: [{ key: 'g', name: '', enabled: true, builtIn: false, tags: [{ id: 't', label: text, builtIn: false, hidden: false }] }],
    entries: [entry]
  };
}

/** A CSV reader just good enough to see what a spreadsheet would see as each field's first character. */
function fields(csv: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < csv.length) {
    let value = '';
    if (csv[i] === '"') {
      i += 1;
      while (i < csv.length && !(csv[i] === '"' && csv[i + 1] !== '"')) { value += csv[i] === '"' ? (i += 1, '"') : csv[i]; i += 1; }
      i += 1;
    } else {
      while (i < csv.length && csv[i] !== ',' && csv[i] !== '\n') { value += csv[i]; i += 1; }
    }
    out.push(value);
    if (csv[i] === ',' || csv[i] === '\n') i += 1;
  }
  return out;
}

describe('red-team J6: CSV formula injection', () => {
  for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
    const text = `${lead}HYPERLINK("http://evil.example","x")`;
    it(`a field starting with ${JSON.stringify(lead)} is guarded in the note, tag label and dimension header`, () => {
      const cells = fields(journalCsv(journal(text), naming));
      const risky = cells.filter((cell) => cell.includes('HYPERLINK'));
      expect(risky.length).toBe(3);
      for (const cell of risky) expect(cell.startsWith("'"), JSON.stringify(cell)).toBe(true);
    });
  }

  it('a harmless field is left alone', () => {
    expect(fields(journalCsv(journal('plain text'), naming)).filter((c) => c === 'plain text').length).toBe(3);
  });
});
