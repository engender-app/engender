/* Store tryout fields and photos in one journal area. Search dated
   entries through the usual date range. `feltSense.ts` owns feelings
   both the tryout and entry editor can write.

   Use `tryout_photo` because SQLite cannot widen the main photo
   table's owner CHECK in place. Reuse the normalized file-before-row
   pipeline and shared file removal. */

import { isOneOf, TRYOUT_KINDS } from '../rowValues';
import { assertSpanOrdered } from '../span';
import type { SqliteDriver } from '../sqlite/driver';
import type { Tryout, TryoutPhoto, TryoutType } from '../types';
import type { PhotoFileStore } from '../photos/photo-file-store';
import { makeMilestonesArea } from './milestones';
import { todayEpochDay } from '../epochDay';
import { removeFilesOf, stagePhoto, type NormalizedPhoto } from './photos';
import { assertChanged, bool, mintUuid, now, rowidByUuid } from './support';

interface TryoutInput {
  id?: string;
  /** A built-in kind word or an own type's id; anything else is refused. */
  kind: string;
  label: string;
  description?: string | null;
  startEpochDay: number;
  endEpochDay: number | null;
}

interface AdoptTryoutOptions {
  endEpochDay?: number;
  createMilestone?: boolean;
  milestoneTitle?: string;
  milestoneEpochDay?: number;
}

interface AdoptTryoutResult {
  tryoutId: string;
  milestoneId?: string;
}

/** A tryout photo read without knowing whose it is, so it can say which
    tryout it was taken for - the same reason
    feltSense.ts's own day read carries its owner. */
export interface TryoutPhotoOnDay extends TryoutPhoto {
  tryoutLabel: string;
}

export interface TryoutsArea {
  /** Most recently started first: several tryouts can be open at once, and
      the one someone just started is what they came here to check on. */
  getTryouts(): Promise<Tryout[]>;
  /** Returns the tryout's id. Updating an unknown id throws. */
  upsertTryout(input: TryoutInput): Promise<string>;
  /** Idempotent. Takes the tryout's felt-sense history and photos with it. */
  deleteTryout(id: string): Promise<void>;
  /** A tryout's photos, oldest first. */
  getPhotos(tryoutId: string): Promise<TryoutPhoto[]>;
  /** The tryout photos taken on one day, whichever tryout they belong to,
      each carrying that tryout's label.

      The photos and not the tryout: a tryout runs across a stretch of days
      and a day view says what happened on one, so what reaches it from here
      is the dated record, and how the tryout itself felt that day reaches it
      through `feltSense.onDay`. */
  getPhotosOnDay(epochDay: number): Promise<TryoutPhotoOnDay[]>;
  /** The day of the most recent tryout photo, across every tryout, at or before
      `todayEpochDay`, or null if there is none (lastWrite.ts). The same exclusion
      `getPhotosOnDay` makes: a tryout's own start/end days are a span, not a dated write,
      and its felt-sense history is `feltSenseEntries`' own registered area. */
  lastWriteEpochDay(todayEpochDay: number): Promise<number | null>;
  /** Normalizes nothing itself - `photo` must already be through
      normalizePhoto (photoPicking.ts), same as photos.ts's attach. Returns
      the new photo's id. Throws if the tryout is unknown. */
  addPhoto(tryoutId: string, epochDay: number, photo: NormalizedPhoto): Promise<string>;
  /** Idempotent. */
  deletePhoto(id: string): Promise<void>;
  /** Adopts a tryout permanently: closes it on `endEpochDay` (defaults to
      today) and optionally mints a timeline milestone linked to it. The
      milestone carries no felt-sense reading: a milestone holds none.
      */
  adoptTryout(id: string, options?: AdoptTryoutOptions): Promise<AdoptTryoutResult>;
  /** The person's own types, hidden ones included, in the order they were added. */
  getTypes(): Promise<TryoutType[]>;
  /** Trims the name. A name already on the list, in any case, gives back that type and
      shows it again rather than adding a second one. A blank name throws. */
  addType(name: string): Promise<TryoutType>;
  /** A blank name or an unknown id throws. */
  renameType(id: string, name: string): Promise<void>;
  /** An unknown id throws. */
  setTypeHidden(id: string, hidden: boolean): Promise<void>;
  /** Throws while any tryout is filed under the type; idempotent otherwise. */
  deleteType(id: string): Promise<void>;
}

type TryoutRow = {
  uuid: string;
  kind: string;
  label: string;
  description: string | null;
  start_epoch_day: number;
  end_epoch_day: number | null;
};

const toTryout = (row: TryoutRow): Tryout => ({
  id: row.uuid,
  kind: row.kind,
  label: row.label,
  description: row.description,
  startEpochDay: row.start_epoch_day,
  endEpochDay: row.end_epoch_day
});

