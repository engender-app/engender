/* messages/{locale}.json are i18next JSON v4, the shape Weblate's "i18next
   JSON file v4" format reads and writes: flat string values, `{{var}}`
   placeholders, and plurals as `key_<category>` groups holding exactly the
   CLDR categories of the file's own locale. A key that merely ends in a
   category name would be read as a stray plural form, so none may. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const settings = JSON.parse(readFileSync('project.inlang/settings.json', 'utf8')) as { locales: string[] };
const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const SUFFIX = new RegExp(`_(${CATEGORIES.join('|')})$`);

describe.each(settings.locales)('messages/%s.json', (locale) => {
  const catalogue = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as Record<string, unknown>;
  const keys = Object.keys(catalogue);
  const expected = new Intl.PluralRules(locale).resolvedOptions().pluralCategories.toSorted(
    (a, b) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b));

  it('holds only string values and no $schema', () => {
    expect(keys).not.toContain('$schema');
    expect(keys.filter((key) => typeof catalogue[key] !== 'string')).toEqual([]);
  });

  it(`gives every plural group exactly ${expected.join(', ')}, and no plain key a plural suffix`, () => {
    const groups = Map.groupBy(keys.filter((key) => SUFFIX.test(key)), (key) => key.replace(SUFFIX, ''));
    const wrong = [...groups].flatMap(([base, members]) => {
      const found = members.map((key) => SUFFIX.exec(key)?.[1]).toSorted(
        (a, b) => CATEGORIES.indexOf(a ?? '') - CATEGORIES.indexOf(b ?? ''));
      return found.join() === expected.join() ? [] : [`${base}: ${found.join(', ')}`];
    });
    expect(wrong).toEqual([]);
    expect(keys.filter((key) => groups.has(key))).toEqual([]);
    expect(groups.size).toBeGreaterThan(30);
  });

  // Weblate's monolingual base is English: a Polish plural group needs an
  // English group to hang its forms on, and the other way round.
  it('makes a message plural in every locale or in none', () => {
    const plural = (file: string) => new Set(Object.keys(JSON.parse(readFileSync(file, 'utf8')))
      .filter((key) => SUFFIX.test(key)).map((key) => key.replace(SUFFIX, '')));
    const mine = plural(`messages/${locale}.json`);
    const mismatched = settings.locales.filter((other) => other !== locale).flatMap((other) => {
      const theirs = plural(`messages/${other}.json`);
      return [...mine].filter((base) => !theirs.has(base) && base in JSON.parse(readFileSync(`messages/${other}.json`, 'utf8')))
        .map((base) => `${base}: plural here, plain in ${other}`);
    });
    expect(mismatched).toEqual([]);
  });

  it('writes placeholders as {{var}}', () => {
    const single = keys.filter((key) => /(?<!\{)\{[A-Za-z_]\w*\}(?!\})/.test(String(catalogue[key])));
    expect(single).toEqual([]);
  });
});
