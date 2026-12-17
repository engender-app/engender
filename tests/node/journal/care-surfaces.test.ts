import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const care = readFileSync(root + 'src/routes/care/+page.svelte', 'utf8');

/* One grid row and one block per running drug. Greps for the same reason the block above
   is: every one of these is a fact about which branch a piece of the template sits in, not
   a function with an answer to call. The arithmetic itself is tested where it lives
   (src/lib/data/doseDays.test.ts, src/lib/data/careSpine.test.ts). */
describe('the dose days grid draws one row per running regimen', () => {
  it('draws every running episode, in railEpisodes order, with the block’s own stripe', () => {
    expect(care).toContain('careQuery.value?.lanes ?? []');
    expect(care).toContain('.map((lane, role) => ({ id: lane.episode.id, drug: lane.episode.drug, days: lane.days, role }))');
    expect(care).toContain('<DoseDaysGrid rows={doseRows} {today} href={doseDayHref} />');
  });

  it('has no "Other regimens" heading left to put a drug under', () => {
    expect(care).not.toContain('care_group_other_regimens');
    expect(care).not.toContain('otherScheduleRows');
    expect(care).not.toContain('chooseRailEpisode');
    expect(care).not.toContain('m.care_regimen_several()');
  });

  it('has no rail left: no axis, no captions, no lane jump', () => {
    expect(care).not.toContain('careSpine(');
    expect(care).not.toContain('class="care-guide"');
    expect(care).not.toContain('data-care-lane-jump');
  });

  it('says each block’s last and next dose once, as links to that dose and to logging one', () => {
    expect(care).toContain('href={lastDoseHref(lane.episode.id, lane.lastDoseEpochDay, lane.lastDoseId)}');
    expect(care).toContain('data-care-next-dose href={logHref(lane.episode.id)}');
    expect(care).toContain('id={blockAnchor(lane.episode.id)}');
  });

  it('names days that passed with nothing logged, and opens the Schedule tab on them', () => {
    expect(care).toContain('{#if lane.days.passedDays.length > 0}');
    expect(care).toContain('href={passedHref(lane.episode.id, lane.days.passedDays[0])}');
  });

  it('reads one lane once, so a lane and its block cannot state two different days', () => {
    expect(care).toContain('let lanes = $derived(');
    expect(care).toContain('liveQuery((j) => readCare(j, today))');
    expect(care).toContain('<ReadGate read={careRead}');
  });

  it('gives every block a Log button that opens the dose sheet on that block’s own drug', () => {
    expect(care).toContain("const logHref = (episodeId: string) => `/care/doses?add=1&episode=${encodeURIComponent(episodeId)}`;");
    expect(care).toContain('data-care-log={lane.episode.drug}');
  });

  /* A medication's own header opens its episode's editor over Care rather than sending the
     reader to the regimen list to tap it a second time. The full screen stays one link away
     inside it. */
  it('opens the regimen editor sheet in place from a block, with the whole list still reachable', () => {
    expect(care).toContain('onclick={() => regimenSheet.open(lane.episode)}');
    expect(care).toContain('<RegimenEditorSheet bind:this={regimenSheet} allEpisodesLink />');
    expect(care).not.toContain('<a class="care-regimen" href="/care/regimen"');
  });
});

describe('every row on Care states a current value', () => {
  /* The screen's own complaint, from the whole-app audit: four of six rows
     were a title and a chevron. A row here without a `subtitle` is that
     again, so the check is structural rather than a list of the rows that
     happen to exist today. */
  const labsStockCard = care.slice(
    care.indexOf('<SectionHeading text={m.care_group_labs_stock()} />'),
    care.indexOf('<!-- What came of all of it')
  );
  const rows = labsStockCard.split('<ListRow').slice(1);

  it('finds the rows to check at all', () => {
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  for (const row of rows) {
    const key = /key="([^"]+)"/.exec(row)?.[1] ?? row.slice(0, 40);
    it(`the ${key} row carries a reading`, () => {
      expect(row.slice(0, row.indexOf('/>'))).toContain('subtitle');
    });
  }

  it('states the summary row off the summary screen’s own two modules', () => {
    expect(care).toContain('ongoingWindowRange(today, 90)');
    expect(care).toContain('CLINICIAN_SUMMARY_SECTION_KEYS.length');
  });

  it('keeps the stock row for what no lane already names', () => {
    expect(care).toContain('let unlanedStock = $derived(');
    expect(care).toContain('sameDrug(lane.episode.drug, row.entry.drug)');
  });
});
