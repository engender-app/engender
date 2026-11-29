import { isDeepStrictEqual } from 'node:util';

/**
 * @typedef {{when: number, tag: string, detail: string}} UpgradeAlarm
 * @typedef {{userVersion: number, counts: Record<string, number>, entryUuids: string[], linkedMilestones: number,
 * mediaSha256: Record<string, string>, integrity: Record<string, unknown>[], foreignKeys: Record<string, unknown>[],
 * alarms: UpgradeAlarm[]}} UpgradeState
 */

// Counts from the 32-day installed fixture. null means the table did not exist.
/** @type {Record<string, [before: number | null, after: number, reason: string]>} */
const schema125FixtureCounts = {
  appointment_debrief: [null, 0, 'v119: move debrief fields out of checklist; the fixture had none'],
  appointment_status: [null, 0, 'v119 (step 100): create an empty appointment status log'],
  area_state: [2, 0, 'v119 (step 97): remove the measurements and sizeRecords hidden-area rows'],
  deletion: [null, 1, 'v119 (step 117): create the deletion log; v121 records the removal of genital_sexual'],
  effect_category: [5, 6, 'v121: replace genital_sexual with genital and sexual'],
  felt_sense: [6, 4, 'v119 (steps 104 and 105): drop milestone readings and readings for removed tryout kinds'],
  pref: [9, 11, 'v125 boot: move legacy acknowledgements and layout reserves into SQLite'],
  progress_photo: [null, 1, 'v120: create progress_photo; v124 moves the fixture hair photo into it'],
  progress_pose: [null, 4, 'v122: create progress_pose; v125 boot seeds front, side, back and hair'],
  provider: [null, 0, 'v119 (step 110): create an empty provider table'],
  roadmap_category: [null, 1, 'v119 (step 111): create a social category for the fixture custom goal'],
  roadmap_check: [14, 7, 'v119 (steps 111 and 114): remove four statuses on cut tracks and three on retired legal steps'],
  roadmap_institution: [null, 0, 'v119 (step 114): create an empty table for custom institutions'],
  roadmap_institution_change: [null, 0, 'v119 (step 114): create an empty institution status log'],
  tag: [32, 58, 'v125 boot: reconcile 26 new built-in emotion tags'],
  tryout: [6, 4, 'v119 (step 105): remove the garment and presentation step tryouts']
};

/** Keep stable alarm facts; Android's object IDs and batch positions change on replacement.
 * @param {string} dump
 * @param {string} packageId
 */
export function alarmState(dump, packageId) {
  const lines = dump.split('\n');
  const alarms = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!/^(RTC|ELAPSED)[A-Z_]* #\d+: Alarm\{/.test(line) || !line.endsWith(`${packageId}}`)) continue;
    const when = /origWhen (\d+)/.exec(line)?.[1];
    const tag = /^tag=(.*)$/.exec(lines[i + 1]?.trim())?.[1];
    const detail = lines[i + 2]?.trim();
    if (!when || !tag || !detail?.startsWith('type=')) throw new Error('Incomplete installed-upgrade alarm evidence');
    alarms.push({ when: Number(when), tag, detail });
  }
  return alarms.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

/** Tables permanently dropped after `fromVersion`. A drop followed by a rename
 * to the same name in the same migration is a rebuild, and must preserve the table.
 * @param {string} migrationsSource
 * @param {number} fromVersion
 * @param {string[]} [sqlSources] SQL constants used by migrations after fromVersion
 * @returns {Set<string>}
 */
