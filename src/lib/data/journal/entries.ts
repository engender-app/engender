/* Apply the entry content check here so every write path agrees.
   Patch dimension values individually, preserving values outside the
   selected preset. Replace tags and body regions from the full set
   the picker supplied.

   Keep photo rows when moving an entry to or from trash.
   purgeExpiredTrash removes both rows and files through the injected store. */

import { BODY_REGION_MIDPOINT } from '../bodyMap';
import {
  BAD_MOMENT_MOOD_CEILING,
  BAD_MOMENT_REGION_DYSPHORIA_FLOOR,
  DYSPHORIA_TAG_KEYS,
  GOOD_DAY_REGION_EUPHORIA_FLOOR
} from '../safeSpaceNudge';
import { EMPTY_ENTRY_ERROR, entryIsEmpty, type EntryContent } from '../entryContent';
import { foldText } from '../fold';
import { ftsMatchExpression } from '../searchQuery';
import { assertOneOf, CYCLE_EVENT_KINDS } from '../rowValues';
import type { SqliteDriver } from '../sqlite/driver';
import type { Entry, Photo, VideoNote, VoiceRecording } from '../types';
import type { PhotoFileStore } from '../photos/photo-file-store';
import type { ChecklistsArea } from './checklists';
import type { DosesArea } from './doses';
import {
  insertStagedPhoto,
  photosByEntry,
  removeFilesAfterCommit,
  removeFilesOf,
  stagePhoto,
  type NormalizedPhoto,
  type StagedPhoto
} from './photos';
import {
  insertStagedRecording,
  recordingsByEntry,
  removeRecordingFilesAfterCommit,
  removeRecordingFilesOf,
  stageRecording,
  type StagedRecording
} from './voiceRecordings';
import {
  insertStagedVideo,
  removeVideoFilesAfterCommit,
  removeVideoFilesOf,
  stageVideo,
  videosByEntry,
  type StagedVideo
} from './videoNotes';
import {
  assertChanged,
  bool,
  domainIdOf,
  mintUuid,
  now,
  resolveDimensionIds,
  resolveTagIds,
  rowidByUuid
} from './support';
import { watchJournalWrites } from '../journal-busy';
import { startOfDayTimestamp, timestampAtLocalTime, todayEpochDay } from '../epochDay';
import type { CycleEventKind, DoseRoute, DoseStatus, InjectionVehicle, PersonalEffectType } from '../types';
import type { ApplicationSiteKey, InjectionSiteKey } from '../doseSchedule';

/** How long a trashed entry survives before purgeExpiredTrash reclaims it.
    Fixed - no per-user setting. */
export const TRASH_WINDOW_DAYS = 30;
const TRASH_WINDOW_MS = TRASH_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export interface EntryTryoutFeltSenseInput {
  tryoutId: string;
  mood: number;
  note?: string | null;
  epochDay?: number;
}

export interface EntryDoseLogInput {
  timestamp?: number;
  dose: number;
  doseUnit: string;
  route?: DoseRoute;
  drug?: string | null;
  status?: DoseStatus;
  injectionSite?: InjectionSiteKey;
  vehicle?: InjectionVehicle;
  applicationSite?: ApplicationSiteKey;
}

export interface EntryProcedureRecoveryInput {
  procedureId: string;
  notes?: string;
  photo?: NormalizedPhoto;
}

export interface EntryEffectMarkerInput {
  effect: PersonalEffectType;
  firstNoticedEpochDay?: number;
}

export interface EntryCycleEventInput {
  kind: CycleEventKind;
  epochDay?: number;
}

export interface EntryInput {
  id?: number;
  /** Creation only. Existing entries are starred independently. */
  starred?: boolean;
  /** Creation only. The debrief link commits with the entry. */
  debriefForAppointment?: string;
  epochDay?: number;
  timestamp?: number;
  mood?: number | null;
  note?: string;
  dims?: Record<string, number>;
  tags?: string[];
  /** By body-region domain id (bodyRegions.ts). Arrives as the whole set the picker
      showed, and replaces - same rule as `tags`, not `dims`. */
  bodyRegions?: Record<string, number>;
  /** Photos picked in this edit, normalized and ready to store (ADR-0008).
      They arrive with the save rather than in a call after it, for two
      reasons: an entry is committed as one action (PRD F1), and a photo on
      its own is enough content for an entry - attaching afterwards would mean
      a photo-only entry is rejected as empty on the way to getting its photo.

      Additive, unlike `tags`: the photos an entry already has stay, because
      the editor has their rows but not their bytes. */
  attachPhotos?: NormalizedPhoto[];
  /** Stored photos removed in this edit. They travel with the rest of the
      entry save so its fields and photos commit as one action. */
  removePhotoIds?: string[];
  /** Recordings made in this edit, ready to store as-is. Additive, the same reason
      attachPhotos is: the editor has the entry's existing recording rows but not their
      bytes. */
  attachRecordings?: Uint8Array[];
  /** Stored recordings removed in this edit, committed with the rest of the
      entry save the same way removePhotoIds is. */
  removeRecordingIds?: string[];
  /** Video notes made in this edit, already capped and re-encoded by the
      editor (videoNotes/limits.ts) - the journal stores what it is handed,
      the same contract NormalizedPhoto states. Absent leaves the entry's
      existing video rows alone; the bytes are never re-read from them. */
  attachVideos?: Uint8Array[];
  /** Stored video notes removed in this edit, committed with the rest of the
      save. */
  removeVideoIds?: string[];
  /** Contextual tryout felt-sense reflection. */
  tryoutFeltSense?: EntryTryoutFeltSenseInput;
  /** Contextual scheduled dose quick-log. */
  doseLog?: EntryDoseLogInput;
  /** Contextual post-op procedure recovery note and wound photo. */
  procedureRecovery?: EntryProcedureRecoveryInput;
  /** Contextual HRT physical effects noticed, several per entry. */
  effectMarkers?: EntryEffectMarkerInput[];
  /** Contextual cycle event. */
  cycleEvent?: EntryCycleEventInput;
  /** The presentation this entry is filed under (ADR-0048), a domain id or null to clear
      it. Undefined leaves the entry's current presentation alone, the same `undefined` vs.
      explicit `null` rule `mood` and `note` already answer to - a save that never touched
      the chip must not silently unset it. Commits with the rest of the entry in this one
      transaction. */
  presentationId?: string | null;
}

export interface EntrySearchFilters {
  tagIds?: string[];
  moods?: number[];
  startEpochDay?: number | null;
  endEpochDay?: number | null;
  hasNote?: boolean;
  hasPhoto?: boolean;
  hasRecording?: boolean;
  hasVideo?: boolean;
  /** Oldest first rather than newest first. An order, not a filter: it narrows nothing, and
      alone it still asks no question (searchMatches returns null for it). */
  oldestFirst?: boolean;
  /** Starred entries only - the starred shelf's own
      query, reached from search. */
  starred?: boolean;
  /** Entries logged under any of these modes,
      by presentation id. */
  presentationIds?: string[];
  /** Entries with a reading on any of these body regions, by domain id. */
  bodyRegions?: string[];
  /** Entries whose value on one scale, by its key, lies from `min` to
      `max`, both included. An entry that never logged the scale is outside
      every range. */
  scale?: { key: string; min: number; max: number } | null;
}

