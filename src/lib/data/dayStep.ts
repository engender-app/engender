/* Where the day screen's previous and next controls lead. Calendar days, not
   days with records: a week of nothing is part of what reading back shows, and
   the date in the title always says which day is open. Back stops on the first
   entry day, since nothing was written before it. Forward stops at today
   unless the day after has something expected on it (a scheduled dose, a visit
   dated ahead), so the controls never walk into a run of empty future days. */

export interface DayStepFacts {
  epochDay: number;
  today: number;
  /** The journal's first entry day, null while unread or with no entries. */
  firstEpochDay: number | null;
  /** Whether `epochDay + 1` carries a mark or a record. Read only from today on. */
  nextHasSomething: boolean;
}

export function dayStepTargets(facts: DayStepFacts): { previous: number | null; next: number | null } {
  const { epochDay, today, firstEpochDay, nextHasSomething } = facts;
  return {
    previous: firstEpochDay !== null && epochDay > firstEpochDay ? epochDay - 1 : null,
    next: epochDay < today || nextHasSomething ? epochDay + 1 : null
  };
}
