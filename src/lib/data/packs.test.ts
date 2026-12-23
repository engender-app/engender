/* Country packs as data. With the wording in JSON there is no typecheck to catch a step
   with no title, so packProblems has to, and each rule here is shown failing on a pack with
   the defect planted in it. */

import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import { BUNDLED_PACKS, packLanguage, packProblems, packString, type BundledPack, type Pack } from './packs.ts';
import { lostKeys } from './packSchema.ts';
import * as labels from './vocabulary/roadmapLabels.ts';

const { overwriteGetLocale } = await import('../paraglide/runtime.js');

const polish = BUNDLED_PACKS.find(({ pack }) => pack.key === 'pl')!;

/** The Polish pack with its structure or one language's text changed. */
function planted(change: { pack?: Partial<Pack>; text?: Record<string, Record<string, string | undefined>> }): BundledPack {
  const texts = { ...polish.texts };
  for (const [language, edits] of Object.entries(change.text ?? {})) {
    const next: Record<string, string> = { ...texts[language] };
    for (const [id, value] of Object.entries(edits)) {
      if (value === undefined) delete next[id];
      else next[id] = value;
    }
    texts[language] = next;
  }
  return { pack: { ...polish.pack, ...change.pack }, texts };
}

/* A pack arrives as a pull request that only adds packs/<cc>/, so the bundle has to be the
   folder, not a list someone must also edit. */
test('every folder in packs/ is bundled, with every language file in it', () => {
  const root = new URL('./packs/', import.meta.url);
  const folders = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  expect(BUNDLED_PACKS.map(({ pack }) => pack.key).sort()).toEqual(folders);
  for (const { pack, texts } of BUNDLED_PACKS) {
    const files = readdirSync(new URL(`./packs/${pack.key}/`, import.meta.url)).filter((name) => name !== 'pack.json').map((name) => name.replace(/\.json$/, ''));
    expect(Object.keys(texts).sort(), pack.key).toEqual(files.sort());
  }
});

test('every bundled pack is whole', () => {
  for (const bundle of BUNDLED_PACKS) expect(packProblems(bundle), bundle.pack.key).toEqual([]);
});

/* What roadmap_check rows store: these must never change, or a tick made before the move
   would stop showing. */
test('the Polish pack keeps its pack key and every step and institution key', () => {
  expect(polish.pack.key).toBe('pl');
  expect(polish.pack.source).toBe('pl');
  expect(polish.pack.steps.map((step) => step.key)).toEqual([
    'pl-legal-birth-certificate',
    'pl-legal-which-court',
    'pl-legal-court-fee',
    'pl-legal-opinions',
    'pl-legal-application',
    'pl-legal-file-it',
    'pl-legal-formal-defects',
    'pl-legal-remote-hearing',
    'pl-legal-closed-hearing',
    'pl-legal-fee-waiver',
    'pl-legal-expert',
    'pl-legal-written-reasons',
    'pl-legal-appeal',
    'pl-legal-final-copy',
    'pl-legal-new-birth-copy',
    'pl-legal-name-usc',
    'pl-legal-document-set'
  ]);
  expect(polish.pack.institutions).toEqual([
    'pl-legal-pesel',
    'pl-legal-id-card',
    'pl-legal-passport',
    'pl-legal-driving-licence',
    'pl-legal-bank',
    'pl-legal-zus-ceidg',
    'pl-legal-employer',
    'pl-legal-diplomas'
  ]);
  // Weblate adds a file for every language someone starts, so there may be more.
  expect(Object.keys(polish.texts)).toEqual(expect.arrayContaining(['en', 'pl']));
});

