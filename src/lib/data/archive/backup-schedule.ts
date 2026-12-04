/* When the next scheduled backup is due, from the last verified one. Shared by Android's
   schedule and the web build's, which differ in where they run, not in when. */

const DAY_MS = 24 * 60 * 60 * 1000;

export function nextDueAt(status: { schedule: 'weekly' | 'monthly'; lastSuccessAt: number | null }): number {
  const span = status.schedule === 'weekly' ? 7 * DAY_MS : 30 * DAY_MS;
  return (status.lastSuccessAt ?? 0) + span;
}
