/* The one writer for messages/en.json and messages/pl.json. Keys go in sorted order so a new key lands beside
   its own prefix instead of at the end of the file, where every parallel
   branch appends and collides. A plural group (`n_days_one`, `n_days_few`,
   ...) sorts as its base key and keeps its forms together in CLDR order.
   Anything that writes a catalogue imports this rather than calling
   JSON.stringify itself. */

/** CLDR plural categories in their usual order; i18next writes them as key suffixes. */
export const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const SUFFIX = new RegExp(`_(${PLURAL_CATEGORIES.join('|')})$`);

/**
 * Splits a key into its message and plural category; a plain key has no category.
 *
 * @param {string} key
 * @returns {{ base: string, category: string | null }}
 */
export function pluralPart(key) {
  const match = SUFFIX.exec(key);
  return match ? { base: key.slice(0, match.index), category: match[1] } : { base: key, category: null };
}

/**
 * Code-unit order of base keys, not locale order: it is the same on every
 * machine, so two branches that sort the same keys produce the same bytes.
 *
 * @param {Record<string, unknown>} catalogue
 * @returns {string} the file's text, trailing newline included
 */
export function serializeCatalogue(catalogue) {
  const rank = (/** @type {string} */ key) => {
    const { base, category } = pluralPart(key);
    return { base, at: category === null ? -1 : PLURAL_CATEGORIES.indexOf(category) };
  };
  const keys = Object.keys(catalogue).sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x.base < y.base ? -1 : x.base > y.base ? 1 : x.at - y.at;
  });
  /** @type {Record<string, unknown>} */
  const ordered = {};
  for (const key of keys) ordered[key] = catalogue[key];
  return JSON.stringify(ordered, null, 2) + '\n';
}

/**
 * @param {string} text a catalogue file's contents
 * @returns {boolean} whether it is exactly what serializeCatalogue would write
 */
export function isSerialized(text) {
  return serializeCatalogue(JSON.parse(text)) === text;
}
