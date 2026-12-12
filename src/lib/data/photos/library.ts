/* Group photos from six tables and filter by chips. Body includes
   entry and milestone photos. Hair means removal, and hair-pose photos
   belong to Progress. Show the source in the visible label and
   accessible name (ADR-0012). journal/photoLibrary.ts does the reads. */

import { dateInputValueFromEpochDay, localDateFromEpochDay } from '../epochDay';
import type { Journal } from '../journal/journal';

/** Which table a photograph came from. `entry` and `milestone` are the two
    owners of the `photo` table; the rest each have one of their own
    (journal/photoLibrary.ts names them). */
const PHOTO_SOURCES = [
  'entry',
  'milestone',
  'hairRemoval',
  'tryout',
  'procedure',
  'video',
  'progress'
] as const;

export type PhotoSource = (typeof PHOTO_SOURCES)[number];

/** One photograph in the library, whichever table holds it. `fileName` is
    a JPEG and its thumbnail for every source but `video`, whose file is
    the `.webm` a note was recorded into and has no thumbnail beside it. */
export interface LibraryPhoto {
  id: string;
  fileName: string;
  epochDay: number;
  source: PhotoSource;
  /** The owning record's own name, where it has one: a milestone's name, a
      tryout's label, a procedure's name. Null where the row hangs off
      nothing that is named - a progress photograph, a hair-removal session,
      an entry, a video note. */
  ownerName: string | null;
  /** The ID accepted by the owner's existing route. Progress photos own themselves. */
  ownerId: string;
  starred: boolean;
}

/** The chips over the grid, in the order they are drawn. `everything` is
    first because it is where the library opens; `starred` narrows by flag
    across source chips. */
/* `progress` sits next to `body`: both are the person photographing
   themselves, and a progress shot is the one taken on purpose for it.
   Its own chip rather than folded into
   Body, because finding the posed shots among every other photograph is
   what the chip is for. */
const PHOTO_CHIPS = ['everything', 'body', 'progress', 'hair', 'tryouts', 'surgery', 'video', 'starred'] as const;

export type PhotoChip = (typeof PHOTO_CHIPS)[number];

/** Which chip a source answers to. Exhaustive by construction: a new source
    added to PHOTO_SOURCES without a line here fails to compile. */
const CHIP_OF: Record<PhotoSource, Exclude<PhotoChip, 'everything' | 'starred'>> = {
  entry: 'body',
  milestone: 'body',
  hairRemoval: 'hair',
  tryout: 'tryouts',
  procedure: 'surgery',
  video: 'video',
  progress: 'progress'
};

export function chipOf(source: PhotoSource): PhotoChip {
  return CHIP_OF[source];
}

/** The chip row for a library, or none at all. A single source without
    starred photos has nothing to narrow. Starred is available whenever
    a photo carries the flag, including a library with one source. */
export function chipsFor(photos: LibraryPhoto[]): PhotoChip[] {
  const present = new Set(photos.map((photo) => CHIP_OF[photo.source]));
  const hasStarred = photos.some((photo) => photo.starred);
  if (present.size < 2 && !hasStarred) return [];
  return PHOTO_CHIPS.filter((chip) => {
    if (chip === 'everything') return true;
    if (chip === 'starred') return hasStarred;
    return present.has(chip);
  });
}

/** The photographs one chip shows, in the order they came in. Literal: a
    chip the library holds nothing for narrows to nothing rather than
    falling back, because the fallback belongs to whatever read the chip
    out of the query (photoChipFromQuery below), where a stale link can
    still be answered with the whole library. */
export function narrowTo(photos: LibraryPhoto[], chip: PhotoChip): LibraryPhoto[] {
  if (chip === 'everything') return photos;
  if (chip === 'starred') return photos.filter((photo) => photo.starred);
  return photos.filter((photo) => CHIP_OF[photo.source] === chip);
}

/** The chip a `?source=` names, or `everything` for anything else - an old
    link, a hand-typed value, a source key mistaken for a chip key. A
    library that opens on the whole of itself is never the wrong answer,
    which is why this narrows nothing rather than refusing. */
