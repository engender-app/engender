import { railEpisodes, scheduleDoseFacts, SPINE_FORWARD_DAYS } from './careSpine';
import { startOfDayTimestamp } from './epochDay';
import { cumulativeDoseTotals } from './exposureCounters';
import type { Journal } from './journal/journal';
import { activeEpisodesAt, continuousSince, sameDrug } from './regimenEpisode';
import { depletingStocks } from './stockProjection';
import type { DoseEvent } from './types';
import { doseDays } from './doseDays';

export const CARE_DOSE_TOTAL_WINDOW_DAYS = 90;

/** One result for Care's medication readings. Start every journal call before
    awaiting so liveQuery observes every dependency on its first run. */
export async function readCare(
  journal: Pick<Journal, 'doses' | 'regimen' | 'stock' | 'labs'>,
  today: number
) {
  const [recentDoses, episodes, schedules, pauses, stock, latestLab] = await Promise.all([
    /* The totals window's doses, not the whole log.
       Every lane asks for its last logged dose and doses that cover forward
       slots. The pairing window includes tolerance; the last-dose fact
       remains capped to today. The whole log was 593 KB of the 611 KB this read
       moved across the Android bridge on the decade fixture. A lane whose
       last dose is older than the window reads the rest below. */
    journal.doses.getDosesForSlots(today - CARE_DOSE_TOTAL_WINDOW_DAYS + 1, today + SPINE_FORWARD_DAYS),
    journal.regimen.getEpisodes(),
    journal.doses.getSchedules(),
    journal.doses.getPauses(),
    journal.stock.getProjections(today),
    journal.labs.getLatestResult()
  ]);
  // Slot reads include the totals window, plus tolerance and future doses.
  // The shared fold scopes those rows to the totals window before attribution.
  const { totals } = cumulativeDoseTotals(recentDoses, episodes, today - CARE_DOSE_TOTAL_WINDOW_DAYS + 1, today);
  const depleting = depletingStocks(stock, today, SPINE_FORWARD_DAYS);
  const running = railEpisodes(activeEpisodesAt(episodes, startOfDayTimestamp(today)), episodes);
  const factsOver = (doses: readonly DoseEvent[]) =>
    running.map((episode) =>
      scheduleDoseFacts(
        episode, episodes,
        schedules.find((schedule) => schedule.episodeId === episode.id) ?? null,
        doses, pauses.filter((pause) => pause.episodeId === episode.id), today
      )
    );
  let facts = factsOver(recentDoses);
  let readDoses: readonly DoseEvent[] = recentDoses;
  /* The last dose may precede the window: a drug not logged in 90 days, or
     a journal picked back up. Only then is the older log read, and the facts
     recomputed over all of it, so the answer is the one the whole log gives.
     The dose table is already one this read observes, through the read
     above, so liveQuery's dependencies do not change with the branch.
     A lane with nothing ever logged - a regimen started today - also takes
     this branch, on every mount until its first dose, and pays what every
     mount paid before this change; a narrower per-drug read would need
     attribution in SQL for doses naming no drug, which is not worth it for
     a state that lasts until the first dose is logged. */
  if (facts.some((fact) => fact.lastDoseEpochDay === null)) {
    const older = await journal.doses.getDoses(0, today - CARE_DOSE_TOTAL_WINDOW_DAYS);
    readDoses = [...older, ...recentDoses];
    facts = factsOver(readDoses);
  }
  const lanes = running.map((episode, i) => ({
    episode,
    takingSinceEpochDay: continuousSince(episodes, episode),
    ...facts[i],
    runOut: depleting.find((row) => sameDrug(row.entry.drug, episode.drug)) ?? null,
    doseTotals: totals.filter((total) => sameDrug(total.drug, episode.drug)),
    days: doseDays(
      episode, episodes, schedules.find((schedule) => schedule.episodeId === episode.id) ?? null,
      readDoses, pauses.filter((pause) => pause.episodeId === episode.id), today, facts[i].nextDoseEpochDay,
      facts[i].lastDoseEpochDay
    )
  }));
  return {
    lanes,
    latestLab,
    stock,
    stockExcludedDoses: stock.reduce((total, row) => total + row.projection.excludedDoses, 0)
  };
}
