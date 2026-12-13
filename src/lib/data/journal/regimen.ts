/* The regimen episode area. Greenfield: uuid-only identity (ADR-0002) - a regimen episode
   has no built-in counterpart to key by, unlike tags or gender dimensions. Episodes are
   never deleted: every entry, photo, measurement and lab result attributed to one by
   timestamp (regimenEpisode.ts) must keep resolving to it.

   A mistaken or duplicate episode is put away instead: `setEpisodeHidden` is the only such
   write, and `getEpisodes` is the one read every surface draws the history from, so leaving
   a hidden row out there takes it out of Care, the curve, dose attribution and the
   clinician summary at once. The regimen screen asks `getHiddenEpisodes` for the way back. */

import { inferDrugClass, toDrugClass } from '../drugClass';
import { isNonNegativeDoseAmount } from '../doseSchedule';
import { assertSpanOrdered } from '../span';
import type { SqliteDriver } from '../sqlite/driver';
import type { DrugClass, EpisodeEndReason, RegimenEpisode } from '../types';
import { assertChanged, bool, mintUuid, now } from './support';
import { makeRemindersArea } from './reminders';
import { syncDoseReminders } from './doseReminders';
import { writeSchedule } from './scheduleWrite';
import { reminderTimesOf } from '../doseReminders';
import { doseAutoSource } from '../autoSource';
import { todayEpochDay } from '../epochDay';

/** `drugClass` is optional on the way in: a new
    episode without one starts as whatever its drug infers to, and an update
    without one keeps the class already stored, so no writer that predates
    the field can reset a class the person chose. */
type RegimenEpisodeInput = Omit<RegimenEpisode, 'id' | 'drugClass'> & { id?: string; drugClass?: DrugClass };

/** A dose change: the running episode `fromEpisodeId` ends the day before
    `episode.startEpochDay`, and `episode` opens on that day. */
export interface DoseChangeInput {
  fromEpisodeId: string;
  episode: Omit<RegimenEpisodeInput, 'id'>;
}

export interface RegimenArea {
  /** Ordered by start day, ties broken by insertion order - the order
      hrtAnchor (personalEffectWindow.ts) requires. Hidden episodes are left
      out. */
  getEpisodes(): Promise<RegimenEpisode[]>;
  /** Only the hidden ones, in the same order: what the regimen screen
      offers to show again. */
  getHiddenEpisodes(): Promise<RegimenEpisode[]>;
  /** Whether any episode is stored and not hidden, running or ended. One
      `EXISTS`, for the surface that only asks whether a regimen was ever
      started (Home's Getting started row). */
  hasAny(): Promise<boolean>;
  /** Returns the episode's id. Updating an unknown id throws. Carries
      `endEpochDay` through like any other field - a straight edit of an
      episode's dated range, not the "end this episode" action below - and
      `endReason` the same way, except that a null `endEpochDay` forces it
      back to null regardless of what is passed: a reason with
      no end day is meaningless, so reopening an episode this way drops
      whatever reason it carried. */
  upsertEpisode(input: RegimenEpisodeInput): Promise<string>;
  /** Sets an episode's explicit end day - the "end this
      episode" action, independent of any other episode starting. Updating
      an unknown id throws. `endReason` is optional and defaults to null:
ending an episode with no reason chosen stays valid. */
  endEpisode(id: string, endEpochDay: number, endReason?: EpisodeEndReason | null): Promise<void>;
  /** Changes a running episode's dose from a chosen day, in one write: the episode ends the
      day before, with no reason, and a new one opens on the day carrying `input.episode`.
      The new episode takes the old one's schedule (an amount equal to the old dose becomes
      the new dose, auto-logging resumes no earlier than the chosen day) and its reminders'
      times. The two meet with no gap or overlap, so the chosen day must come after the old
      episode's first day and be no later than today. An episode with an end day, an unknown
      one or a hidden one throws and writes nothing.
      Doses the old schedule auto-logged on or after the chosen day keep their amount and move
      to the new episode's slots. Returns the new episode's id. Pauses stay with the episode
      they were made on. */
  changeDose(input: DoseChangeInput): Promise<string>;
  /** Puts an episode away, or brings it back. Hiding an unknown id throws. */
  setEpisodeHidden(id: string, hidden: boolean): Promise<void>;
}

type EpisodeRow = {
  uuid: string;
  drug: string;
  drug_class: string;
  ester: string | null;
  dose: number;
  dose_unit: string;
  route: string;
  interval: string;
  start_epoch_day: number;
  end_epoch_day: number | null;
  end_reason: string | null;
};

