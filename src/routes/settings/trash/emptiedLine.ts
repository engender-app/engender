import { m } from '#lib/paraglide/messages.js';

/** What Empty Trash says it did. Nothing taken means every entry it counted was restored
    (or already gone) before the confirmation landed, and the line says that rather than
    counting zero. */
export function emptiedLine(taken: number): string {
  return taken === 0 ? m.trash_nothing_left() : m.trash_emptied({ count: taken });
}
