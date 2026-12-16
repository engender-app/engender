/* Store bundled and custom roadmap goals separately (ADR-0002).
   A bundled goal is keyed by pack and goal. Missing means unchecked
   and visible. Remove its overlay when neither status nor visibility
   is set. A custom goal always has its own row and `unchecked` status.

   A custom goal's `track` is `legal` for Polish legal steps or a
   `roadmap_category` UUID. Migration 111 creates categories for
   legacy social, presentational and medical tracks. */

import type { SqliteDriver } from '../sqlite/driver';
import type { CustomRoadmapGoal, InstitutionChange, RoadmapCategory, RoadmapGoalStatus, RoadmapInstitution } from '../types';
import { INSTITUTION_STATUSES, assertOneOf } from '../rowValues';
import { assertChanged, mintUuid, now } from './support';

export interface RoadmapArea {
  /** Every bundled goal in one pack that has a status recorded at all, by
      goal key. A key absent from the result is unchecked. `renamed` maps an
      old goal key to the one that replaced it: a row under the old key reads
      as the new one, unless the new key has a row of its own. */
  getGoalStatuses(packKey: string, renamed?: Readonly<Record<string, string>>): Promise<Record<string, RoadmapGoalStatus>>;
  /** Clearing a status preserves a hidden goal's visibility record.
      `formerKeys` are the goal's old keys: a row stored under one moves to
      `goalKey` first, so the write replaces what the read showed. */
  setGoalStatus(packKey: string, goalKey: string, status: RoadmapGoalStatus, formerKeys?: readonly string[]): Promise<void>;

  /** Hidden built-in goal keys in one pack, sorted for stable reads, with
      `renamed` read as getGoalStatuses reads it. */
  getHiddenGoals(packKey: string, renamed?: Readonly<Record<string, string>>): Promise<string[]>;
  /** Visibility only: never changes status, milestones or documents.
      `formerKeys` as for setGoalStatus. */
  setGoalHidden(packKey: string, goalKey: string, hidden: boolean, formerKeys?: readonly string[]): Promise<void>;

  /** Every custom goal in every group, in the order they were added -
      the order a screen appends them in to their group. */
  getCustomGoals(): Promise<CustomRoadmapGoal[]>;
  /** Starts unchecked, appended to the end of its group: `track` is 'legal'
      for the Polish legal steps (the default) or a category's uuid. */
  addCustomGoal(text: string, track?: string): Promise<CustomRoadmapGoal>;
  setCustomGoalStatus(id: string, status: RoadmapGoalStatus): Promise<void>;
  /** The person's own words, so they can be changed after the fact
      (ADR-0068). Throws on an unknown id the
      way `setCustomGoalStatus` above it does. A milestone this goal minted
      keeps the name it was given on the day; only its provenance line
      moves, because that re-resolves through the join on every read. */
  updateCustomGoalText(id: string, text: string): Promise<void>;
  /** Idempotent: an id that is not there deletes nothing and is success
      (ADR-0053). A milestone minted by this goal keeps its link rather
      than having it nulled - provenance.ts already renders a fallback for
      a goal key that fails to resolve, and a deleted custom goal is simply
      a second way to reach it. A document filed against the goal is
      unfiled rather than deleted: the paper is the person's, and only the
      note about where it belonged goes. A built-in goal has no counterpart
      to any of this: there is no row, so there is nothing to delete. */
  deleteCustomGoal(id: string): Promise<void>;

  /** The person's categories, in the order they were made. */
  getCategories(): Promise<RoadmapCategory[]>;
  addCategory(name: string): Promise<RoadmapCategory>;
  /** Throws on an unknown id, like `updateCustomGoalText`. */
  renameCategory(id: string, name: string): Promise<void>;
  /** Removes the category and every goal in it, unfiling the paper filed
      against those goals the way `deleteCustomGoal` does; a milestone one
      of them minted keeps its link. Idempotent (ADR-0053). */
  deleteCategory(id: string): Promise<void>;

  /** Institutions the person added to the list of name and document
      changes, in the order added. The built-in
      ones are keys in roadmap.ts and have no row. */
  getInstitutions(): Promise<RoadmapInstitution[]>;
  /** Refuses a blank name: a nameless row has nothing to be told apart by. */
  addInstitution(name: string): Promise<RoadmapInstitution>;
  /** Throws on an unknown id, like `renameCategory`. */
  renameInstitution(id: string, name: string): Promise<void>;
  /** Removes the institution and every change recorded at it, and unfiles
      the paper filed against it the way `deleteCustomGoal` does.
      Idempotent (ADR-0053). */
  deleteInstitution(id: string): Promise<void>;
  /** Every change at every institution, oldest first by day, then by the
      order written. */
  getInstitutionChanges(): Promise<InstitutionChange[]>;
  /** `institution` is a built-in key or an added institution's uuid.
      Refuses a status outside INSTITUTION_STATUSES; a blank note is none. */
  addInstitutionChange(input: Omit<InstitutionChange, 'id'>): Promise<string>;
  /** Idempotent (ADR-0053). */
  deleteInstitutionChange(id: string): Promise<void>;
}

