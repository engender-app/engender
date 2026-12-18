/* Version 126: a tryout can be of a type the person named themselves
   (tryout-type-migration.ts). */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { runMigrations } from './migration-runner.ts';
import { migrations } from './migrations.ts';
import { TRYOUT_TYPE_VERSION } from './tryout-type-migration.ts';
import { noopFileOps } from './test-support/migrated-db.ts';
import { makeNodeSqliteDb } from './test-support/node-sqlite-driver.ts';

const rows = (db: ReturnType<typeof makeNodeSqliteDb>, sql: string) =>
  db.raw.prepare(sql).all().map((row) => ({ ...(row as object) }));

test('version 126 adds tryout_type and leaves the tryouts of a journal at 125 as they were', async () => {
  const db = makeNodeSqliteDb();
  await runMigrations(db, noopFileOps(), migrations.filter((m) => m.version < TRYOUT_TYPE_VERSION));
  db.raw.exec(
    "INSERT INTO tryout (uuid, kind, label, start_epoch_day, updated_at) VALUES ('t1', 'style', 'Skirts', 10, 2)"
  );

  await runMigrations(db, noopFileOps(), migrations.filter((m) => m.version <= TRYOUT_TYPE_VERSION));

  assert.equal(db.getUserVersion(), TRYOUT_TYPE_VERSION);
  assert.deepEqual(rows(db, 'SELECT uuid, kind FROM tryout'), [{ uuid: 't1', kind: 'style' }]);
  assert.deepEqual(rows(db, 'SELECT * FROM tryout_type'), []);
});

test('a deleted tryout type is recorded for an archive Merge under its uuid', async () => {
  const db = makeNodeSqliteDb();
  await runMigrations(db, noopFileOps(), migrations.filter((m) => m.version <= TRYOUT_TYPE_VERSION));
  db.raw.exec(`
    INSERT INTO tryout_type (uuid, name, updated_at) VALUES ('y1', 'Voice', 1);
    DELETE FROM tryout_type WHERE uuid = 'y1';
  `);
  assert.deepEqual(rows(db, "SELECT tbl, row_key FROM deletion WHERE tbl = 'tryout_type'"), [
    { tbl: 'tryout_type', row_key: 'y1' }
  ]);
});

test('the migration list carries 126 as a literal, the same number the module exports', () => {
  /* migrations.ts writes the number as a literal so release-schema.mjs can read it. */
  assert.equal(TRYOUT_TYPE_VERSION, 126);
  assert.ok(migrations.some((m) => m.version === 126));
});
