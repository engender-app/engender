/* Hit-test a crowded journal at 390px and 195px (200% zoom). Care's
   last dose, next dose and nothing-logged links have 48px targets
   without overlap, and its dose days grid takes no tap. Look back's rail
   draws eras and regimen bands, each band taking its own taps, and
   milestones and surgery days as notches a tap names without moving the
   span; the list gives exact dates, selects and marks the same span, and
   stays bounded at forty-odd episodes. Range handles still move.

   node tests/timeline-fact-selection.mjs
   Included in the browser tier. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium, settlePage } from './browser-harness.mjs';

const PHONE = { width: 390, height: 844 };
const DISPLAY_MATRIX = [
  [PHONE, 'light'],
  [PHONE, 'dark'],
  [{ width: 1280, height: 900 }, 'light'],
  [{ width: 1280, height: 900 }, 'dark']
];
/* What 200% zoom leaves of a 390px phone (tests/field-gallery.mjs's own
   convention). */
const ZOOMED = { width: 195, height: 422 };
const FLOOR = 48;
/* Chromium reports fractional pixels; a target 47.98px tall is at the
   floor. */
const SLACK = 0.5;

/** Every target's box in the scroll region's own coordinates, plus what a
    tap at its own centre actually reaches.

    Two passes on purpose. The boxes are taken in one layout so they can be
    compared with each other; the hit test then scrolls each target to the
    middle of the screen first, because `elementFromPoint` answers about the
    viewport and a rail's third lane is below the fold on a 422px screen. */
async function targets(page, selector) {
  return page.$$eval(selector, (els) => {
    const scroller = document.querySelector('[data-app-scroll-region]');
    const offsetY = scroller ? scroller.scrollTop : 0;
    const offsetX = scroller ? scroller.scrollLeft : 0;
    const named = (el) =>
      el.dataset.careMark ??
      el.dataset.spanBand ??
      el.dataset.spanMilestone ??
      el.dataset.spanSurgery ??
      el.dataset.spanFact ??
      el.textContent?.trim().slice(0, 40) ??
      '';
    const boxes = els.map((el) => {
      const box = el.getBoundingClientRect();
      return { name: named(el), x: box.x + offsetX, y: box.y + offsetY, width: box.width, height: box.height };
    });
    return els.map((el, index) => {
      el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return {
        ...boxes[index],
        hit: hit ? `${hit.tagName}.${String(hit.className).slice(0, 40)}` : 'nothing',
        ownsItsCentre: hit === el || el.contains(hit)
      };
    });
  });
}

const overlaps = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function assertNoOverlap(boxes, what) {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.equal(
        overlaps(boxes[i], boxes[j]),
        false,
        `${what}: "${boxes[i].name}" and "${boxes[j].name}" overlap (${JSON.stringify(boxes[i])} / ${JSON.stringify(boxes[j])})`
      );
    }
  }
}

