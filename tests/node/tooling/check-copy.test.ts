/* The two copy checks CI runs: the two catalogues have to hold the same keys, and no screen
   may grow new user-facing text that never reaches them.

   A missing key that source code actually calls is already a type error - paraglide
   generates one function per key, so `m.nothing_like_this()` fails `npm run check`. What
   that cannot see is a key present in English and absent in Polish, since the runtime falls
   back to the base locale and prints English at a Polish reader. Hence the parity half. */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogueFindings, catalogueOrderProblems, catalogueProblems, coverageProblems, fixCatalogues, findLiterals, ratchetProblems } from '../../../scripts/check-copy.mjs';
import { serializeCatalogue } from '../../../scripts/catalogue.mjs';

describe('catalogueProblems', () => {
  it('passes two catalogues holding the same keys', () => {
    expect(catalogueProblems({ hello: 'Hello' }, { hello: 'Dzień dobry' })).toEqual([]);
  });

  it('reports a key the Polish catalogue is missing', () => {
    const problems = catalogueProblems({ hello: 'Hello', bye: 'Bye' }, { hello: 'Dzień dobry' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('bye');
    expect(problems[0]).toContain('pl.json');
  });

  it('reports a key only Polish has, which is a key nothing can be falling back to', () => {
    const problems = catalogueProblems({ hello: 'Hello' }, { hello: 'Dzień dobry', czesc: 'Cześć' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('czesc');
    expect(problems[0]).toContain('en.json');
  });

  it('compares plural groups, so Polish few and many are not missing from English', () => {
    const en = { n_days_one: '{{count}} day', n_days_other: '{{count}} days' };
    const pl = { n_days_one: '{{count}} dzień', n_days_few: '{{count}} dni', n_days_many: '{{count}} dni', n_days_other: '{{count}} dnia' };
    expect(catalogueProblems(en, pl)).toEqual([]);
  });

  it('names the message, not a form, when a whole plural group is missing', () => {
    const problems = catalogueProblems({ n_days_one: 'a', n_days_other: 'b' }, {});
    expect(problems).toEqual(['n_days is missing from messages/pl.json']);
  });
});

describe('catalogueOrderProblems', () => {
  const unsorted = '{\n  "b": "B",\n  "n_other": "N",\n  "n_one": "1",\n  "a": "A"\n}\n';

  it('names a catalogue that is not in serializer order', () => {
    const problems = catalogueOrderProblems({ 'messages/en.json': unsorted });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('messages/en.json');
    expect(problems[0]).toContain('--fix');
  });

  it('passes once fixCatalogues, which --fix runs, has rewritten the file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'catalogue-'));
    try {
      const file = join(directory, 'en.json');
      writeFileSync(file, unsorted);
      fixCatalogues([file]);
      const fixed = readFileSync(file, 'utf8');
      expect(catalogueOrderProblems({ [file]: fixed })).toEqual([]);
      expect(Object.keys(JSON.parse(fixed))).toEqual(['a', 'b', 'n_one', 'n_other']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('plural groups in the other checks', () => {
  const pl = { n_days_one: '{{count}} dzień', n_days_few: '{{count}} dni', n_days_many: '{{count}} dni', n_days_other: '{{count}} dnia' };
  const messages = (found: { message: string }[]) => found.map(({ message }) => message);

  it('counts a plural group as called when its base key is called', () => {
    expect(catalogueFindings(pl, pl, new Set(['n_days']))).toEqual([]);
  });

  it('reports an uncalled plural group once, by its base key', () => {
    const found = messages(catalogueFindings(pl, pl, new Set()));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('m.n_days ');
  });

  it('reads plural variants for words that gender the reader', () => {
    const found = catalogueFindings({ n_one: 'x', n_few: 'x', n_other: 'x' }, { n_one: 'x', n_few: 'Zrobiłaś {{count}}', n_other: 'x' }, new Set(['n', 'n_one', 'n_few', 'n_other']));
    expect(messages(found)).toEqual(['n_few genders the reader: "Zrobiłaś" in messages/pl.json']);
  });

  it('skips an allow-listed key whose adjective agrees with a noun', () => {
    const catalogue = { effects_axis_summary_one: '{{count}} zauważona zmiana' };
    expect(catalogueFindings(catalogue, catalogue, new Set(['effects_axis_summary']))).toEqual([]);
  });
});

describe('findLiterals', () => {
  const texts = (source: string) => findLiterals(source).map((found) => found.text);

  it('finds text written straight into the markup', () => {
    expect(texts('<p>Choose a journal passphrase</p>')).toEqual(['Choose a journal passphrase']);
  });

  it('says nothing about text that came from the catalogues', () => {
    expect(texts('<p>{m.nav_settings()}</p>')).toEqual([]);
  });

  it('leaves markup that carries no words alone', () => {
    // Separators, arrows and the punctuation between two catalogue calls.
    expect(texts('<p>{m.a()} · {m.b()} — {m.c()}</p>')).toEqual([]);
  });

  it('finds an attribute a screen reader reads out', () => {
    expect(texts('<nav aria-label="Main"><a href="/">{m.home()}</a></nav>')).toEqual(['Main']);
  });

  it('leaves attributes nobody reads alone', () => {
    expect(texts('<div class="screen" data-testid="entry" style="color:red"></div>')).toEqual([]);
  });

  it('does not read the script block, where a string may be anything', () => {
    expect(texts('<script lang="ts">\n  const label = "not markup";\n</script>\n<p>{label}</p>')).toEqual([]);
  });

  it('does not read a markup comment', () => {
    expect(texts('<!-- No name in the greeting on purpose -->\n<p>{m.hello()}</p>')).toEqual([]);
  });

  it('looks inside blocks, where the copy that gets forgotten lives', () => {
    expect(texts('{#if broken}<p>Something went wrong</p>{/if}')).toEqual(['Something went wrong']);
  });

  it('reports where in the file each one is, so the count can be acted on', () => {
    expect(findLiterals('<p>Hello</p>')[0].line).toBe(1);
  });

  it('leaves a style directive alone - its "px" is CSS, not copy', () => {
    expect(texts('<div style:--seg-x="{pill.x}px"></div>')).toEqual([]);
  });
});

describe('ratchetProblems', () => {
  it('passes a file that still has exactly the literals it had', () => {
    expect(ratchetProblems({ 'a.svelte': 3 }, { 'a.svelte': 3 })).toEqual([]);
  });

  it('rejects a file that grew new ones', () => {
    const problems = ratchetProblems({ 'a.svelte': 4 }, { 'a.svelte': 3 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('a.svelte');
    expect(problems[0]).toContain('4');
  });

  it('rejects a screen that starts out with text outside the catalogues', () => {
    const problems = ratchetProblems({ 'new.svelte': 2 }, {});
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('new.svelte');
  });

  it('rejects a stale baseline after copy moved into the catalogues', () => {
    /* Left alone, an unlowered number is room for the same screen to regress back to it in
       silence. Lowering it is the visible half of the work do. */
    const problems = ratchetProblems({ 'a.svelte': 1 }, { 'a.svelte': 3 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/1/);
  });

  it('rejects a baseline entry for a file with nothing left to fix', () => {
    expect(ratchetProblems({}, { 'a.svelte': 3 })).toHaveLength(1);
  });
});

describe('coverageProblems', () => {
  const sources: Record<string, string> = { 'a.svelte': 'm.hello()' };
  const read = (file: string) => sources[file] ?? null;

  it('passes entries whose key and sources are live', () => {
    expect(coverageProblems({ hello: { sources: ['a.svelte'] } }, { hello: 'Hello' }, read)).toEqual([]);
  });

  it('accepts a base key whose catalogue entries are a plural group', () => {
    const catalogue = { hello_one: 'a hello', hello_other: 'hellos' };
    expect(coverageProblems({ hello: { sources: ['a.svelte'] } }, catalogue, read)).toEqual([]);
  });

  it('rejects a key the catalogue no longer has', () => {
    const problems = coverageProblems({ gone: { sources: [] } }, { hello: 'Hello' }, read);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('gone');
  });

  it('rejects a source that is missing or no longer uses the key', () => {
    const problems = coverageProblems({ hello: { sources: ['b.svelte', 'a.svelte'] }, bye: { sources: ['a.svelte'] } },
      { hello: 'Hello', bye: 'Bye' }, read);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('does not exist');
    expect(problems[1]).toContain('does not use it');
  });
});