describe('a planted defect is a problem', () => {
  test('a step with no title in the source file', () => {
    expect(packProblems(planted({ text: { pl: { 'pl-legal-court-fee.title': undefined } } }))).toEqual([
      'pl.json: no text for pl-legal-court-fee.title',
      // and the English title is now a translation of nothing
      'en.json: pl-legal-court-fee.title is not in the source'
    ]);
    expect(packProblems(planted({ text: { pl: { 'pl-legal-court-fee.title': '  ' } } }))).toEqual([
      'pl.json: no text for pl-legal-court-fee.title'
    ]);
  });

  test('a note flag with no note', () => {
    const steps = polish.pack.steps.map((step) => (step.key === 'pl-legal-birth-certificate' ? { ...step, note: true } : step));
    expect(packProblems(planted({ pack: { steps } }))).toEqual(['pl.json: no text for pl-legal-birth-certificate.note']);
  });

  test('a translation key the source does not have', () => {
    expect(packProblems(planted({ text: { en: { 'pl-legal-court-file.title': 'File the case' } } }))).toEqual([
      'en.json: pl-legal-court-file.title is not in the source'
    ]);
  });

  /* A fee or a deadline reworded in the source without a new key leaves the old figure in
     every translation (the Weblate experiment in the spec); the figures disagree then. */
  test('a translation missing a figure the source has', () => {
    expect(packProblems(planted({ text: { pl: { 'pl-legal-court-fee.title': 'Opłata 200 zł na konto sądu' } } }))).toEqual([
      'en.json: pl-legal-court-fee.title lacks the source\'s 200'
    ]);
    expect(packProblems(planted({ text: { en: { 'pl-legal-formal-defects.title': 'Seven days to fix formal defects' } } }))).toEqual([
      'en.json: pl-legal-formal-defects.title lacks the source\'s 7'
    ]);
    // A figure of the translation's own is fine.
    expect(packProblems(planted({ text: { en: { 'pl-legal-appeal.note': 'Within 14 days of delivery.' } } }))).toEqual([]);
  });

  test('a note in the source for a step with no note flag', () => {
    expect(packProblems(planted({ text: { pl: { 'pl-legal-birth-certificate.note': 'Notatka' } } }))).toEqual([
      'pl.json: pack.json asks for no pl-legal-birth-certificate.note'
    ]);
  });

  test('a renamed key that is still a step, or points at no step', () => {
    expect(packProblems(planted({ pack: { renamed: { 'pl-legal-appeal': 'pl-legal-expert', 'pl-legal-court-file': 'pl-legal-gone' } } }))).toEqual([
      'renamed pl-legal-appeal: still a step',
      'renamed pl-legal-court-file: "pl-legal-gone" is not a step'
    ]);
  });

  test('a retired key that is still a step, still renamed, outside the pack, or listed twice', () => {
    const retired = ['pl-legal-appeal', 'pl-legal-gone', 'pl-legal-gone', 'xx-legal-old', 'pl-legal-pesel'];
    expect(packProblems(planted({ pack: { retired, renamed: { 'pl-legal-gone': 'pl-legal-expert' } } }))).toEqual([
      'retired pl-legal-appeal: still a step or an institution',
      'retired pl-legal-gone: also renamed',
      'retired pl-legal-gone: listed twice',
      'retired xx-legal-old: does not start with "pl-"',
      'retired pl-legal-pesel: still a step or an institution'
    ]);
  });

  test('a pack with no retired list', () => {
    const { retired: _, ...rest } = polish.pack;
    expect(packProblems({ pack: rest as Pack, texts: polish.texts })).toEqual(['pl: retired is not a list of keys']);
  });

  test('a step key outside the pack, or listed twice', () => {
    const steps = [...polish.pack.steps, { key: 'pl-legal-birth-certificate' }, { key: 'xx-legal-first' }];
    const texts = { pl: { 'xx-legal-first.title': 'Pierwszy' } };
    expect(packProblems(planted({ pack: { steps }, text: texts }))).toEqual([
      'pl-legal-birth-certificate: listed twice',
      'xx-legal-first: does not start with "pl-"'
    ]);
  });
});

describe('a language the pack has no file for', () => {
  test('reads the source language, string by string', () => {
    expect(packLanguage(polish, 'xx')).toBe('pl');
    expect(packString(polish, 'pl-legal-court-fee.title', 'xx')).toBe(polish.texts.pl['pl-legal-court-fee.title']);
    expect(packLanguage(polish, 'en')).toBe('en');
    expect(packString(polish, 'pl-legal-court-fee.title', 'en')).toBe(polish.texts.en['pl-legal-court-fee.title']);
  });

  /* The new-key rule: a step reworded under a new key has no translation until somebody
     writes one, and shows in the source meanwhile. */
  test('a string the translation lacks reads as the source', () => {
    const bundle = planted({ text: { en: { 'pl-legal-court-fee.title': undefined } } });
    expect(packString(bundle, 'pl-legal-court-fee.title', 'en')).toBe(polish.texts.pl['pl-legal-court-fee.title']);
  });
});

