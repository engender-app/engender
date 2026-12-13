/* Writing one episode's schedule: the rhythm, its weekdays and amounts, and the reminders
   it stands for. Shared by the schedule editor's save and by a dose change, which writes
   the same schedule for the episode it opens. Never opens a transaction of its own; the
   caller holds one (transactor.ts refuses to nest). */

import { MAX_DOSES_PER_DAY, isExpectedDosesPerDay, isNonNegativeDoseAmount } from '../doseSchedule';
import { todayEpochDay } from '../epochDay';
import type { SqliteDriver } from '../sqlite/driver';
import type { DoseScheduleAmount, DoseScheduleRecurrence } from '../types';
import { mintUuid, now } from './support';
import { syncDoseReminders } from './doseReminders';

export interface DoseScheduleInput {
  episodeId: string;
  recurrence: DoseScheduleRecurrence;
  dosesPerDay: number;
  doseAmounts: DoseScheduleAmount[] | null;
  /** The day auto-logging went on, or null for off (types.ts). Required
      rather than optional, so the schedule editor's save carries the switch
      the same way it carries every other field - an omitted flag that
      silently turned the instruction off would be the worst of the two
      directions to get wrong. */
  autoLogFromEpochDay: number | null;
  /** The times the schedule's reminders ring at (doseReminders.ts): a list, empty or null
      for no reminders. Left out, the reminders keep the times they have and only follow the
      new rhythm, which is what a save that is about something else (the auto-log switch, a
      fixture) should do. */
  reminderTimes?: readonly string[] | null;
}

/** An upsert on the episode, not on a schedule id: the caller is saying "this episode's
    rhythm is X", and which row happens to hold that is not something a screen should have
    to track.

    Weekdays and dose amounts are replaced wholesale - delete then reinsert - rather than
    diffed, the same "an update replaces it" reasoning the schedule row itself already gets:
    a form save always carries the full set, never a single amount or weekday to patch. */
export async function writeSchedule(driver: SqliteDriver, input: DoseScheduleInput): Promise<string> {
  if (!isExpectedDosesPerDay(input.dosesPerDay)) {
    throw new Error(`a schedule holds 1 to ${MAX_DOSES_PER_DAY} doses a day`);
  }
  if (input.doseAmounts?.some((amount) => !isNonNegativeDoseAmount(amount.dose))) {
    throw new RangeError('dose amount must be finite and not negative');
  }
  const episodes = await driver.query<{ id: number }>('SELECT id FROM regimen_episode WHERE uuid = ?', [input.episodeId]);
  if (episodes.length === 0) throw new Error(`unknown regimen episode: ${input.episodeId}`);
  const episodeId = episodes[0].id;
  const existing = await driver.query<{ id: number; uuid: string }>(
    'SELECT id, uuid FROM dose_schedule WHERE episode_id = ?',
    [episodeId]
  );
  const everyNDays = input.recurrence.kind === 'everyNDays' ? input.recurrence.everyNDays : null;

  let scheduleRowId: number;
  let uuid: string;
  if (existing.length > 0) {
    await driver.run(
      `UPDATE dose_schedule SET recurrence_kind = ?, every_n_days = ?, doses_per_day = ?,
              auto_log_from_epoch_day = ?, updated_at = ?
        WHERE episode_id = ?`,
      [input.recurrence.kind, everyNDays, input.dosesPerDay, input.autoLogFromEpochDay, now(), episodeId]
    );
    scheduleRowId = existing[0].id;
    uuid = existing[0].uuid;
  } else {
    uuid = mintUuid();
    const result = await driver.run(
      `INSERT INTO dose_schedule (uuid, episode_id, recurrence_kind, every_n_days, doses_per_day,
                                  auto_log_from_epoch_day, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [uuid, episodeId, input.recurrence.kind, everyNDays, input.dosesPerDay, input.autoLogFromEpochDay, now()]
    );
    scheduleRowId = result.lastInsertRowid;
  }

  await driver.run('DELETE FROM dose_schedule_weekday WHERE schedule_id = ?', [scheduleRowId]);
  if (input.recurrence.kind === 'weekdays') {
    for (const weekday of input.recurrence.weekdays) {
      await driver.run('INSERT INTO dose_schedule_weekday (schedule_id, weekday) VALUES (?, ?)', [scheduleRowId, weekday]);
    }
  }

  await driver.run('DELETE FROM dose_schedule_dose_amount WHERE schedule_id = ?', [scheduleRowId]);
  if (input.doseAmounts) {
    for (const [position, amount] of input.doseAmounts.entries()) {
      await driver.run(
        'INSERT INTO dose_schedule_dose_amount (schedule_id, position, dose, dose_unit) VALUES (?, ?, ?, ?)',
        [scheduleRowId, position, amount.dose, amount.doseUnit]
      );
    }
  }

  await syncDoseReminders(
    driver,
    todayEpochDay(),
    input.reminderTimes === undefined ? undefined : { episodeId: input.episodeId, times: input.reminderTimes ?? [] }
  );
  return uuid;
}
