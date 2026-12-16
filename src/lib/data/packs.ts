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
import type { BundledPack, Pack } from './packSchema.ts';

export * from './packSchema.ts';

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
