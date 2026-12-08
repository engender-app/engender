/* Hide dimensions to retain their readings. Deleting a dimension would
   cascade to entry_dimension_value. Custom UUIDs double as keys (ADR-0002).
   Presets remain as legacy archive fixtures. Export and restore handle their
   ordered links through archiveSections.ts and archiveApply.ts. */

import type { SqliteDriver } from '../sqlite/driver';
import type { GenderDimension, GenderPreset } from '../types';
import { findSameName, sameName } from './names';
import { assertChanged, bool, domainIdOf, mintUuid, now } from './support';

export interface DimensionsArea {
  getDimensions(): Promise<GenderDimension[]>;
  getPresets(): Promise<GenderPreset[]>;
  addCustomDimension(dim: Omit<GenderDimension, 'key' | 'builtIn' | 'hidden'>): Promise<GenderDimension>;
  addPreset(preset: { name: string; dims: string[] }): Promise<GenderPreset>;
  setDimensionHidden(key: string, hidden: boolean): Promise<void>;
  /** Custom scales only: a built-in's wording is the catalogue's. A built-in
      or unknown key throws. The range stays, since values were logged on it. */
  renameCustomDimension(key: string, words: Pick<GenderDimension, 'name' | 'low' | 'high'>): Promise<void>;
}

export function makeDimensionsArea(driver: SqliteDriver): DimensionsArea {
  /* A name names one scale, built-in and hidden ones included, and a blank one is refused
     rather than defaulted: three scales called "My scale" are indistinguishable. `exceptKey`
     is the scale being renamed, which may keep its name in another case. */
  const assertNameFree = async (name: string, exceptKey?: string) => {
    if (!name.trim()) throw new Error('blank scale name');
    const rows = await driver.query<{ key: string; name: string }>('SELECT key, name FROM gender_dimension');
    // A name left as it was passes, so a journal's old duplicate can still change its ends.
    if (rows.some((row) => row.key === exceptKey && sameName(row.name, name))) return;
    const taken = findSameName(rows, name, (row) => row.name, (row) => row.key === exceptKey);
    if (taken) throw new Error(`there is already a scale called ${taken.name}`);
  };

  return {
    async getDimensions() {
      const rows = await driver.query<{
        key: string;
        name: string;
        low_label: string;
        high_label: string;
        min_value: number;
        max_value: number;
        is_built_in: number;
        hidden: number;
      }>('SELECT key, name, low_label, high_label, min_value, max_value, is_built_in, hidden FROM gender_dimension ORDER BY id');
      return rows.map((r) => ({
        key: r.key,
        name: r.name,
        low: r.low_label,
        high: r.high_label,
        min: r.min_value,
        max: r.max_value,
        builtIn: bool(r.is_built_in),
        hidden: bool(r.hidden)
      }));
    },

    async getPresets() {
      const presets = await driver.query<{ id: number; uuid: string | null; key: string | null; name: string; is_built_in: number }>(
        'SELECT id, uuid, key, name, is_built_in FROM gender_preset ORDER BY id'
      );
      const links = await driver.query<{ preset_id: number; key: string }>(
        `SELECT pd.preset_id, gd.key FROM preset_dimension pd
         JOIN gender_dimension gd ON gd.id = pd.dimension_id
         ORDER BY pd.order_index, gd.id`
      );
      return presets.map((p) => ({
        id: domainIdOf(p, 'preset'),
        name: p.name,
        builtIn: bool(p.is_built_in),
        dims: links.filter((l) => l.preset_id === p.id).map((l) => l.key)
      }));
    },

    async addCustomDimension(dim) {
      dim = { ...dim, name: dim.name.trim() };
      await assertNameFree(dim.name);
      // The minted uuid doubles as the key: gender_dimension.key is NOT
      // NULL for built-ins' sake, and one identity is enough for a custom.
      const uuid = mintUuid();
      await driver.run(
        `INSERT INTO gender_dimension (uuid, key, name, low_label, high_label, min_value, max_value, is_built_in, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [uuid, uuid, dim.name, dim.low, dim.high, dim.min, dim.max, now()]
      );
      return { ...dim, key: uuid, builtIn: false, hidden: false };
    },

    async addPreset(preset) {
      const uuid = mintUuid();
      await driver.transaction(async (driver) => {
        await driver.run('INSERT INTO gender_preset (uuid, name, is_built_in, updated_at) VALUES (?, ?, 0, ?)', [
          uuid,
          preset.name,
          now()
        ]);
        for (const [orderIndex, dimKey] of preset.dims.entries()) {
          const result = await driver.run(
            `INSERT INTO preset_dimension (preset_id, dimension_id, order_index)
             SELECT gp.id, gd.id, ? FROM gender_preset gp, gender_dimension gd WHERE gp.uuid = ? AND gd.key = ?`,
            [orderIndex, uuid, dimKey]
          );
          assertChanged(result, `dimension: ${dimKey}`);
        }
      });
      return { id: uuid, name: preset.name, builtIn: false, dims: [...preset.dims] };
    },

    async setDimensionHidden(key, hidden) {
      const result = await driver.run('UPDATE gender_dimension SET hidden = ?, updated_at = ? WHERE key = ?', [
        hidden ? 1 : 0,
        now(),
        key
      ]);
      assertChanged(result, `dimension: ${key}`);
    },

    async renameCustomDimension(key, { name, low, high }) {
      name = name.trim();
      await assertNameFree(name, key);
      const result = await driver.run(
        'UPDATE gender_dimension SET name = ?, low_label = ?, high_label = ?, updated_at = ? WHERE key = ? AND is_built_in = 0',
        [name, low, high, now(), key]
      );
      assertChanged(result, `custom dimension: ${key}`);
    }
  };
}
