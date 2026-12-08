/* One rule for "is this the same name": the tags and custom scales areas enforce it, and
   the screens read it first to say so before a write is tried.

   Names compare by collation with sensitivity `accent`: case never tells two names apart
   ("Żółć" and "żółć" are one), and accents still do ("zolc" is another word), as Polish
   needs. Collation also treats canonically equal Unicode (a precomposed ą and a + ogonek)
   as one. Surrounding whitespace is dropped first. Locale `pl` only fixes the folding of
   Polish letters; it does not follow the interface language, so the same two names compare
   the same way whichever language the app speaks.

   Built-in tags and scales keep no name in the database: the catalogue supplies it in the
   interface language. So the areas can only compare the person's own names, and a screen
   compares against what it shows, built-ins included, before it writes. */

const collator = new Intl.Collator('pl', { sensitivity: 'accent' });

export const sameName = (a: string, b: string): boolean => collator.compare(a.trim(), b.trim()) === 0;

/** The first item whose name is `name`'s, skipping any item `isSelf` picks out. */
export function findSameName<T>(items: readonly T[], name: string, nameOf: (item: T) => string, isSelf?: (item: T) => boolean): T | undefined {
  return items.find((item) => !isSelf?.(item) && sameName(nameOf(item), name));
}
