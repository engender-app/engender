/* What a contributor sends: one file with the pack's structure and its source text. The
   form, the email route and the landing page all produce it, and packFromSubmission is the
   one place that decides whether it becomes a pack. Each rule is shown failing on a
   submission with the defect planted in it. */

import { describe, expect, test } from 'vitest';
import { packFromSubmission, packProblems, renderPackFiles, type BundledPack } from './packSchema.ts';
import { BUNDLED_PACKS } from './packs.ts';

const TODAY = '2027-01-05';
const polish = BUNDLED_PACKS.find(({ pack }) => pack.key === 'pl')!;

/** A small valid French submission. */
const french = () => ({
  pack: { key: 'fr', source: 'fr', steps: [{ key: 'fr-legal-request', note: true }, { key: 'fr-legal-hearing' }] },
  texts: {
    fr: {
      name: 'France',
      caveat: 'Ce parcours est un résumé.',
      markerNote: 'Vérifiez auprès du tribunal.',
      sources: 'Code civil, article 61-5',
      'fr-legal-request.title': 'Déposer la demande',
      'fr-legal-request.note': 'Auprès du tribunal judiciaire.',
      'fr-legal-hearing.title': 'Audience'
    }
  }
});

function problemsOf(submission: unknown, existing?: BundledPack): string[] {
  const result = packFromSubmission(submission, existing, TODAY);
  return 'problems' in result ? result.problems : [];
}

describe('a valid submission', () => {
  test('becomes a contributor pack stamped with the day it arrived and no reviewers', () => {
    const result = packFromSubmission(french(), undefined, TODAY);
    if ('problems' in result) throw new Error(result.problems.join('; '));
    expect(result.pack.pack).toMatchObject({ key: 'fr', source: 'fr', origin: 'contributors', reviewedOn: TODAY, reviewers: 0, institutions: [], renamed: {}, retired: [] });
    expect(packProblems(result.pack)).toEqual([]);
  });

  test('cannot claim a reviewer count, an origin or a review date of its own', () => {
    const sent = french();
    Object.assign(sent.pack, { origin: 'maintainer', reviewers: 9, reviewedOn: '2020-01-01' });
    const result = packFromSubmission(sent, undefined, TODAY);
    if ('problems' in result) throw new Error(result.problems.join('; '));
    expect(result.pack.pack).toMatchObject({ origin: 'contributors', reviewers: 0, reviewedOn: TODAY });
  });
});

describe('a malformed submission names what is wrong', () => {
  test.each([
    ['not an object', 'text', /submission is not an object/],
    ['no pack', { texts: french().texts }, /"pack" is not an object/],
    ['no texts', { pack: french().pack }, /"texts" is not an object/],
    ['a path in the key', { ...french(), pack: { ...french().pack, key: '../x' } }, /key/],
    ['a language that is a path', { ...french(), texts: { '../fr': french().texts.fr } }, /language/],
    ['a step that is not an object', { ...french(), pack: { ...french().pack, steps: ['fr-legal-request'] } }, /steps\[0\]/],
    ['a note flag that is not true or false', { ...french(), pack: { ...french().pack, steps: [{ key: 'fr-legal-request', note: 'yes' }] } }, /note/],
    ['a field the pack has no use for', { ...french(), pack: { ...french().pack, colour: 'blue' } }, /colour/],
    ['text that is not a string', { ...french(), texts: { fr: { ...french().texts.fr, name: 4 } } }, /name/],
    ['a string past the length limit', { ...french(), texts: { fr: { ...french().texts.fr, caveat: 'x'.repeat(5000) } } }, /caveat.*longer/]
  ])('%s', (_label, submission, message) => {
    expect(problemsOf(submission).join('\n')).toMatch(message);
  });

  test('a step with no title is the pack schema speaking, not a shape error', () => {
    const sent = french();
    delete (sent.texts.fr as Record<string, string>)['fr-legal-hearing.title'];
    expect(problemsOf(sent)).toEqual(['fr.json: no text for fr-legal-hearing.title']);
  });

  test('no source text at all', () => {
    expect(problemsOf({ ...french(), texts: {} }).join('\n')).toMatch(/source language "fr"/);
  });

  test('a step key outside the country', () => {
    const sent = french();
    sent.pack.steps[1] = { key: 'de-legal-hearing' };
    expect(problemsOf(sent).join('\n')).toMatch(/de-legal-hearing: does not start with "fr-"/);
  });
});

