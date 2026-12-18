/* The reads Care's regimen blocks and dose days grid share: which regimens run and in what
   order, each one's last logged dose and next open slot, and how far forward a slot is
   looked for. The rail these once placed on an axis was replaced by the dose days grid
   (doseDays.ts). Copy describes timing without grading it or prescribing an interval. */

import { adherence, expectedSlots, slotToleranceDays, type DoseSlot } from './doseSchedule';
import { pairDoseSchedule } from './journal/doses';
import { epochDayFromTimestamp } from './epochDay';
import { attributeDrug, continuousSince, sameDrug } from './regimenEpisode';
import type { DoseEvent, DosePause, DoseSchedule, RegimenEpisode } from './types';

/** How far forward a next slot is looked for. A hundred and twenty days is a whole quarter
    of runway: a regimen with nothing expected that far out has no next dose to name. */
export const SPINE_FORWARD_DAYS = 120;

/** The most recent dose that actually happened, or null when none did. */
function lastLoggedDose(doses: readonly DoseEvent[]): DoseEvent | null {
  let latest: DoseEvent | null = null;
  for (const dose of doses) {
    if (dose.status === 'skipped') continue;
    if (latest === null || dose.timestamp > latest.timestamp) latest = dose;
  }
  return latest;
}

/** The day of the most recent dose that actually happened, or null when
    none did. A skipped dose is a gap someone recorded rather than a dose,
    the same reading labTiming.ts takes of one. */
/* lastLoggedDoseDay stays exported only for its own test. */
export function lastLoggedDoseDay(doses: readonly DoseEvent[]): number | null {
  const latest = lastLoggedDose(doses);
  return latest ? epochDayFromTimestamp(latest.timestamp) : null;
}

/** The first slot from here to the rail's forward reach with nothing logged
    against it, or null where the rhythm expects nothing that far out.

    `doses` are the active episode's own, attributed the way every other
    screen attributes them (regimenEpisode.ts), and `pauses` its own too:
    both are what `adherence` needs to answer which slots are still open,
    and this asks it the same question the dose log asks, over a window that
    starts today instead of ending there.

    Not a judgement about a dose being due. A slot with nothing in it is a
    slot with nothing in it; expectedAmountOn (doseSchedule.ts) reads the
    same rows the same way for the same reason. */
/* nextExpectedSlot stays exported only for its own test. */
export function nextExpectedSlot(
  schedule: DoseSchedule,
  anchorEpochDay: number,
  doses: readonly DoseEvent[],
  pauses: readonly DosePause[],
  todayEpochDay: number
): DoseSlot | null {
  const slots = expectedSlots(schedule, anchorEpochDay, todayEpochDay, todayEpochDay + SPINE_FORWARD_DAYS);
  return adherence(slots, doses, pauses, slotToleranceDays(schedule), schedule.episodeId).rows.find((row) => row.dose === null)?.slot ?? null;
}

/** Every running episode, in the order Care draws its rows and blocks.

    One row and one block per running drug, one stripe per drug and no drug primary: colour
    here is categorical the way it is everywhere else in this app, which is ADR-0012's line -
    a scale with a better end is the judgement it forbids, and three drugs somebody takes have
    no better end.

    Oldest first by the day the drug's unbroken course began, which is an episode's own start
    day until a dose change opens the next episode of the same drug: that drug keeps its place
    instead of moving to the end. The order exists so rows do not reshuffle under somebody
    between two visits. `history` is every episode, which a course is walked back through. */
export function railEpisodes(
  activeEpisodes: readonly RegimenEpisode[],
  history: readonly RegimenEpisode[] = activeEpisodes
): RegimenEpisode[] {
  const since = new Map(activeEpisodes.map((episode) => [episode.id, continuousSince(history, episode)]));
  return [...activeEpisodes].sort(
    (a, b) => since.get(a.id)! - since.get(b.id)! || a.startEpochDay - b.startEpochDay
  );
}

/** Read the last dose through today by drug so an earlier episode of that drug
    still counts. Read the next slot by episode ID. The dose range includes
    forward reach and tolerance on either side for pairing. */
export function scheduleDoseFacts(
  episode: RegimenEpisode,
  episodes: readonly RegimenEpisode[],
  schedule: DoseSchedule | null,
  doses: readonly DoseEvent[],
  pauses: readonly DosePause[],
  todayEpochDay: number
): { lastDoseEpochDay: number | null; lastDoseId: string | null; nextDoseEpochDay: number | null } {
  const ownDoses = doses.filter((dose) => {
    const { drug } = attributeDrug(episodes, dose);
    return drug !== null && sameDrug(drug, episode.drug);
  });
  const lastDose = lastLoggedDose(ownDoses.filter((dose) => epochDayFromTimestamp(dose.timestamp) <= todayEpochDay));
  const lastDoseEpochDay = lastDose ? epochDayFromTimestamp(lastDose.timestamp) : null;
  const lastDoseId = lastDose?.id ?? null;

  if (!schedule) return { lastDoseEpochDay, lastDoseId, nextDoseEpochDay: null };

  const nextSlot = pairDoseSchedule(episodes, doses, schedule, pauses, todayEpochDay,
    todayEpochDay + SPINE_FORWARD_DAYS).rows.find((row) => row.dose === null)?.slot ?? null;
  return { lastDoseEpochDay, lastDoseId, nextDoseEpochDay: nextSlot?.epochDay ?? null };
}
