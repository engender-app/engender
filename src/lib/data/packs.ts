/* Country packs: the legal steps for one country, kept as data in packs/<country>/ so a
   contributor can write one without touching code. pack.json holds the structure (step
   order, which steps have notes, the institutions, review dates, renamed keys); one file
   per language holds the text, flat, keyed `name`, `caveat`, `markerNote`, `sources`,
   `<step>.title`, `<step>.note`, `<step>.secondNote`, `<institution>.name` and
   `<institution>.note`. The source file is in the country's own language; the others are
   translations of it.

   Step and institution keys are what the journal stores, so they never change. A step whose
   meaning changes gets a new key instead, which drops every translation of the old wording,
   and `renamed` carries a stored tick from the old key to the new one. */

import plPack from './packs/pl/pack.json';
import plSource from './packs/pl/pl.json';
import plEn from './packs/pl/en.json';

export interface PackStep {
  readonly key: string;
  readonly note?: boolean;
  readonly secondNote?: boolean;
}

export interface Pack {
  /** The country code. Every step and institution key starts with it and a dash. */
  readonly key: string;
  /** The language the source text is written in. */
  readonly source: string;
  /** Who wrote it: the app's maintainer, or contributors through the pack pipeline. */
  readonly origin: 'maintainer' | 'contributors';
  /** The day the steps were last checked against their sources, an ISO day. */
  readonly reviewedOn: string;
  /** How many native speakers checked it on `reviewedOn`. */
  readonly reviewers: number;
  readonly steps: readonly PackStep[];
  /** The offices to update after the ruling, each with a name and a note. */
  readonly institutions: readonly string[];
  readonly institutionsReviewedOn: string;
  /** Old step key to the step key that replaced it. */
  readonly renamed: Readonly<Record<string, string>>;
}

export type PackTexts = Readonly<Record<string, string>>;

export interface BundledPack {
  readonly pack: Pack;
  /** By language; the source language is always present. */
  readonly texts: Readonly<Record<string, PackTexts>>;
}

/* JSON imports type `origin` as a plain string; the pack test checks the value. */
export const BUNDLED_PACKS: readonly BundledPack[] = [{ pack: plPack as Pack, texts: { pl: plSource, en: plEn } }];

/** The bundled pack with this country code. */
export const bundledPack = (packKey: string): BundledPack | undefined => BUNDLED_PACKS.find(({ pack }) => pack.key === packKey);

/** The pack a step or institution key belongs to, by its country prefix. */
export const bundledPackOf = (key: string): BundledPack | undefined =>
  BUNDLED_PACKS.find(({ pack }) => key.startsWith(`${pack.key}-`));

/** One string of a pack in a language: that language's own, or the source's when the
    language has no file or has not translated this string yet. */
export function packString({ pack, texts }: BundledPack, id: string, locale: string): string {
  return texts[locale]?.[id] ?? texts[pack.source][id] ?? '';
}

/** The language a pack shows in for `locale`: the locale itself when the pack has a file for
    it, otherwise the pack's source language. */
export const packLanguage = ({ pack, texts }: BundledPack, locale: string): string => (texts[locale] ? locale : pack.source);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The figures in a string. Only digits count: a translation that spells "7" out as
    "seven" reads as having none. */
const figuresIn = (text: string): Set<string> => new Set(text.match(/\d+/g) ?? []);

/** Every text key the pack's structure asks for, required or not, mapped to whether the
    source must hold it. */
function textKeys(pack: Pack): Map<string, boolean> {
  const keys = new Map<string, boolean>([
    ['name', true],
    ['caveat', true],
    ['markerNote', true],
    ['sources', true]
  ]);
  for (const step of pack.steps) {
    keys.set(`${step.key}.title`, true);
    keys.set(`${step.key}.note`, step.note === true);
    keys.set(`${step.key}.secondNote`, step.secondNote === true);
  }
  for (const key of pack.institutions) {
    keys.set(`${key}.name`, true);
    keys.set(`${key}.note`, true);
  }
  return keys;
}

/** What is wrong with a pack, one line each; empty when nothing is. This replaces the
    typecheck the packs had as code: a step with no title, a note flag with no note, a
    translation of text the source no longer has, or one missing a figure the source
    has. */
export function packProblems({ pack, texts }: BundledPack): string[] {
  const problems: string[] = [];
  const source = texts[pack.source];
  if (!source) return [`${pack.key}: no text file for its source language "${pack.source}"`];

  if (!/^[a-z]{2}$/.test(pack.key)) problems.push(`${pack.key}: the key is not a two-letter country code`);
  if (pack.origin !== 'maintainer' && pack.origin !== 'contributors') problems.push(`${pack.key}: origin "${pack.origin}" is neither maintainer nor contributors`);
  for (const day of [pack.reviewedOn, pack.institutionsReviewedOn]) {
    if (!ISO_DAY.test(day) || Number.isNaN(Date.parse(day))) problems.push(`${pack.key}: "${day}" is not an ISO day`);
  }
  if (!Number.isInteger(pack.reviewers) || pack.reviewers < 0) problems.push(`${pack.key}: reviewers is not a count`);

  const items = [...pack.steps.map((step) => step.key), ...pack.institutions];
  for (const [index, key] of items.entries()) {
    if (!key.startsWith(`${pack.key}-`)) problems.push(`${key}: does not start with "${pack.key}-"`);
    if (items.indexOf(key) !== index) problems.push(`${key}: listed twice`);
  }
  const steps = new Set(pack.steps.map((step) => step.key));
  for (const [from, to] of Object.entries(pack.renamed)) {
    if (steps.has(from)) problems.push(`renamed ${from}: still a step`);
    if (!steps.has(to)) problems.push(`renamed ${from}: "${to}" is not a step`);
  }

  const wanted = textKeys(pack);
  for (const [id, required] of wanted) {
    if (required && !source[id]?.trim()) problems.push(`${pack.source}.json: no text for ${id}`);
  }
  for (const [language, text] of Object.entries(texts)) {
    for (const [id, value] of Object.entries(text)) {
      if (typeof value !== 'string') problems.push(`${language}.json: ${id} is not text`);
      if (language === pack.source ? !wanted.get(id) : !(id in source)) {
        problems.push(language === pack.source ? `${language}.json: pack.json asks for no ${id}` : `${language}.json: ${id} is not in the source`);
      } else if (language !== pack.source && typeof value === 'string' && typeof source[id] === 'string') {
        /* Fees, deadlines and dates are written as figures in every language, so a
           translation missing one of the source's figures is a translation of older
           wording. A translation may add figures of its own. */
        const own = figuresIn(value);
        const missing = [...figuresIn(source[id])].filter((figure) => !own.has(figure));
        if (missing.length > 0) problems.push(`${language}.json: ${id} lacks the source's ${missing.join(', ')}`);
      }
    }
  }
  return problems;
}