type TryoutTypeRow = { uuid: string; name: string; hidden: number; tryout_count: number };

const toTryoutType = (row: TryoutTypeRow): TryoutType => ({
  id: row.uuid,
  name: row.name,
  hidden: bool(row.hidden),
  tryoutCount: row.tryout_count
});

const TYPE_COLUMNS = 'y.uuid, y.name, y.hidden, (SELECT COUNT(*) FROM tryout t WHERE t.kind = y.uuid) AS tryout_count';

function typeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error('a tryout type needs a name');
  return trimmed;
}

export function makeTryoutsArea(
  driver: SqliteDriver,
  files: PhotoFileStore
): TryoutsArea {
  return {
    async getTryouts() {
      const rows = await driver.query<TryoutRow>(
        'SELECT uuid, kind, label, description, start_epoch_day, end_epoch_day FROM tryout ORDER BY start_epoch_day DESC, id DESC'
      );
      return rows.map(toTryout);
    },

    async upsertTryout(input) {
      if (!isOneOf(TRYOUT_KINDS, input.kind)) {
        const own = await driver.query('SELECT 1 FROM tryout_type WHERE uuid = ?', [input.kind]);
        if (own.length === 0) throw new Error(`invalid tryout kind: ${String(input.kind)}`);
      }
      assertSpanOrdered(input);
      const label = input.label.trim();
      if (label.length === 0) throw new Error('a tryout needs a label');
      const description = input.description?.trim() || null;

      if (input.id) {
        const result = await driver.run(
          'UPDATE tryout SET kind = ?, label = ?, description = ?, start_epoch_day = ?, end_epoch_day = ?, updated_at = ? WHERE uuid = ?',
          [input.kind, label, description, input.startEpochDay, input.endEpochDay, now(), input.id]
        );
        assertChanged(result, `tryout: ${input.id}`);
        return input.id;
      }

      const uuid = mintUuid();
      await driver.run(
        'INSERT INTO tryout (uuid, kind, label, description, start_epoch_day, end_epoch_day, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [uuid, input.kind, label, description, input.startEpochDay, input.endEpochDay, now()]
      );
      return uuid;
    },

    async deleteTryout(id) {
      // Read before the transaction, the same order deleteMilestone keeps:
      // a failed file removal must never resurrect the rows just committed
      // gone.
      const photos = await driver.query<{ file_path: string }>(
        'SELECT file_path FROM tryout_photo WHERE tryout_id IN (SELECT id FROM tryout WHERE uuid = ?)',
        [id]
      );
      await driver.transaction(async (driver) => {
        // Unlinked before the tryout row goes, the same order procedures.ts
        // keeps for procedure_uuid: milestone.tryout_uuid references tryout(uuid)
        // with no ON DELETE clause, so the FK would refuse the delete
        // otherwise, and a milestone this adoption minted is preserved on
        // the timeline rather than taken down with the tryout it came from
        // (ADR-0045).
        await driver.run('UPDATE milestone SET tryout_uuid = NULL WHERE tryout_uuid = ?', [id]);
        await driver.run('DELETE FROM felt_sense WHERE tryout_id IN (SELECT id FROM tryout WHERE uuid = ?)', [id]);
        await driver.run('DELETE FROM tryout_photo WHERE tryout_id IN (SELECT id FROM tryout WHERE uuid = ?)', [id]);
        await driver.run('DELETE FROM tryout WHERE uuid = ?', [id]);
      });
      await removeFilesOf(driver, files, photos);
    },

    async getPhotos(tryoutId) {
      const rows = await driver.query<{ uuid: string; epoch_day: number; file_path: string }>(
        `SELECT p.uuid AS uuid, p.epoch_day AS epoch_day, p.file_path AS file_path
         FROM tryout_photo p
         JOIN tryout t ON t.id = p.tryout_id
         WHERE t.uuid = ?
         ORDER BY p.epoch_day, p.id`,
        [tryoutId]
      );
      return rows.map((row) => ({ id: row.uuid, tryoutId, epochDay: row.epoch_day, fileName: row.file_path }));
    },

    async getPhotosOnDay(epochDay) {
      const rows = await driver.query<{ uuid: string; file_path: string; tryout_uuid: string; tryout_label: string }>(
        `SELECT p.uuid AS uuid, p.file_path AS file_path, t.uuid AS tryout_uuid, t.label AS tryout_label
           FROM tryout_photo p JOIN tryout t ON t.id = p.tryout_id
          WHERE p.epoch_day = ?
          ORDER BY p.id`,
        [epochDay]
      );
      return rows.map((row) => ({
        id: row.uuid,
        tryoutId: row.tryout_uuid,
        tryoutLabel: row.tryout_label,
        epochDay,
        fileName: row.file_path
      }));
    },

    async lastWriteEpochDay(todayEpochDay) {
      const rows = await driver.query<{ day: number | null }>(
        'SELECT MAX(epoch_day) AS day FROM tryout_photo WHERE epoch_day <= ?',
        [todayEpochDay]
      );
      return rows[0]?.day ?? null;
    },

    async addPhoto(tryoutId, epochDay, photo) {
      const tryoutRowId = await rowidByUuid(driver, 'tryout', tryoutId);

      // Files first (photos.ts's own rule): the row must never name a file
      // that has not landed.
      const staged = await stagePhoto(files, photo);
      await driver.run(
        'INSERT INTO tryout_photo (uuid, tryout_id, epoch_day, file_path, updated_at) VALUES (?, ?, ?, ?, ?)',
        [staged.id, tryoutRowId, epochDay, staged.fileName, now()]
      );
      return staged.id;
    },

    async deletePhoto(id) {
      const rows = await driver.query<{ file_path: string }>('SELECT file_path FROM tryout_photo WHERE uuid = ?', [
        id
      ]);
      await driver.run('DELETE FROM tryout_photo WHERE uuid = ?', [id]);
      await removeFilesOf(driver, files, rows);
    },

    async adoptTryout(id, options) {
      return driver.transaction(async (driver) => {
        const rows = await driver.query<TryoutRow>(
          'SELECT uuid, kind, label, description, start_epoch_day, end_epoch_day FROM tryout WHERE uuid = ?',
          [id]
        );
        if (!rows[0]) throw new Error(`unknown tryout: ${id}`);
        const tryout = toTryout(rows[0]);

        const endEpochDay = options?.endEpochDay ?? todayEpochDay();
        assertSpanOrdered({ startEpochDay: tryout.startEpochDay, endEpochDay });
        const result = await driver.run(
          'UPDATE tryout SET end_epoch_day = ?, updated_at = ? WHERE uuid = ?',
          [endEpochDay, now(), id]
        );
        assertChanged(result, `tryout: ${id}`);
        let milestoneId: string | undefined;
        if (options?.createMilestone) {
          const milestoneEpochDay = options.milestoneEpochDay ?? endEpochDay;
          milestoneId = await makeMilestonesArea(driver, files).upsertMilestone({
            name: options.milestoneTitle?.trim() || tryout.label,
            epochDay: milestoneEpochDay,
            tryoutId: id
          });
        }
        return { tryoutId: id, milestoneId };
      });
    },

    async getTypes() {
      const rows = await driver.query<TryoutTypeRow>(`SELECT ${TYPE_COLUMNS} FROM tryout_type y ORDER BY y.id`);
      return rows.map(toTryoutType);
    },

    async addType(name) {
      const trimmed = typeName(name);
      return driver.transaction(async (driver) => {
        const [existing] = await driver.query<{ uuid: string; hidden: number }>(
          'SELECT uuid, hidden FROM tryout_type WHERE lower(name) = lower(?) ORDER BY id LIMIT 1',
          [trimmed]
        );
        if (existing && bool(existing.hidden)) {
          await driver.run('UPDATE tryout_type SET hidden = 0, updated_at = ? WHERE uuid = ?', [now(), existing.uuid]);
        }
        const uuid = existing?.uuid ?? mintUuid();
        if (!existing) {
          await driver.run('INSERT INTO tryout_type (uuid, name, updated_at) VALUES (?, ?, ?)', [uuid, trimmed, now()]);
        }
        const [row] = await driver.query<TryoutTypeRow>(`SELECT ${TYPE_COLUMNS} FROM tryout_type y WHERE y.uuid = ?`, [uuid]);
        return toTryoutType(row);
      });
    },

    async renameType(id, name) {
      const result = await driver.run('UPDATE tryout_type SET name = ?, updated_at = ? WHERE uuid = ?', [typeName(name), now(), id]);
      assertChanged(result, `tryout type: ${id}`);
    },

    async setTypeHidden(id, hidden) {
      const result = await driver.run('UPDATE tryout_type SET hidden = ?, updated_at = ? WHERE uuid = ?', [hidden ? 1 : 0, now(), id]);
      assertChanged(result, `tryout type: ${id}`);
    },

    async deleteType(id) {
      // One statement, so a tryout filed under the type between a check and the delete
      // cannot be left naming a type that is gone.
      const result = await driver.run(
        'DELETE FROM tryout_type WHERE uuid = ? AND NOT EXISTS (SELECT 1 FROM tryout WHERE kind = ?)',
        [id, id]
      );
      if (result.changes > 0) return;
      const left = await driver.query('SELECT 1 FROM tryout_type WHERE uuid = ?', [id]);
      if (left.length > 0) throw new Error(`tryout type in use: ${id}`);
    }
  };
}