const server = await createServer({
  server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChromium();
const page = await browser.newPage({ viewport: PHONE, reducedMotion: 'reduce' });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

try {
  await settlePage(page, base, '/care', 'light');

  /* A crowded history: two drugs running at once so the rail draws two
     regimen bands in one row, forty short past courses of a third - two of
     them a day apart, which is a few pixels on a rail of years - a tryout,
     which the rail and its list leave out, and a surgery and a milestone,
     which the rail marks. */
  const fixture = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay, startOfDayTimestamp } = await import('/src/lib/data/epochDay.ts');
    const today = todayEpochDay();

    await j.entries.upsertEntry({ epochDay: today - 900, mood: 4, note: 'The first day of the journal' });
    await j.entries.upsertEntry({ epochDay: today - 1, mood: 3, note: 'Yesterday' });

    /* No era is written: the demo journal the dev server boots already
       holds them, and a second one overlapping is refused by the area's own
       whole-table guard. */

    for (const drug of [
      { drug: 'Estradiol', ester: 'Valerate', dose: 2, unit: 'mg', from: 600 },
      { drug: 'Progesterone', ester: null, dose: 100, unit: 'mg', from: 300 }
    ]) {
      const episodeId = await j.regimen.upsertEpisode({
        drug: drug.drug,
        ester: drug.ester,
        dose: drug.dose,
        doseUnit: drug.unit,
        route: 'oral',
        interval: 'daily',
        startEpochDay: today - drug.from,
        endEpochDay: null,
        endReason: null
      });
      await j.doses.upsertSchedule({
        episodeId,
        recurrence: { kind: 'everyNDays', everyNDays: 1 },
        dosesPerDay: 1,
        doseAmounts: [{ dose: drug.dose, doseUnit: drug.unit }],
        autoLogFromEpochDay: null
      });
      await j.doses.upsertDose({
        drug: drug.drug,
        timestamp: startOfDayTimestamp(today - 2) + 36000000,
        route: 'oral',
        dose: drug.dose,
        doseUnit: drug.unit,
        status: 'taken'
      });
    }
    await j.labs.upsertResult({ analyte: 'Estradiol', epochDay: today - 20, time: '09:00', value: 150, unit: 'pg/mL' });

    const course = (startEpochDay, endEpochDay) =>
      j.regimen.upsertEpisode({
        drug: 'Spironolactone',
        ester: null,
        dose: 50,
        doseUnit: 'mg',
        route: 'oral',
        interval: 'daily',
        startEpochDay,
        endEpochDay,
        endReason: null
      });
    for (let i = 0; i < 40; i++) await course(today - 850 + i * 20, today - 850 + i * 20 + 9);
    await course(today - 850 + 20 * 20 + 10, today - 850 + 20 * 20 + 12);

    await j.tryouts.upsertTryout({ kind: 'name', label: 'A name I am trying', startEpochDay: today - 500, endEpochDay: today - 420 });
    await j.procedures.upsertProcedure({ name: 'A procedure', surgeryEpochDay: today - 200 });
    await j.milestones.upsertMilestone({ name: 'A milestone', epochDay: today - 100 });

    return { today, progesteroneStart: today - 300, milestoneDay: today - 100 };
  });

  /* ------------------------------------------------------------------ */
  /* Care: the words under each regimen are its targets; the grid is not. */
  /* ------------------------------------------------------------------ */
  for (const viewport of [PHONE, ZOOMED]) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/care', 'light');
    await page.waitForSelector('[data-care-dose-days]');
    const at = `at ${viewport.width}px`;

    const links = await targets(page, '[data-care-regimen-days] .care-day, [data-care-nothing-logged]');
    assert.ok(links.length >= 2, `${at}: each regimen block says its days (${links.length})`);
    for (const link of links) {
      assert.ok(link.height >= FLOOR - SLACK, `${at}: "${link.name}" is ${link.height.toFixed(1)}px tall, under the ${FLOOR}px floor`);
      assert.ok(link.width >= FLOOR - SLACK, `${at}: "${link.name}" is ${link.width.toFixed(1)}px wide, under the ${FLOOR}px floor`);
      assert.equal(link.ownsItsCentre, true, `${at}: "${link.name}" is not reached by a tap on itself (${JSON.stringify(link)})`);
    }
    assertNoOverlap(links, `${at}: care day links`);
    /* The squares are a pointer's shortcut under the touch floor
       (DoseDaysGrid.svelte), so the grid stays out of the accessibility
       tree and the tab order; the words above are the targets. */
    assert.equal(await page.locator('[data-care-dose-days]').first().getAttribute('aria-hidden'), 'true', `${at}: the grid is hidden from assistive technology`);
    assert.equal(await page.locator('[data-care-dose-days] button, [data-care-dose-days] a:not([tabindex="-1"])').count(), 0, `${at}: no square is in the tab order`);
  }

  /* ------------------------------------------------------------------ */
  /* Look back: the rail's targets, and the list beside it.               */
  /* ------------------------------------------------------------------ */
  for (const viewport of [PHONE, ZOOMED]) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/stats', 'light');
    await page.waitForSelector('[data-span-timeline]');
    const at = `at ${viewport.width}px`;

    /* What the rail leaves out is not drawn at all; the two days are. */
    assert.equal(await page.locator('[data-span-band="tryout"]').count(), 0, `${at}: the rail draws no tryout`);
    /* The persona's own milestones as well as the two seeded here. */
    assert.ok(await page.locator('[data-span-mark]').count() >= 2, `${at}: the milestone and the surgery day are notched`);

    /* A band's centre may hit itself, a 48px range handle or a visible overlap.
       Flag invisible targets that take a neighbour's centre. Use the list below
       the rail to reach an obscured fact. */
    const owners = await page.evaluate(() => {
      const facts = [...document.querySelectorAll('[data-span-band]')];
      const overlaps = (a, b) =>
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      return facts.map((el) => {
        el.scrollIntoView({ block: 'center' });
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        const owner = hit?.closest('[data-span-band], [data-span-handle], [data-span-era]');
        const name = el.dataset.spanBand ?? '';
        if (!owner) return { name, owner: 'nothing' };
        if (owner === el) return { name, owner: 'self' };
        if (owner.dataset.spanHandle) return { name, owner: 'handle' };
        if (overlaps(box, owner.getBoundingClientRect())) return { name, owner: 'drawn over it' };
        return { name, owner: `${owner.dataset.spanBand ?? 'era'} (${owner.className})` };
      });
    });
    assert.ok(owners.length > 0, `${at}: the rail draws regimen bands`);
    const stolen = owners.filter((fact) => !['self', 'handle', 'drawn over it'].includes(fact.owner));
    assert.deepEqual(stolen, [], `${at}: no fact is taken by something that does not draw there`);
    console.log(
      `   ${at}: ${owners.filter((f) => f.owner === 'self').length} of ${owners.length} facts own their own middle` +
        ` (${owners.filter((f) => f.owner === 'drawn over it').length} under another drawing,` +
        ` ${owners.filter((f) => f.owner === 'handle').length} under a range handle)`
    );

  }

  await page.setViewportSize(PHONE);
  await settlePage(page, base, '/stats', 'light');

  /* The list: every fact, its dates, and the span each one selects. */
  await page.locator('[data-span-facts-toggle]').click();
  await page.waitForSelector('[data-span-fact]');
  const kinds = await page.$$eval('[data-span-fact]', (els) => [...new Set(els.map((el) => el.dataset.spanFact))].sort());
  assert.deepEqual(kinds, ['era', 'milestone', 'regimen', 'surgery'], 'the list holds what the rail draws and nothing it leaves out');

  /* Bounded before anything scrolls it: forty-one short courses and a handful of stretches,
     rendered a batch at a time. Asked first because the list grows as it is scrolled and
     the measuring below scrolls every row into view. */
  const shown = await page.locator('[data-span-fact]').count();
  assert.ok(shown <= 30, `the list renders one batch (${shown} rows) rather than every fact`);
  assert.equal(await page.locator('[data-batched-more="lookback-facts"]').count(), 1, 'and says how to see more');

  const rows = await targets(page, '[data-span-fact]');
  for (const row of rows) {
    assert.ok(row.height >= FLOOR - SLACK, `fact row "${row.name}" is ${row.height.toFixed(1)}px tall`);
  }
  assertNoOverlap(rows, 'fact rows');

  /* A stretch selects its own two days, without a drag. */
  const courseRow = page.locator('[data-span-fact="regimen"]', { hasText: 'Progesterone' }).first();
  const courseText = await courseRow.innerText();
  assert.match(courseText, /\d{4}|\d+ \w+/, 'the row writes its dates out');
  await courseRow.click();
  const spanAfterCourse = await page.evaluate(() => {
    const el = document.querySelector('[data-span-timeline]');
    return { start: Number(el.dataset.spanStart), end: Number(el.dataset.spanEnd) };
  });
  assert.deepEqual(
    spanAfterCourse,
    { start: fixture.progesteroneStart, end: fixture.today },
    'the row selects the stretch the band selects'
  );

  /* On the rail, a tap on its notch names it and moves nothing; a tap
     elsewhere puts the name away. Asked while the span is the course's, so
     no handle stands on the notch. */
  /* The newest day on the rail is the milestone seeded above. */
  const notch = page.locator('[data-span-mark]').last();
  await notch.click();
  await page.waitForSelector('[data-span-tip]');
  assert.match(await page.locator('[data-span-tip]').innerText(), /A milestone/, 'the notch names its day');
  assert.deepEqual(
    await page.evaluate(() => {
      const el = document.querySelector('[data-span-timeline]');
      return { start: Number(el.dataset.spanStart), end: Number(el.dataset.spanEnd) };
    }),
    spanAfterCourse,
    'and the span stays where it was'
  );
  await page.locator('[data-span-state-line]').click();
  await page.waitForSelector('[data-span-tip]', { state: 'detached' });
  /* A day's row selects the thirty days ending on it. */
  await page.locator('[data-span-fact="milestone"]', { hasText: 'A milestone' }).click();
  const spanAfterDay = await page.evaluate(() => {
    const el = document.querySelector('[data-span-timeline]');
    return { start: Number(el.dataset.spanStart), end: Number(el.dataset.spanEnd) };
  });
  assert.deepEqual(spanAfterDay, { start: fixture.milestoneDay - 29, end: fixture.milestoneDay }, 'a day selects the month ending on it');

  await courseRow.click();

  /* And the row it selected says so, still, after the list is reopened. */
  const selectedCourse = page.locator('[data-span-fact="regimen"][aria-current="true"]', { hasText: 'Progesterone' });
  assert.equal(await selectedCourse.count(), 1, 'the selected fact keeps its mark');
  await page.locator('[data-span-facts-toggle]').click();
  await page.locator('[data-span-facts-toggle]').click();
  await page.waitForSelector('[data-span-fact]');
  assert.equal(await selectedCourse.count(), 1, 'and keeps it across a fold and an unfold');

  /* By keyboard, end to end: the fold takes Enter, and so does a row. */
  const toggle = page.locator('[data-span-facts-toggle]');
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  await toggle.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-span-fact]');
  await page.keyboard.press('Tab');
  const focusedRow = await page.evaluate(() => document.activeElement?.dataset?.spanFact ?? null);
  assert.ok(focusedRow, 'a Tab out of the fold lands on the first fact');
  await page.keyboard.press('Enter');
  assert.equal(
    await page.locator('[data-span-fact][aria-current="true"]').count(),
    1,
    'and Enter selects it'
  );

  /* The handles the audit asked to be left alone still move the span. */
  const before = await page.evaluate(() => Number(document.querySelector('[data-span-timeline]').dataset.spanStart));
  await page.locator('[data-span-handle="start"]').focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(
    (was) => Number(document.querySelector('[data-span-timeline]').dataset.spanStart) < was,
    before
  );

  /* Coincident dates are valid (one-day history or a collapsed span). The
     grips must remain visually and interactively distinct at every layout. */
  for (const [viewport, theme] of DISPLAY_MATRIX) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/stats', theme);
    assert.ok(await page.locator('.span-tl-year').count() >= 2, `${viewport.width}px ${theme}: years-long rail keeps year labels`);
    await page.waitForSelector('[data-span-handle="start"]');
    await page.locator('[data-span-handle="end"]').focus();
    await page.keyboard.press('End');
    await page.locator('[data-span-handle="start"]').focus();
    await page.keyboard.press('End');
    await page.waitForFunction(() => {
      const rail = document.querySelector('[data-span-timeline]');
      return rail?.dataset.spanStart === rail?.dataset.spanEnd;
    });
    /* The grips travel to their new place, so a slow machine can measure
       one mid-flight and then hit-test where it has already left. Wait for
       both to hold still over three frames. */
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          let last = '';
          let still = 0;
          const tick = () => {
            const now = ['start', 'end']
              .map((h) => {
                const r = document.querySelector(`[data-span-handle="${h}"]`).getBoundingClientRect();
                return `${r.x},${r.y}`;
              })
              .join(';');
            still = now === last ? still + 1 : 0;
            last = now;
            if (still >= 3) resolve();
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })
    );
    const controls = await page.evaluate(() =>
      ['start', 'end'].map((handle) => {
        const el = document.querySelector(`[data-span-handle="${handle}"]`);
        const box = el.getBoundingClientRect();
        return { handle, x: box.x + box.width / 2, y: box.y + box.height / 2, label: el.getAttribute('aria-label') };
      })
    );
    assert.ok(Math.abs(controls[1].x - controls[0].x) >= 13.5, `${viewport.width}px ${theme}: coincident grips stay apart`);
    assert.notEqual(controls[0].label, controls[1].label, `${viewport.width}px ${theme}: each handle keeps own accessible name`);
    for (const control of controls) {
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-span-handle]')?.dataset.spanHandle, control);
      assert.equal(hit, control.handle, `${viewport.width}px ${theme}: ${control.handle} grip owns its target`);
    }
  }

  /* Replace demo rows with a one-day history. Public repository methods
     keep this isolated browser fixture inside normal journal invariants.
*/
  const oneDay = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const today = (await import('/src/lib/data/epochDay.ts')).todayEpochDay();
    const entries = await j.entries.recentDays(await j.entries.countDistinctDays());
    for (const entry of entries) await j.entries.deleteEntry(entry.id);
    for (const era of await j.eras.getEras()) await j.eras.deleteEra(era.id);
    for (const milestone of await j.milestones.getMilestones()) await j.milestones.deleteMilestone(milestone.id);
    await j.entries.upsertEntry({ epochDay: today, mood: 4, note: 'One day' });
    const eraId = await j.eras.upsertEra({ name: 'One day era', startEpochDay: today, endEpochDay: today });
    return { today, eraId };
  });
  for (const [viewport, theme] of DISPLAY_MATRIX) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/stats', theme);
    await page.waitForFunction((today) => document.querySelector('[data-span-timeline]')?.dataset.railStart === String(today), oneDay.today);
    const rail = await page.evaluate(() => {
      const root = document.querySelector('[data-span-timeline]');
      const journal = root.querySelector('.span-tl-low .span-tl-journal');
      const era = root.querySelector('.span-tl-low .span-tl-band:not(.span-tl-journal)');
      const handles = [...root.querySelectorAll('[data-span-handle]')].map((el) => {
        const box = el.getBoundingClientRect();
        return {
          handle: el.dataset.spanHandle,
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          label: el.getAttribute('aria-label'),
          role: el.getAttribute('role'),
          valueText: el.getAttribute('aria-valuetext')
        };
      });
      return {
        start: Number(root.dataset.spanStart),
        end: Number(root.dataset.spanEnd),
        journalWidth: journal?.getBoundingClientRect().width ?? 0,
        eraWidth: era?.getBoundingClientRect().width ?? 0,
        handles
      };
    });
    assert.equal(rail.start, oneDay.today, `${viewport.width}px ${theme}: one-day history starts on entry`);
    assert.equal(rail.end, oneDay.today, `${viewport.width}px ${theme}: one-day history ends today`);
    assert.ok(rail.journalWidth >= 2.5, `${viewport.width}px ${theme}: journal band visible`);
    assert.ok(rail.eraWidth >= 2.5, `${viewport.width}px ${theme}: era band visible`);
    assert.ok(Math.abs(rail.handles[1].x - rail.handles[0].x) >= 13.5, `${viewport.width}px ${theme}: handles distinct`);
    assert.notEqual(rail.handles[0].label, rail.handles[1].label, `${viewport.width}px ${theme}: sliders separately labeled`);
    assert.ok(rail.handles.every((handle) => handle.role === 'slider' && handle.label && handle.valueText), `${viewport.width}px ${theme}: sliders expose accessible names and dates`);
    for (const control of rail.handles) {
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-span-handle]')?.dataset.spanHandle, control);
      assert.equal(hit, control.handle, `${viewport.width}px ${theme}: ${control.handle} owns handle target`);
    }
    assert.match(
      await page.locator('[data-span-state-line]').innerText(),
      /\d{1,2}\s+\p{L}+.*\d{1,2}\s+\p{L}+/u,
      `${viewport.width}px ${theme}: one-day range prints readable dates`
    );
  }

  /* No era leaves journal band and span controls usable. */
  await page.evaluate(async ({ eraId }) => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    await j.eras.deleteEra(eraId);
  }, oneDay);
  await page.waitForFunction(() => !document.querySelector('.span-tl-low .span-tl-band:not(.span-tl-journal)'));
  for (const [viewport, theme] of DISPLAY_MATRIX) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/stats', theme);
    await page.waitForFunction(() => !document.querySelector('.span-tl-low .span-tl-band:not(.span-tl-journal)'));
    assert.ok(await page.locator('.span-tl-low .span-tl-journal').count(), `${viewport.width}px ${theme}: no-era journal still draws its band`);
  }

  /* Short history with open-start, closed and open-end eras. */
  await page.evaluate(async ({ today }) => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    await j.entries.upsertEntry({ epochDay: today - 60, mood: 4, note: 'A short history start' });
    await j.eras.upsertEra({ name: 'Before', startEpochDay: null, endEpochDay: today - 45 });
    await j.eras.upsertEra({ name: 'Middle', startEpochDay: today - 44, endEpochDay: today - 15 });
    await j.eras.upsertEra({ name: 'Now', startEpochDay: today - 14, endEpochDay: null });
  }, oneDay);
  for (const [viewport, theme] of DISPLAY_MATRIX) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/stats', theme);
    await page.waitForFunction(() => document.querySelectorAll('.span-tl-low .span-tl-band:not(.span-tl-journal)').length === 3);
    const shortHistory = await page.evaluate(() => ({
      widths: [...document.querySelectorAll('.span-tl-low .span-tl-band:not(.span-tl-journal)')].map((band) => band.getBoundingClientRect().width),
      handles: [...document.querySelectorAll('[data-span-handle]')].map((handle) => {
        const box = handle.getBoundingClientRect();
        return { x: box.x + box.width / 2, label: handle.getAttribute('aria-label') };
      })
    }));
    assert.ok(shortHistory.widths.every((width) => width >= 2.5), `${viewport.width}px ${theme}: all short-history eras remain visible`);
    assert.equal(await page.locator('.span-tl-era.is-open-start').count(), 1, `${viewport.width}px ${theme}: open-start era drawn`);
    assert.equal(await page.locator('.span-tl-era.is-open-end').count(), 1, `${viewport.width}px ${theme}: open-end era drawn`);
    assert.ok(Math.abs(shortHistory.handles[1].x - shortHistory.handles[0].x) >= 13.5, `${viewport.width}px ${theme}: short-history controls stay apart`);
    assert.notEqual(shortHistory.handles[0].label, shortHistory.handles[1].label, `${viewport.width}px ${theme}: short-history controls retain labels`);
    assert.match(await page.locator('[data-span-state-line]').innerText(), /\d{1,2}\s+\p{L}+.*\d{1,2}\s+\p{L}+/u, `${viewport.width}px ${theme}: short-history dates readable`);
  }

  /* A dated era alone still owns a rail when entries are absent. */
  await page.evaluate(async ({ today }) => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const entries = await j.entries.recentDays(await j.entries.countDistinctDays());
    for (const entry of entries) await j.entries.deleteEntry(entry.id);
  }, oneDay);
  for (const [viewport, theme] of DISPLAY_MATRIX) {
    await page.setViewportSize(viewport);
    await settlePage(page, base, '/stats', theme);
    await page.waitForFunction(() => !document.querySelector('[data-span-timeline] .span-tl-journal'));
    const datedOnly = await page.evaluate(() => ({
      rail: Boolean(document.querySelector('[data-span-timeline]')),
      journalBand: Boolean(document.querySelector('[data-span-timeline] .span-tl-journal')),
      eraBands: [...document.querySelectorAll('.span-tl-low .span-tl-band:not(.span-tl-journal)')].map((band) => band.getBoundingClientRect().width)
    }));
    assert.equal(datedOnly.rail, true, `${viewport.width}px ${theme}: dated records keep rail present without entries`);
    assert.equal(datedOnly.journalBand, false, `${viewport.width}px ${theme}: empty journal has no journal band`);
    assert.ok(datedOnly.eraBands.length >= 1 && datedOnly.eraBands.every((width) => width >= 2.5), `${viewport.width}px ${theme}: dated era remains visible without entries`);
  }

  /* With no entries, eras or milestones, Look back states why no scale exists. */
  await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    for (const era of await j.eras.getEras()) await j.eras.deleteEra(era.id);
    for (const milestone of await j.milestones.getMilestones()) await j.milestones.deleteMilestone(milestone.id);
  });
  await page.goto(`${base}/stats`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-notice="lookback-empty"]');
  assert.equal(await page.locator('[data-span-timeline]').count(), 0, 'empty history shows clear state instead of empty rail');

  assert.equal(errors.length, 0, `errors: ${errors.join(', ')}`);
  console.log('PASS Timeline facts: Care day links at the floor, a dose days grid with no targets, rail targets that own only what they draw, and the fact list');
} finally {
  await browser.close();
  await server.close();
}
