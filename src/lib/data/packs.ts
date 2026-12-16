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

import type { BundledPack, Pack, PackTexts } from './packSchema.ts';

export * from './packSchema.ts';

/* Every packs/<country>/ folder is bundled as it stands: pack.json is the structure and each
   other file is one language's text, named by the language. A pull request that adds a folder
   adds a pack; no list here needs an edit. JSON imports type `origin` as a plain string; the
   pack test checks the value. */
const files = import.meta.glob<PackTexts | Pack>('./packs/*/*.json', { eager: true, import: 'default' });

export const BUNDLED_PACKS: readonly BundledPack[] = Object.keys(files)
  .filter((path) => path.endsWith('/pack.json'))
  .sort()
  .map((path) => {
    const folder = path.slice(0, -'pack.json'.length);
    const texts: Record<string, PackTexts> = {};
    for (const [file, content] of Object.entries(files)) {
      if (file.startsWith(folder) && file !== path) texts[file.slice(folder.length, -'.json'.length)] = content as PackTexts;
    }
    return { pack: files[path] as Pack, texts };
  });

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
