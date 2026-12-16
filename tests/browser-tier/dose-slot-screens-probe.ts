import { mountScreen, until } from './mount-screen';
import { fixture, today } from './screen-contracts/fixture';
import { publishFixture } from './mount';
import { startOfDayTimestamp } from '#lib/data/epochDay.ts';
import { fmtDay, fmtTime } from '#lib/data/dates.ts';
import { m } from '#lib/paraglide/messages.js';
import { setLocale } from '#lib/paraglide/runtime.js';
import { gapTo, hubRowLine } from '#lib/data/vocabulary/hubLabels.ts';
import { freshOrigin } from './fresh-origin';

publishFixture('dose-slot-screens', async () => {
  await freshOrigin();
  const params = new URLSearchParams(location.search);
  const offset = params.get('dose') === 'today' ? 0 : -1;
  const locale = params.get('locale') === 'pl' ? 'pl' : 'en';
  await setLocale(locale, { reload: false });
  const f = await fixture('dose-slot-readers', 1);
  f.preferences = { ...f.preferences, language: locale,
    theme: params.get('theme') === 'light' ? 'light' : 'dark',
    palette: params.get('palette') ?? 'trans', disguise: params.has('disguise'), pinnedRows: ['care'],
    surfaceOverrides: {} };
  const episodeId = await f.journal.regimen.upsertEpisode({ drug: 'Weekly patch proof', ester: null,
    dose: 100, doseUnit: 'mcg', route: 'patch', interval: 'weekly', startEpochDay: today - 14,
    endEpochDay: null, endReason: null });
  await f.journal.doses.upsertSchedule({ episodeId, recurrence: { kind: 'everyNDays', everyNDays: 7 },
    dosesPerDay: 1, doseAmounts: [{ dose: 100, doseUnit: 'mcg' }], autoLogFromEpochDay: null });
  await f.journal.doses.upsertDose({ timestamp: startOfDayTimestamp(today + offset) + 12 * 3600000,
    route: 'patch', dose: 100, doseUnit: 'mcg', applicationSite: 'abdomen' });
  const next = today + 7;
  const date = fmtDay(next, { weekday: 'long', day: 'numeric', month: 'long' });
  /* Care's block says the day short, with its gap (care/+page.svelte's doseWhen). */
  const careWhen = m.care_dose_when({ day: fmtDay(next, { weekday: 'short', day: 'numeric', month: 'short' }), gap: m.care_gap_in({ gap: gapTo(next, today) }) });
  const rowText = hubRowLine('care', { kind: 'next', epochDay: next,
    what: { area: 'dose', runOutEpochDay: null } }, today, Date.now());
  const results: { route: string; text: string }[] = [];
  for (const route of ['/', '/care', '/more']) {
    const screen = await mountScreen(route, f);
    try {
      const selector = route === '/' ? '[data-pinned-row="care"]'
        : route === '/care' ? '[data-care-regimen-days]' : '[data-list-row="care"]';
      const expected = route === '/care' ? [m.care_mark_next_dose(), careWhen] : [rowText];
      const row = await until(() => {
        const row = screen.target.querySelector(selector);
        return expected.every((part) => row?.textContent?.includes(part)) ? row : null;
      }, `${route} next uncovered slot`);
      results.push({ route, text: row.textContent! });
      if (route === '/') {
        /* The covered slot prompts no dose today. Covered from yesterday, the panel names the
           next uncovered one; logged today, it stays in the today row and says when, for the
           rest of the day. */
        const panelLine = offset === 0
          ? m.tile_dose_logged_today({ time: fmtTime(startOfDayTimestamp(today) + 12 * 3600000) })
          : m.tile_dose_next({ date });
        await until(() => screen.target.querySelector('[data-dose-panel-tile]')?.textContent?.includes(panelLine), 'dose panel line for the covered slot');
      }
      if (params.get('view') === route) {
        (window as unknown as { doseSlotView: typeof screen }).doseSlotView = screen;
        return { results, today, next, offset, locale };
      }
    } finally {
      if (params.get('view') !== route) await screen.remove();
    }
  }
  return { results, today, next, offset, locale };
});