export function droppedTables(migrationsSource, fromVersion, sqlSources = []) {
  const tables = new Set();
  const collect = (/** @type {string} */ sql) => {
    const rebuilt = new Set([...sql.matchAll(/ALTER TABLE \w+ RENAME TO "?(\w+)"?/g)].map((match) => match[1]));
    for (const match of sql.matchAll(/DROP TABLE (?:IF EXISTS )?"?(\w+)"?/g)) {
      if (!rebuilt.has(match[1])) tables.add(match[1]);
    }
  };
  const starts = [...migrationsSource.matchAll(/^ *\{ version: (\d+),/gm)];
  starts.forEach((start, i) => {
    if (Number(start[1]) > fromVersion) collect(migrationsSource.slice(start.index, starts[i + 1]?.index));
  });
  sqlSources.forEach(collect);
  return tables;
}

/** @param {UpgradeState} state */
export function assertFilledState(state) {
  if (state.userVersion !== 88 || !(state.counts?.entry > 0) || !(state.counts?.side_effect > 0)
    || !(state.counts?.milestone > 0) || !(state.counts?.roadmap_check > 0)
    || !(state.linkedMilestones > 0)
    || !Object.keys(state.mediaSha256 ?? {}).length || !state.alarms?.length) {
    throw new Error('Installed-upgrade requires a filled schema-88 journal, linked milestones, side effects, media and alarms');
  }
  if (!isDeepStrictEqual(state.integrity, [{ integrity_check: 'ok' }]) || state.foreignKeys?.length !== 0) {
    throw new Error('Installed-upgrade baseline is not healthy');
  }
}

/** The expected version is explicit: a migration changes it, a restored copy must not.
 * @param {UpgradeState} before
 * @param {UpgradeState} after
 * @param {number} expectedVersion
 * @param {Set<string>} [dropped] tables the migrations drop on purpose; one of them
 * absent after the upgrade is expected, any other missing table is a loss
 */
export function compareUpgradeState(before, after, expectedVersion, dropped = new Set()) {
  /** @type {string[]} */
  const differences = [];
  /** @type {{name: string, before: unknown, after: unknown, expected: unknown, expectedBefore?: number | null, reason?: string}[]} */
  const rows = [];
  /** @param {string} name @param {unknown} oldValue @param {unknown} newValue @param {unknown} [expected] */
  const check = (name, oldValue, newValue, expected = oldValue) => {
    rows.push({ name, before: oldValue, after: newValue, expected });
    if (!isDeepStrictEqual(expected, newValue)) differences.push(name);
  };
  check('user_version', before.userVersion, after.userVersion, expectedVersion);
  check('entry_uuids', before.entryUuids, after.entryUuids);
  check('linked_milestones', before.linkedMilestones, after.linkedMilestones);
  /** @type {typeof schema125FixtureCounts} */
  const fixtureCounts = before.userVersion === 88 && expectedVersion === 125 ? schema125FixtureCounts : {};
  for (const table of [...new Set([...Object.keys(before.counts), ...Object.keys(after.counts), ...Object.keys(fixtureCounts)])].sort()) {
    const name = `rows:${table}`;
    if (Object.hasOwn(fixtureCounts, table)) {
      const [expectedBefore, expected, reason] = fixtureCounts[table];
      const oldCount = before.counts[table] ?? null;
      const newCount = after.counts[table] ?? null;
      rows.push({ name, before: oldCount, after: newCount, expectedBefore, expected, reason });
      if (oldCount !== expectedBefore || newCount !== expected) differences.push(name);
    } else if (!dropped.has(table) || table in after.counts) {
      check(name, before.counts[table], after.counts[table]);
    }
  }
  for (const file of [...new Set([...Object.keys(before.mediaSha256), ...Object.keys(after.mediaSha256)])].sort()) {
    check(`media:${file}`, before.mediaSha256[file], after.mediaSha256[file]);
  }
  check('integrity', before.integrity, after.integrity, [{ integrity_check: 'ok' }]);
  check('foreign_keys', before.foreignKeys, after.foreignKeys, []);
  check('alarms', before.alarms, after.alarms);
  return { rows, differences };
}

/** @param {UpgradeState} before @param {UpgradeState} after @param {number} expectedVersion @param {Set<string>} [dropped] */
export function assertUpgradeState(before, after, expectedVersion, dropped = new Set()) {
  const result = compareUpgradeState(before, after, expectedVersion, dropped);
  if (result.differences.length) throw new Error(`Installed-upgrade state differs: ${result.differences.join(', ')}`);
  return result;
}