const toEpisode = (row: EpisodeRow): RegimenEpisode => ({
  id: row.uuid,
  drug: row.drug,
  drugClass: toDrugClass(row.drug_class),
  ester: row.ester,
  dose: row.dose,
  doseUnit: row.dose_unit,
  route: row.route,
  interval: row.interval,
  startEpochDay: row.start_epoch_day,
  endEpochDay: row.end_epoch_day,
  endReason: row.end_reason as EpisodeEndReason | null
});

async function insertEpisode(driver: SqliteDriver, input: RegimenEpisodeInput): Promise<string> {
  const endReason = input.endEpochDay === null ? null : input.endReason;
  const uuid = mintUuid();
  await driver.run(
    `INSERT INTO regimen_episode (uuid, drug, drug_class, ester, dose, dose_unit, route, interval, start_epoch_day, end_epoch_day, end_reason, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuid,
      input.drug,
      input.drugClass ?? inferDrugClass(input.drug),
      input.ester,
      input.dose,
      input.doseUnit,
      input.route,
      input.interval,
      input.startEpochDay,
      input.endEpochDay,
      endReason,
      now()
    ]
  );
  return uuid;
}

/** The old episode's schedule and reminder times, written for the episode that follows it. */
async function carrySchedule(
  driver: SqliteDriver,
  from: { uuid: string; dose: number; doseUnit: string },
  toId: string,
  next: RegimenEpisodeInput
) {
  const [row] = await driver.query<{
    id: number;
    recurrence_kind: string;
    every_n_days: number | null;
    doses_per_day: number;
    auto_log_from_epoch_day: number | null;
  }>(
    `SELECT s.id, s.recurrence_kind, s.every_n_days, s.doses_per_day, s.auto_log_from_epoch_day
       FROM dose_schedule s JOIN regimen_episode e ON e.id = s.episode_id WHERE e.uuid = ?`,
    [from.uuid]
  );
  if (!row) return;
  const [weekdays, amounts, reminders] = await Promise.all([
    driver.query<{ weekday: number }>('SELECT weekday FROM dose_schedule_weekday WHERE schedule_id = ? ORDER BY weekday', [row.id]),
    driver.query<{ dose: number; dose_unit: string }>(
      'SELECT dose, dose_unit FROM dose_schedule_dose_amount WHERE schedule_id = ? ORDER BY position',
      [row.id]
    ),
    makeRemindersArea(driver).getReminders()
  ]);
  await writeSchedule(driver, {
    episodeId: toId,
    recurrence:
      row.recurrence_kind === 'weekdays'
        ? { kind: 'weekdays', weekdays: weekdays.map((w) => w.weekday) }
        : { kind: 'everyNDays', everyNDays: row.every_n_days as number },
    dosesPerDay: row.doses_per_day,
    doseAmounts: amounts.length
      ? amounts.map((a) =>
          a.dose === from.dose && a.dose_unit === from.doseUnit
            ? { dose: next.dose, doseUnit: next.doseUnit }
            : { dose: a.dose, doseUnit: a.dose_unit }
        )
      : null,
    autoLogFromEpochDay:
      row.auto_log_from_epoch_day === null ? null : Math.max(row.auto_log_from_epoch_day, next.startEpochDay),
    reminderTimes: reminderTimesOf(reminders.filter((r) => r.autoSource === doseAutoSource(from.uuid)))
  });
}

export function makeRegimenArea(driver: SqliteDriver): RegimenArea {
  const episodesWhere = async (hidden: boolean): Promise<RegimenEpisode[]> => {
    const rows = await driver.query<EpisodeRow>(
      `SELECT uuid, drug, drug_class, ester, dose, dose_unit, route, interval, start_epoch_day, end_epoch_day, end_reason
       FROM regimen_episode WHERE hidden = ? ORDER BY start_epoch_day, id`,
      [hidden ? 1 : 0]
    );
    return rows.map(toEpisode);
  };

  return {
    getEpisodes: () => episodesWhere(false),

    getHiddenEpisodes: () => episodesWhere(true),

    async hasAny() {
      const rows = await driver.query<{ found: number }>(
        'SELECT EXISTS(SELECT 1 FROM regimen_episode WHERE hidden = 0) AS found'
      );
      return bool(rows[0].found);
    },

    async upsertEpisode(input) {
      assertSpanOrdered(input);
      if (!isNonNegativeDoseAmount(input.dose)) throw new RangeError('dose amount must be finite and not negative');
      // A reason with no end day is meaningless, so this is
      // the one place the invariant is enforced regardless of what a
      // caller passes - the same reason endEpisode below never trusts a
      // caller to have cleared it either.
      const endReason = input.endEpochDay === null ? null : input.endReason;
      /* The episode and its schedule's reminders in one transaction: a drug
         renamed, a start moved or an end day typed in all change what those
         reminders say. */
      return driver.transaction(async (driver) => {
        if (input.id) {
          const result = await driver.run(
            `UPDATE regimen_episode
               SET drug = ?, drug_class = COALESCE(?, drug_class), ester = ?, dose = ?, dose_unit = ?, route = ?, interval = ?, start_epoch_day = ?,
                   end_epoch_day = ?, end_reason = ?, updated_at = ?
             WHERE uuid = ?`,
            [
              input.drug,
              input.drugClass ?? null,
              input.ester,
              input.dose,
              input.doseUnit,
              input.route,
              input.interval,
              input.startEpochDay,
              input.endEpochDay,
              endReason,
              now(),
              input.id
            ]
          );
          assertChanged(result, `regimen episode: ${input.id}`);
          await syncDoseReminders(driver, todayEpochDay());
          return input.id;
        }
        return insertEpisode(driver, input);
      });
    },

    async changeDose({ fromEpisodeId, episode }) {
      const day = episode.startEpochDay;
      if (!isNonNegativeDoseAmount(episode.dose)) throw new RangeError('dose amount must be finite and not negative');
      assertSpanOrdered(episode);
      return driver.transaction(async (driver) => {
        const [old] = await driver.query<{ uuid: string; dose: number; dose_unit: string; start_epoch_day: number; end_epoch_day: number | null }>(
          'SELECT uuid, dose, dose_unit, start_epoch_day, end_epoch_day FROM regimen_episode WHERE uuid = ? AND hidden = 0',
          [fromEpisodeId]
        );
        if (!old) throw new Error(`unknown regimen episode: ${fromEpisodeId}`);
        if (day <= old.start_epoch_day) throw new RangeError('a dose change needs a day after the episode began');
        if (day > todayEpochDay()) throw new RangeError('a dose change cannot start in the future');
        if (old.end_epoch_day !== null) throw new RangeError('only a running episode, with no end day, can be changed');
        await driver.run(
          'UPDATE regimen_episode SET end_epoch_day = ?, end_reason = NULL, updated_at = ? WHERE uuid = ?',
          [day - 1, now(), fromEpisodeId]
        );
        const id = await insertEpisode(driver, episode);
        await carrySchedule(driver, { uuid: old.uuid, dose: old.dose, doseUnit: old.dose_unit }, id, episode);
        /* Doses the old schedule already auto-logged from the chosen day on keep the amount they
           were logged at; only their slot moves to the new episode, so its schedule sees those
           days as filled and writes no second dose. */
        await driver.run(
          'UPDATE dose_event SET auto_log_episode_uuid = ? WHERE auto_log_episode_uuid = ? AND auto_log_epoch_day >= ?',
          [id, old.uuid, day]
        );
        await syncDoseReminders(driver, todayEpochDay());
        return id;
      });
    },

    async endEpisode(id, endEpochDay, endReason = null) {
      await driver.transaction(async (driver) => {
        const [episode] = await driver.query<{ start_epoch_day: number }>(
          'SELECT start_epoch_day FROM regimen_episode WHERE uuid = ?', [id]
        );
        if (!episode) throw new Error(`unknown regimen episode: ${id}`);
        assertSpanOrdered({ startEpochDay: episode.start_epoch_day, endEpochDay });
        const result = await driver.run(
          'UPDATE regimen_episode SET end_epoch_day = ?, end_reason = ?, updated_at = ? WHERE uuid = ?',
          [endEpochDay, endReason, now(), id]
        );
        assertChanged(result, `regimen episode: ${id}`);
        await syncDoseReminders(driver, todayEpochDay());
      });
    },

    /* Hiding takes the schedule's reminders with it. Showing
       the episode again does not bring them back: their times went with
       them, and the schedule's own switch is the way back. */
    async setEpisodeHidden(id, hidden) {
      await driver.transaction(async (driver) => {
        const result = await driver.run('UPDATE regimen_episode SET hidden = ?, updated_at = ? WHERE uuid = ?', [
          hidden ? 1 : 0,
          now(),
          id
        ]);
        assertChanged(result, `regimen episode: ${id}`);
        await syncDoseReminders(driver, todayEpochDay());
      });
    }
  };
}