export function photoChipFromQuery(value: string | null | undefined): PhotoChip {
  return PHOTO_CHIPS.includes(value as PhotoChip) ? (value as PhotoChip) : 'everything';
}

export interface YearMark {
  year: number;
  /** The first photograph of that year, which is what the scrubber jumps
      to. An id rather than an index: the grid is keyed by id and a live
      query can change what stands at any index. */
  id: string;
}

/** The first photograph of each year the library spans, oldest first, or
    none when it spans a single year - a scrubber with one stop scrubs
    nothing. Reads the local calendar year (ADR-0001), the same day the
    tile prints. */
export function yearMarks(photos: LibraryPhoto[]): YearMark[] {
  const marks: YearMark[] = [];
  for (const photo of photos) {
    const year = localDateFromEpochDay(photo.epochDay).getFullYear();
    if (marks[marks.length - 1]?.year === year) continue;
    marks.push({ year, id: photo.id });
  }
  return marks.length < 2 ? [] : marks;
}

/** Opening an owner never hands a library projection to a write. */
export function photoOwnerHref(photo: LibraryPhoto): string {
  const id = encodeURIComponent(photo.ownerId);
  switch (photo.source) {
    case 'entry':
    case 'video': return `/entry/${id}`;
    case 'milestone': return `/transition/milestones?edit=${id}`;
    case 'hairRemoval': return `/body/hair-removal?session=${id}`;
    case 'tryout': return `/transition/tryouts/${id}`;
    case 'procedure': return `/health/surgery/${id}`;
    case 'progress': return `/transition/progress-photos?photo=${id}`;
  }
}

/** Whether the library can delete this photograph itself, with a hold.
    A video note cannot: no area deletes one on its
    own, only the entry editor does, as part of saving its entry. */
export function libraryDeletable(photo: LibraryPhoto): boolean {
  return photo.source !== 'video';
}

/** Deletes one photograph through the area that owns it - the same call
    that area's own screen makes - and nothing else: the entry, milestone,
    session, tryout or procedure it hung off stays, without it. Run inside
    `undoable`, so a batch is one deletion with one undo. */
export function deleteFromOwner(journal: Journal, photo: LibraryPhoto): Promise<void> {
  switch (photo.source) {
    case 'entry':
    case 'milestone':
      return journal.photos.remove(photo.id);
    case 'hairRemoval':
      return journal.hairRemoval.deletePhoto(photo.id);
    case 'tryout':
      return journal.tryouts.deletePhoto(photo.id);
    case 'procedure':
      return journal.procedures.deletePhoto(photo.id);
    case 'progress':
      return journal.progressPhotos.deletePhoto(photo.id);
    case 'video':
      return Promise.reject(new Error('a video note is deleted in its entry, not from the library'));
  }
}

/** Whether the photograph carries the star flag. Only the `photo` table has the column, so
    entry and milestone photographs are the starrable ones. */
export function libraryStarrable(photo: LibraryPhoto): boolean {
  return photo.source === 'entry' || photo.source === 'milestone';
}

/** What one press of the bar's star does to a selection: the starrable photographs among
    them, and the state to put them in. Stars them all unless every one is already starred,
    in which case it takes the star off. Null when none of them can be starred. */
export function starPlan(selected: LibraryPhoto[]): { ids: string[]; starred: boolean } | null {
  const starrable = selected.filter(libraryStarrable);
  if (!starrable.length) return null;
  return { ids: starrable.map((photo) => photo.id), starred: !starrable.every((photo) => photo.starred) };
}

/** `photo-2026-08-11.jpg`, and `photo-2026-08-11-2.jpg` for the next one of the same day,
    so a share of several keeps every file apart. Named for the day alone: the stored name is
    a random id and says nothing a person would want to find a file by. */
export function shareFileNames(photos: LibraryPhoto[]): string[] {
  const seen = new Map<string, number>();
  return photos.map((photo) => {
    const day = dateInputValueFromEpochDay(photo.epochDay);
    const n = (seen.get(day) ?? 0) + 1;
    seen.set(day, n);
    return n === 1 ? `photo-${day}.jpg` : `photo-${day}-${n}.jpg`;
  });
}
