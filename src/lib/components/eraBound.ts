/* How an era sheet's bound is being set, read off the date it holds. The draft keeps only
   a date (or '' for an open bound), so the sheet works out which of its three choices that
   date stands for, and which milestone's row to mark. */

export type BoundMode = 'day' | 'milestone' | 'open';

export interface BoundMilestone {
  id: string;
  epochDay: number;
}

/** The milestone a bound shows as picked: the one the person tapped if it still holds that
    day, else the first on that day, so two milestones on one day never both read as picked. */
export function pickedMilestone<T extends BoundMilestone>(milestones: readonly T[], epochDay: number | null, tapped: string | null): T | null {
  if (epochDay === null) return null;
  return milestones.find((m) => m.id === tapped && m.epochDay === epochDay) ?? milestones.find((m) => m.epochDay === epochDay) ?? null;
}

export function boundMode(milestones: readonly BoundMilestone[], epochDay: number | null): BoundMode {
  if (epochDay === null) return 'open';
  return milestones.some((m) => m.epochDay === epochDay) ? 'milestone' : 'day';
}

/** The milestone a switch to "Milestone" lands on: the one nearest the day already there,
    else the first in the list (the newest). */
export function nearestMilestone<T extends BoundMilestone>(milestones: readonly T[], epochDay: number | null): T | null {
  if (milestones.length === 0) return null;
  if (epochDay === null) return milestones[0];
  return milestones.reduce((a, b) => (Math.abs(b.epochDay - epochDay) < Math.abs(a.epochDay - epochDay) ? b : a));
}
