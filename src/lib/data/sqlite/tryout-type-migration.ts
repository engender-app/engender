/* Version 126: tryout types the person named themselves.

   A tryout's kind was one of four words from rowValues.ts. A person can
   also name kinds of their own beside them. The four stay words in code; only
   the person's own types get rows here, each with a minted `uuid` and
   nothing like `body_region`'s `key`, because there are no built-in rows
   to seed. `tryout.kind` is unchanged: it was already plain text with no
   CHECK (ADR-0095), and now it holds either a built-in word or the uuid
   of one of these rows, so every tryout a journal at 125 holds keeps its
   kind without moving.

   `hidden` takes a type out of the kind picker while the tryouts filed
   under it keep showing its name. A type is deleted only while no tryout
   names it (tryouts.ts refuses otherwise), and its deletion is recorded
   for an archive Merge the way a custom body region's is. */

import { deletionTrigger } from './deletion-migration.ts';

export const TRYOUT_TYPE_VERSION = 126;

export const TRYOUT_TYPE_TABLE = `
CREATE TABLE tryout_type (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  hidden     INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
${deletionTrigger('tryout_type', 'OLD.uuid')}
`;