export interface EntriesArea {
  getEntry(id: number): Promise<Entry | undefined>;
  entriesForDay(epochDay: number): Promise<Entry[]>;
  /** Every entry on the most recent `dayCount` days that carry one, newest
      first. Days rather than rows, because Home groups by day and heads a
      group with how many entries it holds - a row limit would cut a group
      in half and make the count a lie (PRD F1). */
  recentDays(dayCount: number): Promise<Entry[]>;
  /** Every entry from `fromEpochDay` to `toEpochDay`, both included,
      newest first in recentDays' order: the Journal door's list for a
      month other than the current one. */
  entriesBetween(fromEpochDay: number, toEpochDay: number): Promise<Entry[]>;
  /** The entries carrying a tag in `[fromEpochDay, toEpochDay]`, newest
      first, at most `limit` of them. The id is a tag's domain id: a
      built-in's key or a custom's uuid (ADR-0002). An unknown id yields
      nothing rather than throwing - this is a read.

      Ranged because its one production caller, the stats screen's tag
      insight sheet, is standing behind a row computed over a range
      (`stats.tagInsights`) - an unranged read opened whatever the twenty
      most recent carriers of the tag were across the whole journal, which
      is not what the row's count described. */
  entriesWithTag(tagId: string, fromEpochDay: number, toEpochDay: number, limit: number): Promise<Entry[]>;
  /** Entries carrying any of `tagIds` or starred, newest first, at most `limit` of them -
      the doubt journal's counterevidence pool. Not folded into entriesWithTag itself: that
      one is also the stats screen's tag-insight query, for an arbitrary tag, and starred
      entries have no business surfacing there. */
  counterevidencePool(tagIds: readonly string[], limit: number): Promise<Entry[]>;
  /** The most recent entry qualifying as a bad moment (lowest mood, dysphoria tag,
      or body-region dysphoria intensity >= 50), newest first.
      Returns undefined when no such entry exists. */
  latestBadMomentEntry(dysphoriaTagIds?: readonly string[]): Promise<Entry | undefined>;
  /** The same entry's id alone, `undefined` when there is none. Its own read
      rather than a field off the one above, because hydrating an entry costs
      six more statements pulling dimension values, tag links, photos,
      recordings, video notes and body regions - and a surface offering to
      return to a bad moment needs the id it would link to and nothing else.
      */
  latestBadMomentEntryId(dysphoriaTagIds?: readonly string[]): Promise<number | undefined>;
  /** The day of the most recent untrashed entry at or before `todayEpochDay`, or null if
      there is none (lastWrite.ts). One bounded `MAX`, not a fetched list reduced in JS. A
      row dated after today is excluded rather than trusted - the last-write registry never
      lets a clock-skewed row stand in for the truth. */
  lastWriteEpochDay(todayEpochDay: number): Promise<number | null>;
  /** Notes matching the query, unioned with the entries carrying any of
      `matchingTagIds`, newest first (ADR-0005, PRD F19).

      Matching labels to ids is the caller's half, for the reason
      searchQuery.ts sets out: pass `tagIdsMatching(query, tags)` over the
      mirrored vocabulary, or `[]` to mean "notes alone". */
  searchEntries(
    query: string,
    matchingTagIds: string[],
    filtersOrLimit?: EntrySearchFilters | number,
    limit?: number
  ): Promise<Entry[]>;
  /** How many entries the same query matches in total. Its own call because
      the search screen shows a page of hits and a count of all of them, and
      the count must not become the page size - it said "30 results" for a
      query with fifty. An aggregate, so it transfers one row however many
      match. */
  countSearchMatches(query: string, matchingTagIds: string[], filters?: EntrySearchFilters): Promise<number>;
  /** How many untrashed entries the journal holds, over all of its history.
      Home's count line, and Safe Space's body of
      work.

      Its own narrow read rather than a field on the recap: a recap pays for
      six queries including two window functions and is scoped to a range,
      and this is one `COUNT(*)` over the one table. Entries rather than the
      days they fall on - a day carrying three of them is three. */
  countAll(): Promise<number>;
  /** How many distinct days hold an untrashed entry, over all of the
      journal's history. What `recentDays` grows against: the
      door reads that a `recentDays(limit)` returned fewer days than asked
      for, and this is the exact count that a "N more days" control needs
      instead - the difference between the two is never a guess. */
  countDistinctDays(): Promise<number>;
  /** Returns the entry's id. Inserting needs an epochDay; updating an
      unknown id throws. */
  upsertEntry(input: EntryInput): Promise<number>;
  /** Photos added on their own, with no entry being written (the Photos screen's Add).
      They go on the day's last entry; a day with none gets an entry holding only them,
      which is a stored shape (entryContent.ts) the editor's mood rule does not make.
      Returns that entry's id and the new photos' ids, in the order given. */
  addPhotosToDay(epochDay: number, photos: NormalizedPhoto[]): Promise<{ entryId: number; photoIds: string[] }>;
  /** Idempotent. Moves the entry to trash for TRASH_WINDOW_DAYS: its dimension values, tag links and body regions stay as
      they are, its photos and recordings are left untouched, and it drops
      out of every other read this area offers until it is restored or
      purgeExpiredTrash reclaims it for good. */
  deleteEntry(id: number): Promise<void>;
  /** Brings a trashed entry back, photos and recordings included. A no-op
      on an entry that is not trashed. Says 'not-found' when no such entry
      exists any more (the purge took it), so the caller does not report a
      restore that did not happen. */
  restoreEntry(id: number): Promise<'restored' | 'not-found'>;
  /** Delete forever: purges a trashed entry
      now instead of after TRASH_WINDOW_DAYS, every row and file of it, the
      way purgeExpiredTrash does. A no-op on an entry that is not in Trash,
      checked inside the purge's own transaction so a restore that lands
      first wins. */
  purgeEntry(id: number): Promise<void>;
  /** Empty Trash: Delete forever for exactly the entries named, in one
      transaction. An id that is not in Trash by then (restored, or never
      trashed) is left alone, so an entry restored or trashed after the list
      was read is never taken. Returns how many it took. */
  purgeEntries(ids: number[]): Promise<number>;
  /** Every trashed entry, most recently trashed first - the dedicated trash
      view's only read (out of scope: any other screen surfacing them). */
  trashedEntries(): Promise<TrashedEntry[]>;
  /** Starred sits outside upsertEntry's input: it is
      curation metadata, not one of the seven content fields, so it gets
      its own toggle the way setTagHidden does rather than folding into a
      content save. Throws on an unknown id. */
  setEntryStarred(id: number, starred: boolean): Promise<void>;
  /** Changes where a saved entry sits and nothing else: its day and its time, in one
      write, so its photos, recordings and video notes, and anything unsaved in an open
      editor, are not touched. Photos that carry a day of their own keep it; the rest read
      the entry's. Throws on an unknown or trashed id, and on a day after today. */
  moveEntry(id: number, to: { epochDay: number; timestamp: number }): Promise<void>;
}

interface TrashedEntry extends Entry {
  trashedAt: number;
}

/* A type alias, not an interface: the driver's row generic is constrained
   to Record<string, unknown>, which interfaces do not structurally satisfy. */
type EntryRow = {
  id: number;
  epoch_day: number;
  timestamp: number;
  mood: number | null;
  note: string | null;
  starred: number;
  presentation_uuid: string | null;
};

type RemovedPhotoRow = { uuid: string; entry_id: number | null; file_path: string };
type RemovedRecordingRow = { uuid: string; entry_id: number; file_path: string };
type RemovedVideoRow = { uuid: string; entry_id: number; file_path: string };

/* Whether `?debriefFor=` still names the appointment a debrief offer could be making on
   `epochDay`. The id arrives in an address, and an address is something anyone can send:
   the save links the entry only to the most recent appointment before that day (the offer
   on Home and the appointment screens, appointments.ts's `mostRecentPastAppointment`) or to
   one on that day itself (In the room's way out), and only while it has no debrief on file.
   A missing, stale or already-answered id saves the entry and links nothing. */
async function debriefStillOffered(driver: SqliteDriver, appointmentId: string, epochDay: number): Promise<boolean> {
  const rows = await driver.query<{ offered: number }>(
    `SELECT 1 AS offered FROM appointment a
      WHERE a.uuid = ?
        AND (a.epoch_day = ? OR a.uuid = (SELECT uuid FROM appointment WHERE epoch_day < ?
                                          ORDER BY epoch_day DESC, id DESC LIMIT 1))
        AND NOT EXISTS (SELECT 1 FROM appointment_debrief d
                         WHERE d.appointment_uuid = a.uuid AND d.entry_id IS NOT NULL)`,
    [appointmentId, epochDay, epochDay]
  );
  return rows.length > 0;
}

