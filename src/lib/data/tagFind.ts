/* What the entry editor's tag picker finds, offers again and adds to. Names match the way
   Search matches tag labels (searchQuery.ts, folded on both sides); a new name is checked
   the way Settings checks it (journal/names.ts). */

import type { Tag, TagGroup } from './types';
import { tagIdsMatching } from './searchQuery';
import { sameName } from './journal/names';
import { familyOf } from './vocabulary/emotionFamilies';

/** Up to this many chips the picker is the plain list it always was. */
const PLAIN_UP_TO = 12;

/** How many recent tags are read: more than one line of chips can hold at any width. */
export const RECENT_READ = 12;

/** The groups narrowed to the tags whose names hold the query, groups left with none dropped. */
export function findInGroups(groups: TagGroup[], query: string): TagGroup[] {
  return groups
    .map((g) => {
      const ids = new Set(tagIdsMatching(query, g.tags));
      return { ...g, tags: g.tags.filter((t) => ids.has(t.id)) };
    })
    .filter((g) => g.tags.length > 0);
}

/** Whether a tag the picker shows already has this name, so there is nothing to add. */
export function nameShown(groups: TagGroup[], query: string): boolean {
  return query.trim() !== '' && groups.some((g) => g.tags.some((t) => sameName(t.label, query)));
}

/** The chips the picker draws: with emotion families, a finer word sits inside its family's
    tray and is not a chip of its own unless that family is missing from the group. */
export function chipCount(groups: TagGroup[], emotionFamilies: boolean): number {
  return groups.reduce((count, g) => {
    const ids = new Set(g.tags.map((t) => t.id));
    const filed = (t: Tag) => emotionFamilies && g.key === 'emotions' && ids.has(familyOf(t.id) ?? '');
    return count + g.tags.filter((t) => !filed(t)).length;
  }, 0);
}

/** Whether the list is long enough for the find action and the recent row. */
export function showsFind(groups: TagGroup[], emotionFamilies: boolean): boolean {
  return chipCount(groups, emotionFamilies) > PLAIN_UP_TO;
}

/** The recent tags the picker shows, in the journal's order. */
export function recentTags(ids: string[], groups: TagGroup[]): Tag[] {
  const shown = new Map(groups.flatMap((g) => g.tags.map((t) => [t.id, t] as const)));
  return ids.flatMap((id) => shown.get(id) ?? []);
}

/** Where a new tag can go: an enabled group that shows a tag, or one of the person's own
    groups that holds nothing yet. An empty built-in group (Imported) is not offered. */
export function addTargets(groups: TagGroup[]): TagGroup[] {
  return groups.filter((g) => g.enabled && (g.tags.some((t) => !t.hidden) || (!g.builtIn && g.tags.length === 0)));
}
