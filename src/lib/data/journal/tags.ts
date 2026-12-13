/* The tags area (PRD F4/F17). A tag's domain id is its travelling
   identity (ADR-0002): the seeded key for a built-in, the minted uuid for
   a custom - integer rowids stay behind the seam. Built-ins hide and
   customs delete; that asymmetry is the area's one rule (F17). */

import type { SqliteDriver } from '../sqlite/driver';
import type { Tag, TagGroup } from '../types';
import { findSameName, sameName } from './names';
import { assertChanged, bool, domainIdOf, mintUuid, now } from './support';

export interface TagsArea {
  getTagGroups(): Promise<TagGroup[]>;
  addGroup(name: string): Promise<TagGroup>;
  setGroupEnabled(key: string, enabled: boolean): Promise<void>;
  addTag(groupKey: string, label: string, icon?: string | null): Promise<Tag>;
  renameTag(id: string, label: string): Promise<void>;
  setTagHidden(id: string, hidden: boolean): Promise<void>;
  /** Update the supplied fields of an own tag. A null icon clears it. */
  editOwnTag(id: string, changes: { label?: string; icon?: string | null }): Promise<void>;
  /** Customs only; built-ins hide. Removes the tag's entry links too.
      Idempotent: deleting an already-gone tag is success. */
  deleteTag(id: string): Promise<void>;
  /** The whole order at once (F17 wants a drag, and a per-click mutation
      cannot express one). `orderedIds` must permute the group's tags. */
  reorder(groupKey: string, orderedIds: string[]): Promise<void>;
  /** The tags on the latest entries, newest first, each once, at most `limit`. Trashed
      entries do not count; hidden tags do, and the picker leaves them out. */
  recentTagIds(limit: number): Promise<string[]>;
}

/* A type alias, not an interface: the driver's row generic is constrained
   to Record<string, unknown>, which interfaces do not structurally satisfy. */
type TagRow = {
  id: number;
  uuid: string | null;
  key: string | null;
  label: string;
  hidden: number;
  icon: string | null;
  group_id: number;
};

const toTag = (row: TagRow): Tag => ({
  id: domainIdOf(row, 'tag'),
  label: row.label,
  builtIn: row.key !== null,
  hidden: bool(row.hidden),
  ...(row.icon !== null ? { icon: row.icon } : {})
});

