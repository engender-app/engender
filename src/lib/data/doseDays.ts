/* One running regimen's days around today, for Care's dose days grid: which
   held a logged dose, which had a slot that passed with nothing logged, and
   which holds the next dose. Every regimen gets the same fifteen days, so a
   daily pill and a weekly injection draw the same kind of row.

   Describes timing and never grades it (ADR-0067): a passed slot is a day
   with nothing logged, not a missed or late dose. */

import { pairDoseSchedule } from './journal/doses';
import { epochDayFromTimestamp } from './epochDay';
import { attributeDrug, sameDrug } from './regimenEpisode';
import type { DoseEvent, DosePause, DoseSchedule, RegimenEpisode } from './types';

/** Days either side of today. A week back shows a weekly injection's last
    dose and a daily pill's last week; a week forward holds a weekly next dose. */
export const DOSE_DAYS_REACH = 7;

export type DoseDayKind = 'logged' | 'passed' | 'next' | null;

export interface DoseDays {
  fromEpochDay: number;
  toEpochDay: number;
  /** One per day from `fromEpochDay` to `toEpochDay`. */
  days: { epochDay: number; kind: DoseDayKind }[];
  /** Days in the window whose slot passed with nothing logged, oldest first. */
  passedDays: number[];
}

/** Which kind wins when two land on one day: a dose that was logged is the
    day's fact, then the coming dose, then a slot that passed. */
const RANK: Record<Exclude<DoseDayKind, null>, number> = { logged: 3, next: 2, passed: 1 };

/** `doses` are any doses the read holds; this keeps the ones that are this
    regimen's drug, attributed the way the last-dose read attributes them
    (`scheduleDoseFacts`). `nextDoseEpochDay` is that read's next slot. */
export function doseDays(
  episode: RegimenEpisode,
  episodes: readonly RegimenEpisode[],
  schedule: DoseSchedule | null,
  doses: readonly DoseEvent[],
  pauses: readonly DosePause[],
  todayEpochDay: number,
  nextDoseEpochDay: number | null
): DoseDays {
  const fromEpochDay = todayEpochDay - DOSE_DAYS_REACH;
  const toEpochDay = todayEpochDay + DOSE_DAYS_REACH;
  const kindOf = new Map<number, Exclude<DoseDayKind, null>>();
  const mark = (epochDay: number, kind: Exclude<DoseDayKind, null>) => {
    if (epochDay < fromEpochDay || epochDay > toEpochDay) return;
    const was = kindOf.get(epochDay);
    if (!was || RANK[kind] > RANK[was]) kindOf.set(epochDay, kind);
  };

  for (const dose of doses) {
    if (dose.status === 'skipped') continue;
    const day = epochDayFromTimestamp(dose.timestamp);
    if (day > todayEpochDay) continue;
    const { drug } = attributeDrug(episodes, dose);
    if (drug !== null && sameDrug(drug, episode.drug)) mark(day, 'logged');
  }

  if (schedule) {
    /* Paired as the Schedule tab and the last-dose read pair them, so a dose
       logged a day off its slot fills that slot rather than leaving it passed. */
    const from = Math.max(fromEpochDay, episode.startEpochDay);
    for (const row of pairDoseSchedule(episodes, doses, schedule, pauses, from, todayEpochDay - 1).rows) {
      if (row.dose === null) mark(row.slot.epochDay, 'passed');
    }
  }
  if (nextDoseEpochDay !== null) mark(nextDoseEpochDay, 'next');

  const days: DoseDays['days'] = [];
  for (let epochDay = fromEpochDay; epochDay <= toEpochDay; epochDay++) days.push({ epochDay, kind: kindOf.get(epochDay) ?? null });
  return {
    fromEpochDay,
    toEpochDay,
    days,
    passedDays: days.filter((day) => day.kind === 'passed').map((day) => day.epochDay)
  };
}