describe('the roadmap wording in a language the pack has no file for', () => {
  afterEach(() => overwriteGetLocale(() => 'en'));

  test('steps and notes show in Polish, and the screen says the pack is not translated', () => {
    overwriteGetLocale(() => 'xx' as 'en');
    expect(labels.roadmapPackLanguage('pl')).toBe('pl');
    expect(labels.roadmapGoalTitle('pl-legal-court-fee')).toBe(polish.texts.pl['pl-legal-court-fee.title']);
    expect(labels.roadmapGoalNote('pl-legal-court-fee')).toBe(polish.texts.pl['pl-legal-court-fee.note']);
    expect(labels.roadmapInstitutionName('pl-legal-pesel')).toBe(polish.texts.pl['pl-legal-pesel.name']);

    overwriteGetLocale(() => 'en');
    expect(labels.roadmapPackLanguage('pl')).toBe('en');
    expect(labels.roadmapGoalTitle('pl-legal-court-fee')).toBe(polish.texts.en['pl-legal-court-fee.title']);
    expect(labels.roadmapGoalNote('pl-legal-birth-certificate')).toBeNull();

    /* The screen draws the line from roadmapPackLanguage, and marks the pack's text with
       the language it is in. */
    const screen = readFileSync(new URL('../../routes/transition/roadmap/+page.svelte', import.meta.url), 'utf8');
    expect(screen).toContain('const untranslated = packLang !== getLocale();');
    expect(screen).toMatch(/\{#if untranslated\}\s*<p[^>]*data-roadmap-untranslated>\{m\.roadmap_pack_not_translated\(\)\}<\/p>/);
    expect(screen).toContain('data-roadmap-pack-goals lang={untranslated ? packLang : undefined}');
  });
});

/* A released pack's keys are what journals store. A later pack has to keep knowing each
   one, as a step or an institution, as an old key in `renamed`, or in `retired`. */
describe('the keys a later pack no longer knows', () => {
  const before: Pack = { ...polish.pack, renamed: { 'pl-legal-court-file': 'pl-legal-file-it' }, retired: ['pl-legal-institutions'] };
  const without = (key: string): Pack => ({ ...before, steps: before.steps.filter((step) => step.key !== key) });

  test('none while every key is still there', () => {
    expect(lostKeys(before, before)).toEqual([]);
  });

  test('a step taken out with nothing said about it is lost', () => {
    expect(lostKeys(before, without('pl-legal-appeal'))).toEqual(['pl-legal-appeal']);
  });

  test('a step retired, or renamed, is not', () => {
    expect(lostKeys(before, { ...without('pl-legal-appeal'), retired: [...before.retired, 'pl-legal-appeal'] })).toEqual([]);
    const renamedSteps = before.steps.map((step) => (step.key === 'pl-legal-appeal' ? { ...step, key: 'pl-legal-appeal-2' } : step));
    expect(lostKeys(before, { ...before, steps: renamedSteps, renamed: { ...before.renamed, 'pl-legal-appeal': 'pl-legal-appeal-2' } })).toEqual([]);
  });

  test('an institution, an old renamed key or a retired key dropped later is lost', () => {
    expect(lostKeys(before, { ...before, institutions: before.institutions.filter((key) => key !== 'pl-legal-bank') })).toEqual(['pl-legal-bank']);
    expect(lostKeys(before, { ...before, renamed: {} })).toEqual(['pl-legal-court-file']);
    expect(lostKeys(before, { ...before, retired: [] })).toEqual(['pl-legal-institutions']);
  });

  test('a pack from before the retired list existed reads as retiring nothing', () => {
    const { retired: _, ...old } = before;
    expect(lostKeys(old as Pack, before)).toEqual([]);
  });
});