export function makeTagsArea(driver: SqliteDriver): TagsArea {
  /* The one id string is matched against both columns (`key = ? OR
     uuid = ?`): a built-in row has uuid NULL and a custom row has key
     NULL, so exactly the addressed row matches either way. */
  const byDomainId = async (id: string): Promise<TagRow | undefined> => {
    const rows = await driver.query<TagRow>(
      'SELECT id, uuid, key, label, hidden, icon, group_id FROM tag WHERE key = ? OR uuid = ?',
      [id, id]
    );
    return rows[0];
  };

  const groupIdByKey = async (key: string): Promise<number> => {
    const rows = await driver.query<{ id: number }>('SELECT id FROM tag_group WHERE key = ?', [key]);
    if (rows.length === 0) throw new Error(`unknown tag group: ${key}`);
    return rows[0].id;
  };

  /* A group holds one tag per name: built-ins, hidden ones and the person's own all count.
     `exceptId` is the tag being renamed, which may keep its name in another case. Tags a
     journal already holds twice stay as they are; only a new or renamed name is checked. */
  const assertNameFree = async (groupId: number, label: string, exceptId?: string) => {
    if (!label.trim()) throw new Error('blank tag name');
    const siblings = await driver.query<TagRow>(
      'SELECT id, uuid, key, label, hidden, icon, group_id FROM tag WHERE group_id = ?',
      [groupId]
    );
    const isSelf = (row: TagRow) => exceptId !== undefined && domainIdOf(row, 'tag') === exceptId;
    // A name left as it was passes, so a journal's old duplicate can still change its icon.
    if (siblings.some((row) => isSelf(row) && sameName(row.label, label))) return;
    const taken = findSameName(siblings, label, (row) => row.label, isSelf);
    if (taken) throw new Error(`tag name already in this group: ${taken.label}`);
  };

  return {
    async getTagGroups() {
      const groups = await driver.query<{ id: number; uuid: string | null; key: string; name: string; enabled: number }>(
        'SELECT id, uuid, key, name, enabled FROM tag_group ORDER BY order_index, id'
      );
      const tags = await driver.query<TagRow>(
        'SELECT id, uuid, key, label, hidden, icon, group_id FROM tag ORDER BY order_index, id'
      );
      return groups.map((g) => ({
        key: g.key,
        name: g.name,
        enabled: bool(g.enabled),
        builtIn: g.uuid === null,
        tags: tags.filter((t) => t.group_id === g.id).map(toTag)
      }));
    },

    async addGroup(name) {
      // A custom group's key is its minted uuid: tag_group.key is NOT NULL
      // for built-ins' sake, and one identity is enough for a custom row.
      const uuid = mintUuid();
      await driver.run('INSERT INTO tag_group (uuid, key, name, order_index, updated_at) VALUES (?, ?, ?, ?, ?)', [
        uuid,
        uuid,
        name,
        1000, // after the seeded groups; reorder of groups is not offered
        now()
      ]);
      return { key: uuid, name, enabled: true, builtIn: false, tags: [] };
    },

    async setGroupEnabled(key, enabled) {
      const result = await driver.run('UPDATE tag_group SET enabled = ?, updated_at = ? WHERE key = ?', [
        enabled ? 1 : 0,
        now(),
        key
      ]);
      assertChanged(result, `tag group: ${key}`);
    },

    async addTag(groupKey, label, icon = null) {
      label = label.trim();
      const groupId = await groupIdByKey(groupKey);
      await assertNameFree(groupId, label);
      const uuid = mintUuid();
      await driver.run(
        `INSERT INTO tag (uuid, group_id, label, icon, order_index, updated_at)
         VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(order_index), -1) + 1 FROM tag WHERE group_id = ?), ?)`,
        [uuid, groupId, label, icon, groupId, now()]
      );
      return { id: uuid, label, builtIn: false, hidden: false, ...(icon !== null ? { icon } : {}) };
    },

    async editOwnTag(id, { label, icon }) {
      if (label !== undefined) {
        label = label.trim();
        const row = await byDomainId(id);
        if (row) await assertNameFree(row.group_id, label, id);
      }
      const result = await driver.run(
        `UPDATE tag SET label = COALESCE(?, label), icon = CASE WHEN ? THEN ? ELSE icon END, updated_at = ?
         WHERE uuid = ? AND key IS NULL`,
        [label ?? null, icon === undefined ? 0 : 1, icon ?? null, now(), id]
      );
      assertChanged(result, `own tag: ${id}`);
    },

    async renameTag(id, label) {
      label = label.trim();
      const row = await byDomainId(id);
      if (row) await assertNameFree(row.group_id, label, id);
      const result = await driver.run('UPDATE tag SET label = ?, updated_at = ? WHERE key = ? OR uuid = ?', [
        label,
        now(),
        id,
        id
      ]);
      assertChanged(result, `tag: ${id}`);
    },

    async setTagHidden(id, hidden) {
      const result = await driver.run('UPDATE tag SET hidden = ?, updated_at = ? WHERE key = ? OR uuid = ?', [
        hidden ? 1 : 0,
        now(),
        id,
        id
      ]);
      assertChanged(result, `tag: ${id}`);
    },

    async deleteTag(id) {
      const row = await byDomainId(id);
      if (!row) return; // already gone
      if (row.key !== null) throw new Error(`built-in tags hide, not delete: ${id}`);
      await driver.transaction(async (driver) => {
        await driver.run('DELETE FROM entry_tag WHERE tag_id = ?', [row.id]);
        await driver.run('DELETE FROM tag WHERE id = ?', [row.id]);
      });
    },

    async recentTagIds(limit) {
      /* Within one entry, tags take the picker's own order: group, then place in it. */
      const rows = await driver.query<TagRow & { last: number }>(
        `SELECT t.id, t.uuid, t.key, t.label, t.hidden, t.icon, t.group_id, MAX(e.timestamp) AS last
         FROM entry_tag et
         JOIN entry e ON e.id = et.entry_id AND e.trashed_at IS NULL
         JOIN tag t ON t.id = et.tag_id
         JOIN tag_group g ON g.id = t.group_id
         GROUP BY t.id
         ORDER BY last DESC, g.order_index, g.id, t.order_index, t.id
         LIMIT ?`,
        [limit]
      );
      return rows.map((row) => domainIdOf(row, 'tag'));
    },

    async reorder(groupKey, orderedIds) {
      const groupId = await groupIdByKey(groupKey);
      const rows = await driver.query<TagRow>(
        'SELECT id, uuid, key, label, hidden, icon, group_id FROM tag WHERE group_id = ?',
        [groupId]
      );
      const current = new Set(rows.map((r) => domainIdOf(r, 'tag')));
      if (orderedIds.length !== rows.length || !orderedIds.every((id) => current.has(id))) {
        throw new Error(`reorder of ${groupKey} does not permute its tags`);
      }
      await driver.transaction(async (driver) => {
        for (const [orderIndex, id] of orderedIds.entries()) {
          await driver.run('UPDATE tag SET order_index = ?, updated_at = ? WHERE key = ? OR uuid = ?', [
            orderIndex,
            now(),
            id,
            id
          ]);
        }
      });
    }
  };
}