export function makeEntriesArea(
  driver: SqliteDriver,
  files: PhotoFileStore,
  dosesFor: (driver: SqliteDriver) => Pick<DosesArea, 'upsertDose'>,
  checklistsFor?: (driver: SqliteDriver) => Pick<ChecklistsArea, 'recordDebriefEntry'>
): EntriesArea {

  const upsertDimensionValues = async (
    driver: SqliteDriver,
    entryId: number,
    dimensionValues: readonly (readonly [number, number])[]
  ): Promise<void> => {
    if (dimensionValues.length === 0) return;
    const values = dimensionValues.map(() => '(?, ?, ?)').join(', ');
    const params = dimensionValues.flatMap(([dimensionId, value]) => [entryId, dimensionId, value]);

    await driver.run(
      `INSERT INTO entry_dimension_value (entry_id, dimension_id, value) VALUES ${values}
       ON CONFLICT (entry_id, dimension_id) DO UPDATE SET value = excluded.value`,
      params
    );
  };

  const insertEntryTags = async (driver: SqliteDriver, entryId: number, tagIds: readonly number[]): Promise<void> => {
    if (tagIds.length === 0) return;
    const values = tagIds.map(() => '(?, ?)').join(', ');
    const params = tagIds.flatMap((tagId) => [entryId, tagId]);
    await driver.run(`INSERT INTO entry_tag (entry_id, tag_id) VALUES ${values}`, params);
  };

  // A region is a reference-data row, addressed by its
  // domain id (key for a built-in, uuid for a custom) - checked against the
  // body_region table the same way resolveTagIds checks tag ids, rather
  // than the closed BODY_REGION_KEYS list this used to hold in code.
  const assertKnownBodyRegions = async (bodyRegions: Record<string, number>): Promise<void> => {
    const keys = Object.keys(bodyRegions);
    if (keys.length === 0) return;

    const unique = [...new Set(keys)];
    const placeholders = unique.map(() => '?').join(', ');
    const rows = await driver.query<{ key: string | null; uuid: string | null }>(
      `SELECT key, uuid FROM body_region WHERE key IN (${placeholders}) OR uuid IN (${placeholders})`,
      [...unique, ...unique]
    );

    const known = new Set<string>();
    for (const row of rows) {
      if (row.key !== null) known.add(row.key);
      if (row.uuid !== null) known.add(row.uuid);
    }
    for (const key of unique) {
      if (!known.has(key)) throw new Error(`unknown body region: ${key}`);
    }
  };

  // A presentation is addressed by its uuid alone - it ships no built-ins
  // (ADR-0048), so unlike a tag or a body region there is no key to also
  // check.
  const assertKnownPresentation = async (id: string): Promise<void> => {
    const rows = await driver.query<{ id: number }>('SELECT id FROM presentation WHERE uuid = ?', [id]);
    if (rows.length === 0) throw new Error(`unknown presentation: ${id}`);
  };

  const countLoggedRegions = (bodyRegions: Record<string, number>): number =>
    Object.values(bodyRegions).filter((value) => value !== BODY_REGION_MIDPOINT).length;

  // A region left at the midpoint says nothing its absence does not already
  // say, so it never reaches the table - the v81 CHECK would reject it
  // anyway. The editor keeps such a region on screen while it is being
  // filled in; dropping it here is what stops a picked-then-ignored region
  // from being saved as a blank row.
  const insertBodyRegions = async (driver: SqliteDriver, entryId: number, bodyRegions: Record<string, number>): Promise<void> => {
    const entries = Object.entries(bodyRegions).filter(([, value]) => value !== BODY_REGION_MIDPOINT);
    if (entries.length === 0) return;
    const values = entries.map(() => '(?, ?, ?)').join(', ');
    const params = entries.flatMap(([region, value]) => [entryId, region, value]);
    await driver.run(`INSERT INTO entry_body_region (entry_id, region, value) VALUES ${values}`, params);
  };

  const dimsOf = async (entryId: number): Promise<Record<string, number>> => {
    const rows = await driver.query<{ key: string; value: number }>(
      `SELECT gd.key, edv.value FROM entry_dimension_value edv
       JOIN gender_dimension gd ON gd.id = edv.dimension_id WHERE edv.entry_id = ?`,
      [entryId]
    );
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  };

  const tagsOf = async (entryId: number): Promise<string[]> => {
    const rows = await driver.query<{ key: string | null; uuid: string | null }>(
      `SELECT t.key, t.uuid FROM entry_tag et JOIN tag t ON t.id = et.tag_id WHERE et.entry_id = ? ORDER BY t.id`,
      [entryId]
    );
    return rows.map((r) => domainIdOf(r, 'tag'));
  };

  const bodyRegionsOf = async (entryId: number): Promise<Record<string, number>> => {
    const rows = await driver.query<{ region: string; value: number }>(
      'SELECT region, value FROM entry_body_region WHERE entry_id = ?',
      [entryId]
    );
    return Object.fromEntries(rows.map((r) => [r.region, r.value]));
  };

  const photoCountOf = async (entryId: number): Promise<number> => {
    const rows = await driver.query<{ n: number }>('SELECT COUNT(*) AS n FROM photo WHERE entry_id = ?', [entryId]);
    return rows[0].n;
  };

  const recordingCountOf = async (entryId: number): Promise<number> => {
    const rows = await driver.query<{ n: number }>('SELECT COUNT(*) AS n FROM voice_recording WHERE entry_id = ?', [
      entryId
    ]);
    return rows[0].n;
  };

  const photosToRemove = async (entryId: number | null, ids: string[]): Promise<RemovedPhotoRow[]> =>
    Promise.all(
      [...new Set(ids)].map(async (id) => {
        const rows = await driver.query<RemovedPhotoRow>(
          'SELECT uuid, entry_id, file_path FROM photo WHERE uuid = ?',
          [id]
        );
        if (!rows[0]) throw new Error(`unknown photo: ${id}`);
        if (entryId == null) throw new Error(`photo ${id} does not belong to a new entry`);
        if (rows[0].entry_id !== entryId) throw new Error(`photo ${id} does not belong to entry: ${entryId}`);
        return rows[0];
      })
    );

  const videoCountOf = async (entryId: number): Promise<number> => {
    const rows = await driver.query<{ n: number }>('SELECT COUNT(*) AS n FROM video_note WHERE entry_id = ?', [
      entryId
    ]);
    return rows[0].n;
  };

  const recordingsToRemove = async (entryId: number | null, ids: string[]): Promise<RemovedRecordingRow[]> =>
    Promise.all(
      [...new Set(ids)].map(async (id) => {
        const rows = await driver.query<RemovedRecordingRow>(
          'SELECT uuid, entry_id, file_path FROM voice_recording WHERE uuid = ?',
          [id]
        );
        if (!rows[0]) throw new Error(`unknown recording: ${id}`);
        if (entryId == null) throw new Error(`recording ${id} does not belong to a new entry`);
        if (rows[0].entry_id !== entryId) throw new Error(`recording ${id} does not belong to entry: ${entryId}`);
        return rows[0];
      })
    );

  const videosToRemove = async (entryId: number | null, ids: string[]): Promise<RemovedVideoRow[]> =>
    Promise.all(
      [...new Set(ids)].map(async (id) => {
        const rows = await driver.query<RemovedVideoRow>(
          'SELECT uuid, entry_id, file_path FROM video_note WHERE uuid = ?',
          [id]
        );
        if (!rows[0]) throw new Error(`unknown video note: ${id}`);
        if (entryId == null) throw new Error(`video note ${id} does not belong to a new entry`);
        if (rows[0].entry_id !== entryId) throw new Error(`video note ${id} does not belong to entry: ${entryId}`);
        return rows[0];
      })
    );

  /* A page of entries in a fixed number of queries rather than three per
     row. Every driver call is one serialized crossing of the Android bridge
     (native-driver.ts) costing tens of milliseconds whatever SQL sits
     behind it, so a thirty-hit search hydrated row by row spent about
     ninety crossings on work that four answer. Promise.all did not save it:
     the driver queues, so those were ninety in a row.

     Chunked because the ids go in as bound parameters and SQLite caps how
     many a statement may carry - 999 on the oldest build in play. Callers
     that take a limit stay inside one chunk; searchEntries without one, and
     recentDays over a long journal, do not. */
  const ID_CHUNK = 400;

  const hydrate = async (rows: EntryRow[]): Promise<Entry[]> => {
    if (rows.length === 0) return [];

    const dims = new Map<number, Record<string, number>>();
    const tags = new Map<number, string[]>();
    const photos = new Map<number, Photo[]>();
    const recordings = new Map<number, VoiceRecording[]>();
    const videos = new Map<number, VideoNote[]>();
    const bodyRegions = new Map<number, Record<string, number>>();

    for (let from = 0; from < rows.length; from += ID_CHUNK) {
      const ids = rows.slice(from, from + ID_CHUNK).map((row) => row.id);
      const placeholders = ids.map(() => '?').join(', ');

      const [dimRows, tagRows, photoRows, recordingRows, videoRows, bodyRegionRows] = await Promise.all([
        driver.query<{ entry_id: number; key: string; value: number }>(
          `SELECT edv.entry_id, gd.key, edv.value FROM entry_dimension_value edv
           JOIN gender_dimension gd ON gd.id = edv.dimension_id
           WHERE edv.entry_id IN (${placeholders})`,
          ids
        ),
        // ORDER BY t.id, as tagsOf has it: the order a tag list arrives in is
        // what the entry editor renders.
        driver.query<{ entry_id: number; key: string | null; uuid: string | null }>(
          `SELECT et.entry_id, t.key, t.uuid FROM entry_tag et JOIN tag t ON t.id = et.tag_id
           WHERE et.entry_id IN (${placeholders}) ORDER BY t.id`,
          ids
        ),
        photosByEntry(driver, ids),
        recordingsByEntry(driver, ids),
        videosByEntry(driver, ids),
        driver.query<{ entry_id: number; region: string; value: number }>(
          `SELECT entry_id, region, value FROM entry_body_region WHERE entry_id IN (${placeholders})`,
          ids
        )
      ]);
      for (const row of dimRows) {
        const forEntry = dims.get(row.entry_id) ?? {};
        forEntry[row.key] = row.value;
        dims.set(row.entry_id, forEntry);
      }
      for (const row of tagRows) {
        const forEntry = tags.get(row.entry_id) ?? [];
        forEntry.push(domainIdOf(row, 'tag'));
        tags.set(row.entry_id, forEntry);
      }
      for (const [entryId, forEntry] of photoRows) photos.set(entryId, forEntry);
      for (const [entryId, forEntry] of recordingRows) recordings.set(entryId, forEntry);
      for (const [entryId, forEntry] of videoRows) videos.set(entryId, forEntry);

      for (const row of bodyRegionRows) {
        const forEntry = bodyRegions.get(row.entry_id) ?? {};
        forEntry[row.region] = row.value;
        bodyRegions.set(row.entry_id, forEntry);
      }
    }

    return rows.map((row) => ({
      id: row.id,
      epochDay: row.epoch_day,
      timestamp: row.timestamp,
      mood: row.mood,
      note: row.note ?? '',
      dims: dims.get(row.id) ?? {},
      tags: tags.get(row.id) ?? [],
      photos: photos.get(row.id) ?? [],
      recordings: recordings.get(row.id) ?? [],
      videos: videos.get(row.id) ?? [],
      bodyRegions: bodyRegions.get(row.id) ?? {},
      starred: bool(row.starred),
      presentationId: row.presentation_uuid
    }));
  };

  function assertHasContent(e: EntryContent) {
    if (entryIsEmpty(e)) throw new Error(EMPTY_ENTRY_ERROR);
  }

  /* The index is contentless, so it holds folded text against the entry's rowid and nothing
     else (ADR-0005). Every write goes through here, which is what keeps the fold on the
     index and the fold on the query the same function rather than the same intention.

     Clearing first makes this the same two statements for a new entry and for an edit. On
     an insert the delete matches nothing, which costs one statement inside a transaction
     and means neither caller has to know which case it is in.

     Deletes are not here: migration v3's trigger drops the index row with the entry row, so
     paths that delete entries without knowing about the index - Replace import - stay
     correct. */
  /* Share one SQL filter between entries and their result count. Let SQLite
     order and deduplicate note and tag matches. Omit empty branches because
     FTS5 rejects an empty MATCH expression. Return null when neither branch
     can match. */
  const searchMatches = (
    query: string,
    matchingTagIds: string[],
    filters: EntrySearchFilters
  ): { where: string; params: (string | number)[] } | null => {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    const textOrLabel: string[] = [];
    const match = ftsMatchExpression(query);
    if (match) {
      textOrLabel.push('e.id IN (SELECT rowid FROM entry_fts WHERE entry_fts MATCH ?)');
      params.push(match);
    }

    if (matchingTagIds.length > 0) {
      // COALESCE(key, uuid) is the domain id of a tag: a built-in has the key,
      // a custom row has the uuid (ADR-0002), which is the same rule
      // domainIdOf() applies when reading one back out.
      const placeholders = matchingTagIds.map(() => '?').join(', ');
      textOrLabel.push(
        `e.id IN (
           SELECT et.entry_id FROM entry_tag et JOIN tag t ON t.id = et.tag_id
           WHERE COALESCE(t.key, t.uuid) IN (${placeholders})
         )`
      );
      params.push(...matchingTagIds);
    }

    if (textOrLabel.length > 0) clauses.push(`(${textOrLabel.join(' OR ')})`);

    if ((filters.tagIds ?? []).length > 0) {
      const placeholders = filters.tagIds!.map(() => '?').join(', ');
      clauses.push(
        `e.id IN (
           SELECT et.entry_id FROM entry_tag et JOIN tag t ON t.id = et.tag_id
           WHERE COALESCE(t.key, t.uuid) IN (${placeholders})
         )`
      );
      params.push(...filters.tagIds!);
    }

    if ((filters.moods ?? []).length > 0) {
      const placeholders = filters.moods!.map(() => '?').join(', ');
      clauses.push(`e.mood IN (${placeholders})`);
      params.push(...filters.moods!);
    }

    if (filters.startEpochDay != null) {
      clauses.push('e.epoch_day >= ?');
      params.push(filters.startEpochDay);
    }
    if (filters.endEpochDay != null) {
      clauses.push('e.epoch_day <= ?');
      params.push(filters.endEpochDay);
    }
    if (filters.hasNote) {
      clauses.push("TRIM(COALESCE(e.note, '')) <> ''");
    }
    if (filters.hasPhoto) {
      clauses.push('EXISTS (SELECT 1 FROM photo p WHERE p.entry_id = e.id)');
    }
    if (filters.hasRecording) {
      clauses.push('EXISTS (SELECT 1 FROM voice_recording r WHERE r.entry_id = e.id)');
    }
    if (filters.hasVideo) {
      clauses.push('EXISTS (SELECT 1 FROM video_note v WHERE v.entry_id = e.id)');
    }
    if (filters.starred) {
      clauses.push('e.starred = 1');
    }
    if ((filters.presentationIds ?? []).length > 0) {
      clauses.push(`e.presentation_uuid IN (${filters.presentationIds!.map(() => '?').join(', ')})`);
      params.push(...filters.presentationIds!);
    }
    if ((filters.bodyRegions ?? []).length > 0) {
      clauses.push(
        `EXISTS (SELECT 1 FROM entry_body_region ebr
                 WHERE ebr.entry_id = e.id AND ebr.region IN (${filters.bodyRegions!.map(() => '?').join(', ')}))`
      );
      params.push(...filters.bodyRegions!);
    }
    if (filters.scale) {
      clauses.push(
        `EXISTS (SELECT 1 FROM entry_dimension_value edv JOIN gender_dimension gd ON gd.id = edv.dimension_id
                 WHERE edv.entry_id = e.id AND gd.key = ? AND edv.value BETWEEN ? AND ?)`
      );
      params.push(filters.scale.key, filters.scale.min, filters.scale.max);
    }

    return clauses.length === 0 ? null : { where: clauses.join(' AND '), params };
  };

  const searchArgs = (
    filtersOrLimit?: EntrySearchFilters | number,
    limit?: number
  ): { filters: EntrySearchFilters; limit?: number } => {
    if (typeof filtersOrLimit === 'number') return { filters: {}, limit: filtersOrLimit };
    return { filters: filtersOrLimit ?? {}, limit };
  };

  const indexEntry = async (driver: SqliteDriver, entryId: number, note: string) => {
    await driver.run('DELETE FROM entry_fts WHERE rowid = ?', [entryId]);
    await driver.run('INSERT INTO entry_fts (rowid, folded_text) VALUES (?, ?)', [entryId, foldText(note)]);
  };

  /* Contextual cards (tryout felt-sense, dose log, procedure recovery note, HRT effect
     markers, cycle event) each add a second write beside the entry. The entry and that row
     describe one moment, so they commit together or not at all: a crash or a thrown error
     between two commits would leave a felt-sense row with no entry, or an entry claiming a
     dose that never reached the dose log. resolveContextual does every check that needs a
     read, and stages files, before the transaction, so a bad card blocks the save with
     nothing written. commitContextual only writes, inside the same driver.transaction as
     the entry insert or update, and anything it throws rolls the entry back too. A new
     contextual card follows the same two steps. */
  const resolveContextual = async (input: EntryInput) => {
    let tryoutRowId: number | null = null;
    if (input.tryoutFeltSense) {
      if (
        !Number.isInteger(input.tryoutFeltSense.mood) ||
        input.tryoutFeltSense.mood < 1 ||
        input.tryoutFeltSense.mood > 5
      ) {
        throw new Error(`invalid mood: ${input.tryoutFeltSense.mood}`);
      }
      tryoutRowId = await rowidByUuid(driver, 'tryout', input.tryoutFeltSense.tryoutId);
    }

    let procedureRowId: number | null = null;
    let stagedProcedurePhoto: StagedPhoto | null = null;
    if (input.procedureRecovery) {
      procedureRowId = await rowidByUuid(driver, 'procedure', input.procedureRecovery.procedureId);
      if (input.procedureRecovery.photo) {
        stagedProcedurePhoto = await stagePhoto(files, input.procedureRecovery.photo);
      }
    }

    for (const marker of input.effectMarkers ?? []) {
      const known = await driver.query<{ key: string }>('SELECT key FROM personal_effect_type WHERE key = ?', [
        marker.effect
      ]);
      if (known.length === 0) throw new Error(`unknown personal effect type: ${marker.effect}`);
    }

    return { tryoutRowId, procedureRowId, stagedProcedurePhoto };
  };

  const commitContextual = async (
    driver: SqliteDriver,
    input: EntryInput,
    resolved: { tryoutRowId: number | null; procedureRowId: number | null; stagedProcedurePhoto: StagedPhoto | null },
    epochDay: number
  ) => {
    if (input.tryoutFeltSense && resolved.tryoutRowId != null) {
      await driver.run(
        'INSERT INTO felt_sense (uuid, tryout_id, epoch_day, mood, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          mintUuid(),
          resolved.tryoutRowId,
          input.tryoutFeltSense.epochDay ?? epochDay,
          input.tryoutFeltSense.mood,
          input.tryoutFeltSense.note ?? null,
          now()
        ]
      );
    }

    if (input.doseLog) {
      const dose = input.doseLog;
      const doseTimestamp = dose.timestamp ?? input.timestamp ?? startOfDayTimestamp(epochDay);
      await dosesFor(driver).upsertDose({
        ...dose,
        timestamp: doseTimestamp,
        route: dose.route ?? 'oral',
        source: 'person',
        context: 'entry'
      });
    }

    if (input.procedureRecovery && resolved.procedureRowId != null) {
      if (resolved.stagedProcedurePhoto) {
        await driver.run(
          'INSERT INTO procedure_photo (uuid, procedure_id, epoch_day, file_path, updated_at) VALUES (?, ?, ?, ?, ?)',
          [
            resolved.stagedProcedurePhoto.id,
            resolved.procedureRowId,
            epochDay,
            resolved.stagedProcedurePhoto.fileName,
            now()
          ]
        );
      }
      if (input.procedureRecovery.notes != null && input.procedureRecovery.notes.trim() !== '') {
        const procRows = await driver.query<{ notes: string }>(
          'SELECT notes FROM procedure WHERE id = ?',
          [resolved.procedureRowId]
        );
        const existingNotes = procRows[0]?.notes ?? '';
        const newNotes = existingNotes
          ? `${existingNotes}\n${input.procedureRecovery.notes}`
          : input.procedureRecovery.notes;
        await driver.run('UPDATE procedure SET notes = ?, updated_at = ? WHERE id = ?', [
          newNotes,
          now(),
          resolved.procedureRowId
        ]);
      }
    }

    /* An effect already on the record keeps the day it was first noticed:
       a later entry choosing it again is not a second "first". */
    for (const marker of input.effectMarkers ?? []) {
      const existing = await driver.query<{ uuid: string }>('SELECT uuid FROM personal_effect WHERE effect = ?', [
        marker.effect
      ]);
      if (existing.length > 0) continue;
      await driver.run(
        'INSERT INTO personal_effect (uuid, effect, first_noticed_epoch_day, updated_at) VALUES (?, ?, ?, ?)',
        [mintUuid(), marker.effect, marker.firstNoticedEpochDay ?? epochDay, now()]
      );
    }

    if (input.cycleEvent) {
      const cycle = input.cycleEvent;
      assertOneOf(CYCLE_EVENT_KINDS, 'cycle event kind', cycle.kind);
      const cycleDay = cycle.epochDay ?? epochDay;
      await driver.run('INSERT INTO cycle_event (uuid, kind, epoch_day, updated_at) VALUES (?, ?, ?, ?)', [
        mintUuid(),
        cycle.kind,
        cycleDay,
        now()
      ]);
    }
  };

  /* The newest bad moment, at whatever width the caller needs it: the two
     reads below differ only in their SELECT list, and the rule for what
     counts as a bad moment has no business being
     written twice. */
  const latestBadMomentRow = <Row extends Record<string, unknown> = EntryRow,>(
    columns: string,
    dysphoriaTagIds: readonly string[]
  ): Promise<Row[]> => {
    const placeholders = dysphoriaTagIds.map(() => '?').join(', ');
    const tagClause =
      dysphoriaTagIds.length > 0
        ? `OR EXISTS (
            SELECT 1 FROM entry_tag et JOIN tag t ON t.id = et.tag_id
            WHERE et.entry_id = e.id AND COALESCE(t.key, t.uuid) IN (${placeholders})
          )`
        : '';
    return driver.query<Row>(
      `SELECT ${columns} FROM entry e
       WHERE e.trashed_at IS NULL
         AND (
           (e.mood IS NOT NULL AND e.mood <= ?)
           ${tagClause}
           OR EXISTS (
             SELECT 1 FROM entry_body_region ebr
             WHERE ebr.entry_id = e.id AND ebr.value <= 50 - ? / 2
           )
         )
       ORDER BY e.id DESC
       LIMIT 1`,
      [BAD_MOMENT_MOOD_CEILING, ...dysphoriaTagIds, BAD_MOMENT_REGION_DYSPHORIA_FLOOR]
    );
  };

  return {
    async getEntry(id) {
      const rows = await driver.query<EntryRow>(
        'SELECT id, epoch_day, timestamp, mood, note, starred, presentation_uuid FROM entry WHERE id = ? AND trashed_at IS NULL',
        [id]
      );
      return rows[0] && (await hydrate(rows))[0];
    },

    async entriesForDay(epochDay) {
      const rows = await driver.query<EntryRow>(
        `SELECT id, epoch_day, timestamp, mood, note, starred, presentation_uuid FROM entry
         WHERE epoch_day = ? AND trashed_at IS NULL ORDER BY timestamp, id`,
        [epochDay]
      );
      return hydrate(rows);
    },

    async recentDays(dayCount) {
      /* The inner select picks the days, the outer one takes their entries
         whole. Filtering on a day list rather than on `LIMIT` is what keeps
         a two-entry day from arriving as one entry. Trashed entries are
         excluded from both: a day whose only entry is trashed must not
         count towards the days this picks. */
      const rows = await driver.query<EntryRow>(
        `SELECT id, epoch_day, timestamp, mood, note, starred, presentation_uuid FROM entry
         WHERE trashed_at IS NULL
           AND epoch_day IN (
             SELECT DISTINCT epoch_day FROM entry WHERE trashed_at IS NULL ORDER BY epoch_day DESC LIMIT ?
           )
         ORDER BY epoch_day DESC, timestamp DESC, id DESC`,
        [dayCount]
      );
      return hydrate(rows);
    },

    async entriesBetween(fromEpochDay, toEpochDay) {
      const rows = await driver.query<EntryRow>(
        `SELECT id, epoch_day, timestamp, mood, note, starred, presentation_uuid FROM entry
         WHERE trashed_at IS NULL AND epoch_day BETWEEN ? AND ?
         ORDER BY epoch_day DESC, timestamp DESC, id DESC`,
        [fromEpochDay, toEpochDay]
      );
      return hydrate(rows);
    },

    async entriesWithTag(tagId, fromEpochDay, toEpochDay, limit) {
      // Resolved first so the second query can join on tag_id directly:
      // matching COALESCE(key, uuid) = ? inline left the planner no usable
      // index on tag, so it reversed the join and scanned entry through
      // idx_entry_trashed_at instead - visiting every untrashed entry on
      // the stats screen's tag-insight query.
      // Not rowidWhere (support.ts): an unknown tag has to mean "no
      // entries" here, not a thrown error - this is a read.
      const tagRows = await driver.query<{ id: number }>('SELECT id FROM tag WHERE key = ? OR uuid = ?', [
        tagId,
        tagId
      ]);
      const tagPk = tagRows[0]?.id;
      if (tagPk == null) return [];

      const rows = await driver.query<EntryRow>(
        `SELECT e.id, e.epoch_day, e.timestamp, e.mood, e.note, e.starred, e.presentation_uuid FROM entry e
         JOIN entry_tag et ON et.entry_id = e.id
         WHERE et.tag_id = ? AND e.epoch_day BETWEEN ? AND ? AND e.trashed_at IS NULL
         ORDER BY e.epoch_day DESC, e.timestamp DESC, e.id DESC
         LIMIT ?`,
        [tagPk, fromEpochDay, toEpochDay, limit]
      );
      return hydrate(rows);
    },

    async counterevidencePool(tagIds, limit) {
      // EXISTS keeps starred entries with multiple tags from appearing once
      // per tag. The tag match belongs in WHERE because an untagged entry can
      // qualify. Exclude trashed entries.
      //
      // A logged region at or above isGoodDay's floor can qualify per entry,
      // without day aggregation. The region arm requires no dysphoria tag and
      // no other region below the midpoint. Starring and a good tag still
      // qualify regardless of other fields.
      const placeholders = tagIds.map(() => '?').join(', ');
      const dysphoriaPlaceholders = DYSPHORIA_TAG_KEYS.map(() => '?').join(', ');
      const rows = await driver.query<EntryRow>(
        `SELECT e.id, e.epoch_day, e.timestamp, e.mood, e.note, e.starred, e.presentation_uuid FROM entry e
         WHERE e.trashed_at IS NULL
           AND (
             e.starred = 1
             OR EXISTS (
               SELECT 1 FROM entry_tag et JOIN tag t ON t.id = et.tag_id
               WHERE et.entry_id = e.id AND COALESCE(t.key, t.uuid) IN (${placeholders})
             )
             OR (
               EXISTS (
                 SELECT 1 FROM entry_body_region ebr
                 WHERE ebr.entry_id = e.id AND ebr.value >= 50 + ? / 2
               )
               AND NOT EXISTS (
                 SELECT 1 FROM entry_tag et JOIN tag t ON t.id = et.tag_id
                 WHERE et.entry_id = e.id AND COALESCE(t.key, t.uuid) IN (${dysphoriaPlaceholders})
               )
               AND NOT EXISTS (
                 SELECT 1 FROM entry_body_region ebr
                 WHERE ebr.entry_id = e.id AND ebr.value < ?
               )
             )
           )
         ORDER BY e.epoch_day DESC, e.timestamp DESC, e.id DESC
         LIMIT ?`,
        [
          ...tagIds,
          GOOD_DAY_REGION_EUPHORIA_FLOOR,
          ...DYSPHORIA_TAG_KEYS,
          BODY_REGION_MIDPOINT,
          limit
        ]
      );
      return hydrate(rows);
    },

    async latestBadMomentEntry(dysphoriaTagIds = DYSPHORIA_TAG_KEYS) {
      const rows = await latestBadMomentRow(
        'e.id, e.epoch_day, e.timestamp, e.mood, e.note, e.starred, e.presentation_uuid',
        dysphoriaTagIds
      );
      if (rows.length === 0) return undefined;
      const hydrated = await hydrate(rows);
      return hydrated[0];
    },

    async latestBadMomentEntryId(dysphoriaTagIds = DYSPHORIA_TAG_KEYS) {
      const rows = await latestBadMomentRow<{ id: number }>('e.id', dysphoriaTagIds);
      return rows[0]?.id;
    },

    async searchEntries(query, matchingTagIds, filtersOrLimit, limit) {
      const args = searchArgs(filtersOrLimit, limit);
      const matches = searchMatches(query, matchingTagIds, args.filters);
      if (!matches) return [];

      const rows = await driver.query<EntryRow>(
        `SELECT e.id, e.epoch_day, e.timestamp, e.mood, e.note, e.starred, e.presentation_uuid FROM entry e
         WHERE e.trashed_at IS NULL AND ${matches.where}
         ORDER BY ${args.filters.oldestFirst ? 'e.epoch_day, e.timestamp, e.id' : 'e.epoch_day DESC, e.timestamp DESC, e.id DESC'}
         ${args.limit == null ? '' : 'LIMIT ?'}`,
        args.limit == null ? matches.params : [...matches.params, args.limit]
      );
      return hydrate(rows);
    },

    async countSearchMatches(query, matchingTagIds, filters = {}) {
      const matches = searchMatches(query, matchingTagIds, filters);
      if (!matches) return 0;
      const rows = await driver.query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM entry e WHERE e.trashed_at IS NULL AND ${matches.where}`,
        matches.params
      );
      return rows[0].n;
    },

    async trashedEntries() {
      const rows = await driver.query<EntryRow & { trashed_at: number }>(
        `SELECT id, epoch_day, timestamp, mood, note, starred, presentation_uuid, trashed_at FROM entry
         WHERE trashed_at IS NOT NULL ORDER BY trashed_at DESC`
      );
      const trashedAtById = new Map(rows.map((row) => [row.id, row.trashed_at]));
      const hydrated = await hydrate(rows);
      return hydrated.map((entry) => ({ ...entry, trashedAt: trashedAtById.get(entry.id)! }));
    },

    async upsertEntry(input) {
      if (input.id != null) {
        const current = (
          await driver.query<EntryRow>(
            'SELECT id, epoch_day, timestamp, mood, note, presentation_uuid FROM entry WHERE id = ? AND trashed_at IS NULL',
            [input.id]
          )
        )[0];
        if (!current) throw new Error(`unknown entry: ${input.id}`);
        const mood = input.mood !== undefined ? input.mood : current.mood;
        if (mood == null) throw new Error('an entry needs a mood');

        const currentDims = await dimsOf(current.id);
        const mergedDims = { ...currentDims, ...input.dims };
        const tags = input.tags ?? (await tagsOf(current.id));
        const bodyRegions = input.bodyRegions ?? (await bodyRegionsOf(current.id));
        const attaching = input.attachPhotos ?? [];
        const removedPhotos = await photosToRemove(current.id, input.removePhotoIds ?? []);
        const attachingRecordings = input.attachRecordings ?? [];
        const removedRecordings = await recordingsToRemove(current.id, input.removeRecordingIds ?? []);
        const attachingVideos = input.attachVideos ?? [];
        const removedVideos = await videosToRemove(current.id, input.removeVideoIds ?? []);
        assertHasContent({
          mood,
          note: input.note ?? current.note ?? '',
          dimCount: Object.keys(mergedDims).length,
          tagCount: tags.length,
          photoCount: (await photoCountOf(current.id)) - removedPhotos.length + attaching.length,
          recordingCount:
            (await recordingCountOf(current.id)) - removedRecordings.length + attachingRecordings.length,
          videoCount: (await videoCountOf(current.id)) - removedVideos.length + attachingVideos.length,
          bodyRegionCount: countLoggedRegions(bodyRegions)
        });

        // Resolved before the transaction so an unknown key aborts cleanly.
        const dimIds = await resolveDimensionIds(driver, input.dims ?? {});
        const tagIds = input.tags && (await resolveTagIds(driver, input.tags));
        if (input.bodyRegions) await assertKnownBodyRegions(input.bodyRegions);
        // undefined leaves the entry's current presentation alone; an
        // explicit null clears it, and only a non-null value is checked
        // against the table.
        const presentationId = input.presentationId !== undefined ? input.presentationId : current.presentation_uuid;
        if (presentationId !== null) await assertKnownPresentation(presentationId);
        const contextual = await resolveContextual(input);
        // The note that will be stored, whether this edit supplied one or
        // not - reindexing on input.note alone would blank the index for an
        // edit that only touched the mood.
        const note = input.note ?? current.note ?? '';
        const stagedPhotos: StagedPhoto[] = [];
        for (const photo of attaching) stagedPhotos.push(await stagePhoto(files, photo));
        const stagedRecordings: StagedRecording[] = [];
        for (const bytes of attachingRecordings) stagedRecordings.push(await stageRecording(files, bytes));
        const stagedVideos: StagedVideo[] = [];
        for (const bytes of attachingVideos) stagedVideos.push(await stageVideo(files, bytes));

        const targetEpochDay = input.epochDay ?? current.epoch_day;
        await driver.transaction(async (driver) => {
          await driver.run(
            'UPDATE entry SET epoch_day = ?, timestamp = ?, mood = ?, note = ?, presentation_uuid = ?, updated_at = ? WHERE id = ?',
            [
              targetEpochDay,
              input.timestamp ?? current.timestamp,
              mood,
              note,
              presentationId,
              now(),
              current.id
            ]
          );
          await indexEntry(driver, current.id, note);
          await upsertDimensionValues(driver, current.id, dimIds);
          if (tagIds) {
            await driver.run('DELETE FROM entry_tag WHERE entry_id = ?', [current.id]);
            await insertEntryTags(driver, current.id, tagIds);
          }
          if (input.bodyRegions) {
            await driver.run('DELETE FROM entry_body_region WHERE entry_id = ?', [current.id]);
            await insertBodyRegions(driver, current.id, input.bodyRegions);
          }
          for (const photo of removedPhotos) {
            await driver.run('DELETE FROM photo WHERE uuid = ? AND entry_id = ?', [photo.uuid, current.id]);
          }
          for (const [i, photo] of stagedPhotos.entries()) {
            await insertStagedPhoto(
              driver,
              { entryId: current.id, milestoneId: null },
              photo,
              attaching[i].epochDayOverride ?? null
            );
          }
          for (const recording of removedRecordings) {
            await driver.run('DELETE FROM voice_recording WHERE uuid = ? AND entry_id = ?', [
              recording.uuid,
              current.id
            ]);
          }
          for (const recording of stagedRecordings) {
            await insertStagedRecording(driver, current.id, recording);
          }
          for (const video of removedVideos) {
            await driver.run('DELETE FROM video_note WHERE uuid = ? AND entry_id = ?', [video.uuid, current.id]);
          }
          for (const video of stagedVideos) {
            await insertStagedVideo(driver, current.id, video);
          }
          await commitContextual(driver, input, contextual, targetEpochDay);
        });
        await removeFilesAfterCommit(driver, files, removedPhotos);
        await removeRecordingFilesAfterCommit(driver, files, removedRecordings);
        await removeVideoFilesAfterCommit(driver, files, removedVideos);
        return current.id;
      }

      if (input.epochDay == null) throw new Error('a new entry needs an epochDay');
      const dims = input.dims ?? {};
      const tags = input.tags ?? [];
      const bodyRegions = input.bodyRegions ?? {};
      const attachingNew = input.attachPhotos ?? [];
      const attachingRecordingsNew = input.attachRecordings ?? [];
      const attachingVideosNew = input.attachVideos ?? [];
      const mood = input.mood;
      if (mood == null) throw new Error('an entry needs a mood');
      await photosToRemove(null, input.removePhotoIds ?? []);
      await recordingsToRemove(null, input.removeRecordingIds ?? []);
      await videosToRemove(null, input.removeVideoIds ?? []);
      assertHasContent({
        mood,
        note: input.note ?? '',
        dimCount: Object.keys(dims).length,
        tagCount: tags.length,
        photoCount: attachingNew.length,
        recordingCount: attachingRecordingsNew.length,
        videoCount: attachingVideosNew.length,
        bodyRegionCount: countLoggedRegions(bodyRegions)
      });
      const dimIds = await resolveDimensionIds(driver, dims);
      const tagIds = await resolveTagIds(driver, tags);
      await assertKnownBodyRegions(bodyRegions);
      const presentationId = input.presentationId ?? null;
      if (presentationId !== null) await assertKnownPresentation(presentationId);
      const contextual = await resolveContextual(input);
      const stagedPhotos: StagedPhoto[] = [];
      for (const photo of attachingNew) stagedPhotos.push(await stagePhoto(files, photo));
      const stagedRecordings: StagedRecording[] = [];
      for (const bytes of attachingRecordingsNew) stagedRecordings.push(await stageRecording(files, bytes));
      const stagedVideos: StagedVideo[] = [];
      for (const bytes of attachingVideosNew) stagedVideos.push(await stageVideo(files, bytes));

      const uuid = mintUuid();
      return driver.transaction(async (driver) => {
        await driver.run(
          'INSERT INTO entry (uuid, epoch_day, timestamp, mood, note, presentation_uuid, starred, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [uuid, input.epochDay, input.timestamp ?? now(), mood, input.note ?? '', presentationId, input.starred ? 1 : 0, now()]
        );
        const entryId = await rowidByUuid(driver, 'entry', uuid);
        await indexEntry(driver, entryId, input.note ?? '');
        await upsertDimensionValues(driver, entryId, dimIds);
        await insertEntryTags(driver, entryId, tagIds);
        await insertBodyRegions(driver, entryId, bodyRegions);
        for (const [i, photo] of stagedPhotos.entries()) {
          await insertStagedPhoto(driver, { entryId, milestoneId: null }, photo, attachingNew[i].epochDayOverride ?? null);
        }
        for (const recording of stagedRecordings) {
          await insertStagedRecording(driver, entryId, recording);
        }
        for (const video of stagedVideos) {
          await insertStagedVideo(driver, entryId, video);
        }
        await commitContextual(driver, input, contextual, input.epochDay!);
        if (input.debriefForAppointment != null && checklistsFor
          && await debriefStillOffered(driver, input.debriefForAppointment, input.epochDay!)) {
          await checklistsFor(driver).recordDebriefEntry(entryId, input.debriefForAppointment);
        }
        return entryId;
      });
    },

    async addPhotosToDay(epochDay, photos) {
      if (!photos.length) throw new Error('no photos to add');
      const staged: StagedPhoto[] = [];
      for (const photo of photos) staged.push(await stagePhoto(files, photo));

      return driver.transaction(async (driver) => {
        const last = (
          await driver.query<{ id: number }>(
            'SELECT id FROM entry WHERE epoch_day = ? AND trashed_at IS NULL ORDER BY timestamp DESC, id DESC LIMIT 1',
            [epochDay]
          )
        )[0];
        let entryId = last?.id;
        if (entryId == null) {
          const uuid = mintUuid();
          await driver.run(
            "INSERT INTO entry (uuid, epoch_day, timestamp, mood, note, updated_at) VALUES (?, ?, ?, NULL, '', ?)",
            [uuid, epochDay, timestampAtLocalTime(epochDay, '12:00'), now()]
          );
          entryId = await rowidByUuid(driver, 'entry', uuid);
          await indexEntry(driver, entryId, '');
        }
        const photoIds: string[] = [];
        for (const photo of staged) photoIds.push(await insertStagedPhoto(driver, { entryId, milestoneId: null }, photo));
        return { entryId, photoIds };
      });
    },

    async deleteEntry(id) {
      // Marks the row rather than removing it: the
      // dimension values, tag links, body regions, photo rows and
      // recording rows all stay exactly as they are, so restoreEntry has
      // them to bring back. Only the search index drops the entry now -
      // trashed_at IS NULL on every other read is what hides the rest.
      // A move to Trash and a restore from it are edits (
      // they bump `updated_at`, so an archive Merge carries them.
      await driver.transaction(async (driver) => {
        const at = now();
        await driver.run('UPDATE entry SET trashed_at = ?, updated_at = ? WHERE id = ? AND trashed_at IS NULL', [at, at, id]);
        await driver.run('DELETE FROM entry_fts WHERE rowid = ?', [id]);
      });
    },

    async restoreEntry(id) {
      const current = (await driver.query<{ note: string | null; trashed_at: number | null }>(
        'SELECT note, trashed_at FROM entry WHERE id = ?',
        [id]
      ))[0];
      if (!current) return 'not-found';
      if (current.trashed_at === null) return 'restored';
      return await driver.transaction(async (driver) => {
        const result = await driver.run(
          'UPDATE entry SET trashed_at = NULL, updated_at = ? WHERE id = ? AND trashed_at IS NOT NULL',
          [now(), id]
        );
        if (result.changes === 0) {
          // Someone else restored it, or the purge took it, since the read above.
          const row = await driver.query<{ id: number }>('SELECT id FROM entry WHERE id = ?', [id]);
          return row.length > 0 ? ('restored' as const) : ('not-found' as const);
        }
        await indexEntry(driver, id, current.note ?? '');
        return 'restored' as const;
      });
    },

    async purgeEntry(id) {
      const owned = await driver.transaction(async (driver) => {
        const trashed = await driver.query<{ id: number }>(
          'SELECT id FROM entry WHERE id = ? AND trashed_at IS NOT NULL',
          [id]
        );
        if (trashed.length === 0) return null;
        const owned = await filesOfEntries(driver, [id]);
        await deleteEntryRows(driver, [id]);
        return owned;
      });
      if (owned) await removeFilesOfEntries(driver, files, owned);
    },

    async purgeEntries(ids) {
      if (ids.length === 0) return 0;
      const taken = await driver.transaction(async (driver) => {
        const still = await driver.query<{ id: number }>(
          `SELECT id FROM entry WHERE id IN (${ids.map(() => '?').join(', ')}) AND trashed_at IS NOT NULL`,
          ids
        );
        if (still.length === 0) return null;
        const owned = await filesOfEntries(driver, still.map((row) => row.id));
        await deleteEntryRows(driver, still.map((row) => row.id));
        return { count: still.length, owned };
      });
      if (!taken) return 0;
      await removeFilesOfEntries(driver, files, taken.owned);
      return taken.count;
    },

    async setEntryStarred(id, starred) {
      const result = await driver.run('UPDATE entry SET starred = ?, updated_at = ? WHERE id = ?', [
        starred ? 1 : 0,
        now(),
        id
      ]);
      assertChanged(result, `entry: ${id}`);
    },

    async moveEntry(id, to) {
      if (to.epochDay > todayEpochDay()) throw new Error('an entry cannot move to a future day');
      const result = await driver.run(
        'UPDATE entry SET epoch_day = ?, timestamp = ?, updated_at = ? WHERE id = ? AND trashed_at IS NULL',
        [to.epochDay, to.timestamp, now(), id]
      );
      assertChanged(result, `entry: ${id}`);
    },

    async countAll() {
      const rows = await driver.query<{ n: number }>(
        'SELECT COUNT(*) AS n FROM entry WHERE trashed_at IS NULL'
      );
      return rows[0].n;
    },

    async countDistinctDays() {
      const rows = await driver.query<{ n: number }>(
        'SELECT COUNT(DISTINCT epoch_day) AS n FROM entry WHERE trashed_at IS NULL'
      );
      return rows[0].n;
    },

    async lastWriteEpochDay(todayEpochDay) {
      const rows = await driver.query<{ day: number | null }>(
        'SELECT MAX(epoch_day) AS day FROM entry WHERE trashed_at IS NULL AND epoch_day <= ?',
        [todayEpochDay]
      );
      return rows[0]?.day ?? null;
    }
  };
}

/** Reclaims every entry trashed more than TRASH_WINDOW_DAYS ago, the same
    hard delete deleteEntry used to do directly (dimension values, tag
    links, body regions, photo/recording rows and files), run once at boot
    after migrations (boot.ts), mirroring sweepOrphanPhotos's shape.

    Returns how many entries it took. The caller announces the write when that
    is not zero: this runs after the screens are live
    now, so a Trash list already on screen would otherwise keep showing rows
    that are gone. */
export async function purgeExpiredTrash(driver: SqliteDriver, files: PhotoFileStore): Promise<number> {
  /* Not alongside a write, the same rule and the same mechanism the orphan
     sweep now works under (watchJournalWrites, journal-busy.ts): this reads
     which entries are past the window and then deletes them, and since it
     moved off boot's critical path a restore could land in that gap - which
     would delete an entry somebody had just taken back out of the trash. An
     entry that stays trashed one more boot has 30 days of grace behind it;
     one deleted after a restore is gone. */
  const writes = watchJournalWrites();
  try {
    return await purgeTrashedBefore(driver, files, writes.sawWrite);
  } finally {
    writes.stop();
  }
}

async function purgeTrashedBefore(
  driver: SqliteDriver,
  files: PhotoFileStore,
  sawWrite: () => boolean
): Promise<number> {
  if (sawWrite()) return 0;
  const cutoff = now() - TRASH_WINDOW_MS;
  const expired = await driver.query<{ id: number }>(
    'SELECT id FROM entry WHERE trashed_at IS NOT NULL AND trashed_at <= ?',
    [cutoff]
  );
  if (expired.length === 0) return 0;
  const listed = expired.map((row) => row.id);

  // The last moment before this is irreversible.
  if (sawWrite()) return 0;
  /* Re-checked inside the delete's own transaction, the way purgeEntry does:
     a restore that landed after the read above must win. */
  const taken = await driver.transaction(async (driver) => {
    const still = await driver.query<{ id: number }>(
      `SELECT id FROM entry WHERE id IN (${listed.map(() => '?').join(', ')}) AND trashed_at IS NOT NULL AND trashed_at <= ?`,
      [...listed, cutoff]
    );
    if (still.length === 0) return null;
    const ids = still.map((row) => row.id);
    const owned = await filesOfEntries(driver, ids);
    await deleteEntryRows(driver, ids);
    return { ids, owned };
  });
  if (!taken) return 0;
  await removeFilesOfEntries(driver, files, taken.owned);
  return taken.ids.length;
}

type EntryFiles = Record<'photos' | 'recordings' | 'videos', { file_path: string }[]>;

async function filesOfEntries(driver: SqliteDriver, ids: number[]): Promise<EntryFiles> {
  const placeholders = ids.map(() => '?').join(', ');
  const of = (table: string) =>
    driver.query<{ file_path: string }>(`SELECT file_path FROM ${table} WHERE entry_id IN (${placeholders})`, ids);
  return { photos: await of('photo'), recordings: await of('voice_recording'), videos: await of('video_note') };
}

/** Every row of the given entries, children first so it holds with foreign
    keys off too. The search index goes through its own delete trigger. */
async function deleteEntryRows(driver: SqliteDriver, ids: number[]): Promise<void> {
  const placeholders = ids.map(() => '?').join(', ');
  for (const table of [
    'photo',
    'voice_recording',
    'video_note',
    'margin_note',
    'entry_dimension_value',
    'entry_tag',
    'entry_body_region'
  ]) {
    await driver.run(`DELETE FROM ${table} WHERE entry_id IN (${placeholders})`, ids);
  }
  await driver.run(`DELETE FROM entry WHERE id IN (${placeholders})`, ids);
}

/* After the commit, the same reasoning deleteEntry's old hard delete gave:
   a failed file removal must not resurrect rows, and an orphaned file is
   what the orphan sweep (sweepOrphanPhotos) reclaims next. */
async function removeFilesOfEntries(driver: SqliteDriver, files: PhotoFileStore, owned: EntryFiles): Promise<void> {
  await removeFilesOf(driver, files, owned.photos);
  await removeRecordingFilesOf(driver, files, owned.recordings);
  await removeVideoFilesOf(driver, files, owned.videos);
}