const nameOf = (name: string): string => {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('an institution needs a name');
  return trimmed;
};

/** Rows with each renamed key read as its new key. A row stored under the new key wins over
    one carried from an old key, since it was written after the rename. */
function underCurrentKeys<T extends { goal_key: string }>(rows: readonly T[], renamed: Readonly<Record<string, string>>): T[] {
  const own = new Set(rows.map((row) => row.goal_key));
  return rows.flatMap((row) => {
    const current = renamed[row.goal_key];
    if (current === undefined) return [row];
    return own.has(current) ? [] : [{ ...row, goal_key: current }];
  });
}

/** Moves a row stored under one of the goal's old keys to the goal's key, or drops it when
    the goal already has a row of its own. */
async function foldFormerKeys(driver: SqliteDriver, packKey: string, goalKey: string, formerKeys: readonly string[]): Promise<void> {
  for (const former of formerKeys) {
    const current = await driver.query('SELECT 1 FROM roadmap_check WHERE pack_key = ? AND goal_key = ?', [packKey, goalKey]);
    if (current.length > 0) await driver.run('DELETE FROM roadmap_check WHERE pack_key = ? AND goal_key = ?', [packKey, former]);
    else await driver.run('UPDATE roadmap_check SET goal_key = ? WHERE pack_key = ? AND goal_key = ?', [goalKey, packKey, former]);
  }
}

