/* The sets of steps a person adds to Transition steps (`prefs.roadmapSets`): the Social and
   presentation set and one per country pack. Here rather than in roadmap.ts because the
   preferences read it before the first paint, and roadmap.ts carries the packs' data.

   The list replaced two switches. A journal with no list stored reads it off them, and the
   old rows are never rewritten (preferences.ts); an older archive restores the same way
   (portableShape.ts). */

export const SOCIAL_SET = 'social';
/** The Polish pack's key (packs/pl/pack.json). */
export const POLISH_SET = 'pl';

/** The sets the two old switches stood for: Social shown, which was the default, adds the
    Social set; a Polish answer of true adds the Polish set. A null or false Polish answer
    adds nothing. */
export function setsFromSwitches(socialShown: unknown, polishChoice: unknown): string[] {
  return [...(socialShown === false ? [] : [SOCIAL_SET]), ...(polishChoice === true ? [POLISH_SET] : [])];
}
