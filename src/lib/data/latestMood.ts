/* The mood Today rings once something is logged today: the latest of the day's entries that
   carries one, when it was logged, and which entry that is, so the line that says when can open it.
   Rune-free so the node tier can hold the rule. */

export type LoggedMood = { mood: number; timestamp: number; id: number };

export function latestMood(entries: readonly { id: number; mood: number | null; timestamp: number }[]): LoggedMood | null {
  let latest: LoggedMood | null = null;
  for (const { id, mood, timestamp } of entries) {
    if (mood == null) continue;
    if (!latest || timestamp > latest.timestamp) latest = { mood, timestamp, id };
  }
  return latest;
}
