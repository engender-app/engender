/* What Search was showing when an entry was opened from it, held for the
   way back (editor Save, Delete or the back control) so the list returns
   with the same query and filters instead of an empty box.

   Kept in memory: Web Storage can leave search text on disk after a lock.
   Reading spends it; a lock or reload drops it along with the query More
   hands over below. */

import { forgetOnLock } from '../lock/forget-content.ts';
import { dateInputValueFromEpochDay } from '../data/epochDay.ts';

export interface SearchSnapshot {
  query: string;
  selectedTagIds: string[];
  selectedMoods: number[];
  startDate: string;
  endDate: string;
  hasNote: boolean;
  hasPhoto: boolean;
  hasRecording: boolean;
  hasVideo: boolean;
  /** The order of the answer: oldest first rather than newest. */
  oldestFirst: boolean;
  starredOnly: boolean;
  /** Mode, body-region and scale-range filters. */
  selectedPresentationIds: string[];
  selectedRegions: string[];
  scale: { key: string; min: number; max: number } | null;
}

export const EMPTY_SEARCH: SearchSnapshot = {
  query: '', selectedTagIds: [], selectedMoods: [], startDate: '', endDate: '',
  hasNote: false, hasPhoto: false, hasRecording: false, hasVideo: false, oldestFirst: false, starredOnly: false,
  selectedPresentationIds: [], selectedRegions: [], scale: null
};

let heldSearch: SearchSnapshot | null = null;

export function holdSearch(snapshot: SearchSnapshot): void {
  heldSearch = {
    ...snapshot,
    selectedTagIds: [...snapshot.selectedTagIds],
    selectedMoods: [...snapshot.selectedMoods],
    selectedPresentationIds: [...snapshot.selectedPresentationIds],
    selectedRegions: [...snapshot.selectedRegions],
    scale: snapshot.scale && { ...snapshot.scale }
  };
}

/** The held snapshot, once: reading it spends it. */
export function takeHeldSearch(): SearchSnapshot | null {
  const snapshot = heldSearch;
  heldSearch = null;
  return snapshot;
}

/* A query typed into More's search, on its way to the Search screen. It used to travel in
   the address as `/search?q=`, which put whatever was typed into the browser's history for
   good. Held in memory instead, for the one navigation it is for, and taken by a lock like
   the snapshot above. */
let handedQuery: string | null = null;

export function handOverQuery(query: string): void {
  handedQuery = query;
}

/** The handed-over query, once. */
export function takeHandedQuery(): string | null {
  const query = handedQuery;
  handedQuery = null;
  return query;
}

/* A tag and a stretch of days, from a reading that has more entries than it
   shows (the tag sheets). Handed over in memory for the one navigation, the
   same way the query is, and taken by a lock too. */
export type HandedFilters = Pick<SearchSnapshot, 'selectedTagIds' | 'startDate' | 'endDate'>;
let handedFilters: HandedFilters | null = null;

export function handOverFilters(filters: { tagId: string; startEpochDay: number; endEpochDay: number }): void {
  handedFilters = {
    selectedTagIds: [filters.tagId],
    startDate: dateInputValueFromEpochDay(filters.startEpochDay),
    endDate: dateInputValueFromEpochDay(filters.endEpochDay)
  };
}

/** The handed-over tag and stretch, once. */
export function takeHandedFilters(): HandedFilters | null {
  const filters = handedFilters;
  handedFilters = null;
  return filters;
}

/* Both searches belong to this unlocked page only. */
forgetOnLock(() => {
  heldSearch = null;
  handedQuery = null;
  handedFilters = null;
});