describe('an update to a pack that exists', () => {
  const update = () => {
    const pack = structuredClone(polish.pack);
    return { pack: { key: pack.key, source: pack.source, steps: pack.steps, institutions: pack.institutions, renamed: pack.renamed }, texts: { pl: { ...polish.texts.pl } } };
  };

  test('keeps the translations of unchanged steps and the pack origin', () => {
    const result = packFromSubmission(update(), polish, TODAY);
    if ('problems' in result) throw new Error(result.problems.join('; '));
    expect(result.pack.pack.origin).toBe(polish.pack.origin);
    expect(result.pack.texts.en).toEqual(polish.texts.en);
  });

  test('drops a translation of a step that got a new key', () => {
    const sent = update();
    const old = 'pl-legal-court-fee';
    const next = `${old}-2`;
    sent.pack.steps = sent.pack.steps.map((step) => (step.key === old ? { ...step, key: next } : step));
    sent.pack.renamed = { [old]: next };
    for (const suffix of ['title', 'note']) {
      sent.texts.pl[`${next}.${suffix}`] = sent.texts.pl[`${old}.${suffix}`];
      delete sent.texts.pl[`${old}.${suffix}`];
    }
    const result = packFromSubmission(sent, polish, TODAY);
    if ('problems' in result) throw new Error(result.problems.join('; '));
    expect(result.pack.texts.en[`${old}.title`]).toBeUndefined();
    expect(result.pack.texts.en['pl-legal-which-court.title']).toBe(polish.texts.en['pl-legal-which-court.title']);
  });

  test('cannot change the source language', () => {
    const sent = update();
    sent.pack.source = 'en';
    expect(problemsOf(sent, polish).join('\n')).toMatch(/source language/);
  });
});

test('rendering the bundled Polish pack gives its files byte for byte', async () => {
  const { readFileSync } = await import('node:fs');
  // The languages Weblate adds are written by Weblate, not by this renderer.
  const { en, pl } = polish.texts;
  const files = renderPackFiles({ pack: polish.pack, texts: { en, pl } });
  expect(Object.keys(files).sort()).toEqual(['en.json', 'pack.json', 'pl.json']);
  for (const [name, text] of Object.entries(files)) {
    expect(text, name).toBe(readFileSync(new URL(`./packs/pl/${name}`, import.meta.url), 'utf8'));
  }
});

test('an update keeps the review date, the reviewer count, earlier renames and earlier retired keys', () => {
  const existing: BundledPack = { pack: { ...polish.pack, reviewedOn: '2026-01-01', reviewers: 2, renamed: { 'pl-old': 'pl-legal-birth-certificate' }, retired: ['pl-legal-gone'] }, texts: polish.texts };
  const sent = { pack: { key: 'pl', source: 'pl', steps: polish.pack.steps, institutions: polish.pack.institutions, retired: ['pl-legal-gone', 'pl-legal-other'] }, texts: { pl: polish.texts.pl } };
  const result = packFromSubmission(sent, existing, TODAY);
  if ('problems' in result) throw new Error(result.problems.join('; '));
  expect(result.pack.pack).toMatchObject({ reviewedOn: '2026-01-01', reviewers: 2, renamed: { 'pl-old': 'pl-legal-birth-certificate' }, retired: ['pl-legal-gone', 'pl-legal-other'] });
});
