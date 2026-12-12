/* The Weblate glossary is generated from messages/lexicon.json, so the
   committed file must be what the lexicon gives today, and every term must
   say what it means to a translator who has only the English. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GLOSSARY_FILE, glossaryTbx } from '../../../scripts/glossary.mjs';
import { lexiconProblem } from '../../../scripts/lexicon-core.mjs';
import { readLexicon, writeLexicon } from '../../../scripts/strings.mjs';

const lexicon = JSON.parse(readFileSync('messages/lexicon.json', 'utf8'));

function noun(id: string, extra: Record<string, unknown> = {}) {
  const pl = Object.fromEntries(['nom', 'gen', 'dat', 'acc', 'ins', 'loc', 'voc']
    .flatMap((c) => [[`${c}.sg`, `${id}-${c}`], [`${c}.pl`, `${id}-${c}-pl`]]));
  return { id, kind: 'noun', confirmed: true, note: 'maintainer only', explanation: `What ${id} means.`,
    en: { forms: { sg: id, pl: `${id}s` }, avoid: [] }, pl: { forms: pl, avoid: [] }, ...extra };
}

describe('the committed glossary', () => {
  it('is what the lexicon generates', () => {
    expect(readFileSync(GLOSSARY_FILE, 'utf8')).toBe(glossaryTbx(lexicon));
  });

  it('explains every term', () => {
    const unexplained = lexicon.terms.filter((term: { explanation?: string }) => !term.explanation?.trim())
      .map((term: { id: string }) => term.id);
    expect(unexplained).toEqual([]);
  });
});

describe('glossaryTbx', () => {
  it('gives one terminology entry per term, English singular to Polish nominative, explanation but no note', () => {
    const tbx = glossaryTbx({ terms: [noun('dose')] });
    expect(tbx).toContain('<termEntry id="dose" weblate-flags="terminology">');
    expect(tbx).toContain('<descrip>What dose means.</descrip>');
    expect(tbx).toContain('<langSet xml:lang="en"><tig><term>dose</term></tig></langSet>');
    expect(tbx).toContain('<langSet xml:lang="pl"><tig><term>dose-nom</term></tig></langSet>');
    expect(tbx).not.toContain('maintainer only');
  });

  it('marks an untranslatable term read-only', () => {
    const tbx = glossaryTbx({ terms: [noun('engender', { untranslatable: true })] });
    expect(tbx).toContain('<descrip type="Translation needed">No</descrip>');
    expect(glossaryTbx({ terms: [noun('dose')] })).not.toContain('Translation needed');
  });

  it('leaves out a Polish side that has no word yet, and escapes markup', () => {
    const term = noun('a&b', { explanation: 'Say <b> & "c".' });
    term.pl.forms['nom.sg'] = '';
    const tbx = glossaryTbx({ terms: [term] });
    expect(tbx).toContain('<termEntry id="a&amp;b" weblate-flags="terminology">');
    expect(tbx).toContain('<descrip>Say &lt;b&gt; &amp; &quot;c&quot;.</descrip>');
    expect(tbx).not.toContain('xml:lang="pl"');
  });
});

describe('lexicon shape', () => {
  it('takes an optional explanation and untranslatable flag of the right types', () => {
    expect(lexiconProblem({ terms: [noun('dose')] })).toBeNull();
    expect(lexiconProblem({ terms: [noun('dose', { explanation: 3 })] })).toBe('dose: explanation is text.');
    expect(lexiconProblem({ terms: [noun('dose', { untranslatable: 'yes' })] })).toBe('dose: untranslatable is true or false.');
  });
});

describe('saving the lexicon', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

  it('regenerates the glossary beside it', () => {
    const root = mkdtempSync(join(tmpdir(), 'glossary-'));
    roots.push(root);
    mkdirSync(join(root, 'messages'));
    const saved = { terms: [noun('dose')] };
    writeLexicon(root, { revision: readLexicon(root).revision, lexicon: saved });
    expect(readFileSync(join(root, GLOSSARY_FILE), 'utf8')).toBe(glossaryTbx(saved));
  });
});