export function makeRoadmapArea(driver: SqliteDriver): RoadmapArea {
  return {
    async getGoalStatuses(packKey, renamed = {}) {
      const rows = await driver.query<{ goal_key: string; status: RoadmapGoalStatus }>(
        "SELECT goal_key, status FROM roadmap_check WHERE pack_key = ? AND status != 'unchecked'",
        [packKey]
      );
      return Object.fromEntries(underCurrentKeys(rows, renamed).map((row) => [row.goal_key, row.status]));
    },

    async setGoalStatus(packKey, goalKey, status, formerKeys = []) {
      const write = async (driver: SqliteDriver) => {
        await foldFormerKeys(driver, packKey, goalKey, formerKeys);
        if (status === 'unchecked') {
          await driver.run(
            "UPDATE roadmap_check SET status = 'unchecked', updated_at = ? WHERE pack_key = ? AND goal_key = ? AND hidden = 1",
            [now(), packKey, goalKey]
          );
          await driver.run('DELETE FROM roadmap_check WHERE pack_key = ? AND goal_key = ? AND hidden = 0', [packKey, goalKey]);
          return;
        }
        await driver.run(
          `INSERT INTO roadmap_check (pack_key, goal_key, status, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (pack_key, goal_key) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
          [packKey, goalKey, status, now()]
        );
      };
      /* A single statement needs no transaction, and each one costs a bridge round trip on
         Android. */
      if (status !== 'unchecked' && formerKeys.length === 0) await write(driver);
      else await driver.transaction(write);
    },

    async getHiddenGoals(packKey, renamed = {}) {
      const rows = await driver.query<{ goal_key: string }>(
        'SELECT goal_key FROM roadmap_check WHERE pack_key = ? AND hidden = 1 ORDER BY goal_key',
        [packKey]
      );
      return underCurrentKeys(rows, renamed)
        .map((row) => row.goal_key)
        .sort();
    },

    async setGoalHidden(packKey, goalKey, hidden, formerKeys = []) {
      const write = async (driver: SqliteDriver) => {
        await foldFormerKeys(driver, packKey, goalKey, formerKeys);
        if (!hidden) {
          await driver.run(
            'UPDATE roadmap_check SET hidden = 0, updated_at = ? WHERE pack_key = ? AND goal_key = ?',
            [now(), packKey, goalKey]
          );
          await driver.run("DELETE FROM roadmap_check WHERE pack_key = ? AND goal_key = ? AND status = 'unchecked'", [packKey, goalKey]);
          return;
        }
        await driver.run(
          `INSERT INTO roadmap_check (pack_key, goal_key, status, hidden, updated_at) VALUES (?, ?, 'unchecked', 1, ?)
             ON CONFLICT (pack_key, goal_key) DO UPDATE SET hidden = 1, updated_at = excluded.updated_at`,
          [packKey, goalKey, now()]
        );
      };
      if (hidden && formerKeys.length === 0) await write(driver);
      else await driver.transaction(write);
    },

    async getCustomGoals() {
      const rows = await driver.query<{ uuid: string; track: string; text: string; status: RoadmapGoalStatus }>(
        'SELECT uuid, track, text, status FROM roadmap_goal ORDER BY id'
      );
      return rows.map((row) => ({ id: row.uuid, track: row.track, text: row.text, status: row.status }));
    },

    async addCustomGoal(text, track = 'legal') {
      const uuid = mintUuid();
      await driver.run('INSERT INTO roadmap_goal (uuid, track, text, status, updated_at) VALUES (?, ?, ?, ?, ?)', [
        uuid,
        track,
        text,
        'unchecked',
        now()
      ]);
      return { id: uuid, track, text, status: 'unchecked' };
    },

    async setCustomGoalStatus(id, status) {
      const result = await driver.run('UPDATE roadmap_goal SET status = ?, updated_at = ? WHERE uuid = ?', [
        status,
        now(),
        id
      ]);
      assertChanged(result, `custom roadmap goal: ${id}`);
    },

    async updateCustomGoalText(id, text) {
      const result = await driver.run('UPDATE roadmap_goal SET text = ?, updated_at = ? WHERE uuid = ?', [
        text,
        now(),
        id
      ]);
      assertChanged(result, `custom roadmap goal: ${id}`);
    },

    async deleteCustomGoal(id) {
      await driver.transaction(async (driver) => {
        // A document's link is a (kind, id) pair rather than a foreign key
        // (documents.ts), so nothing cascades it - the same UPDATE before
        // the DELETE that deleteMilestone and deleteProcedure run. Matched
        // on the id as well as the kind: a goal link's id is a custom
        // goal's uuid or a built-in goal's pack-and-key string in one
        // column (types.ts), and only the former can be deleted.
        await driver.run(
          "UPDATE document SET target_kind = NULL, target_id = NULL WHERE target_kind = 'goal' AND target_id = ?",
          [id]
        );
        await driver.run('DELETE FROM roadmap_goal WHERE uuid = ?', [id]);
      });
    },

    async getCategories() {
      const rows = await driver.query<{ uuid: string; name: string }>('SELECT uuid, name FROM roadmap_category ORDER BY id');
      return rows.map((row) => ({ id: row.uuid, name: row.name }));
    },

    async addCategory(name) {
      const uuid = mintUuid();
      await driver.run('INSERT INTO roadmap_category (uuid, name, updated_at) VALUES (?, ?, ?)', [uuid, name, now()]);
      return { id: uuid, name };
    },

    async renameCategory(id, name) {
      const result = await driver.run('UPDATE roadmap_category SET name = ?, updated_at = ? WHERE uuid = ?', [
        name,
        now(),
        id
      ]);
      assertChanged(result, `roadmap category: ${id}`);
    },

    async deleteCategory(id) {
      await driver.transaction(async (driver) => {
        await driver.run(
          "UPDATE document SET target_kind = NULL, target_id = NULL WHERE target_kind = 'goal' AND target_id IN (SELECT uuid FROM roadmap_goal WHERE track = ?)",
          [id]
        );
        await driver.run('DELETE FROM roadmap_goal WHERE track = ?', [id]);
        await driver.run('DELETE FROM roadmap_category WHERE uuid = ?', [id]);
      });
    },

    async getInstitutions() {
      const rows = await driver.query<{ uuid: string; name: string }>('SELECT uuid, name FROM roadmap_institution ORDER BY id');
      return rows.map((row) => ({ id: row.uuid, name: row.name }));
    },

    async addInstitution(name) {
      const uuid = mintUuid();
      const trimmed = nameOf(name);
      await driver.run('INSERT INTO roadmap_institution (uuid, name, updated_at) VALUES (?, ?, ?)', [uuid, trimmed, now()]);
      return { id: uuid, name: trimmed };
    },

    async renameInstitution(id, name) {
      const result = await driver.run('UPDATE roadmap_institution SET name = ?, updated_at = ? WHERE uuid = ?', [
        nameOf(name),
        now(),
        id
      ]);
      assertChanged(result, `roadmap institution: ${id}`);
    },

    async deleteInstitution(id) {
      await driver.transaction(async (driver) => {
        await driver.run("UPDATE document SET target_kind = NULL, target_id = NULL WHERE target_kind = 'goal' AND target_id = ?", [
          id
        ]);
        await driver.run('DELETE FROM roadmap_institution_change WHERE institution = ?', [id]);
        await driver.run('DELETE FROM roadmap_institution WHERE uuid = ?', [id]);
      });
    },

    async getInstitutionChanges() {
      const rows = await driver.query<{ uuid: string; institution: string; status: string; epoch_day: number; note: string | null }>(
        'SELECT uuid, institution, status, epoch_day, note FROM roadmap_institution_change ORDER BY epoch_day, id'
      );
      return rows.map((row) => ({
        id: row.uuid,
        institution: row.institution,
        status: row.status,
        epochDay: row.epoch_day,
        note: row.note
      }));
    },

    async addInstitutionChange({ institution, status, epochDay, note }) {
      assertOneOf(INSTITUTION_STATUSES, 'institution status', status);
      const uuid = mintUuid();
      await driver.run(
        'INSERT INTO roadmap_institution_change (uuid, institution, status, epoch_day, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [uuid, institution, status, epochDay, note?.trim() || null, now()]
      );
      return uuid;
    },

    async deleteInstitutionChange(id) {
      await driver.run('DELETE FROM roadmap_institution_change WHERE uuid = ?', [id]);
    }
  };
}
