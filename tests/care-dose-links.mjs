import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from './browser-harness.mjs';

export async function verifyCareDoseLinks() {
  const server = await createServer({
    server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }
  });
  await server.listen();
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  /* Coming back to Care marks no block: every block reads the same. Until
     clickthrough/01 the block a trip left from kept a --surface-2 ground and
     the others had none, which read as one drug selected. */
  async function assertBlocksReadTheSame(step) {
    await page.waitForURL((url) => url.pathname === '/care');
    await page.waitForSelector('[data-care-regimen-block]');
    const grounds = await page.$$eval('[data-care-regimen-block]', (blocks) => blocks.map((block) => getComputedStyle(block).backgroundColor));
    assert.equal(new Set(grounds).size, 1, `${step}: every block reads the same on the way back (${grounds.join(' / ')})`);
  }

  async function visit(href) {
    await page.evaluate((targetHref) => {
      const link = document.createElement('a');
      link.href = targetHref;
      link.id = 'care-test-link';
      link.textContent = 'Go';
      document.querySelector('#care-test-link')?.remove();
      document.body.append(link);
    }, href);
    await page.locator('#care-test-link').click();
    await page.evaluate(() => document.querySelector('#care-test-link')?.remove());
  }

  try {
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
    if (await page.locator('[data-leave-setup]').count()) {
      await page.locator('[data-leave-setup]').click();
      await page.waitForSelector('[data-home-hello]');
    }

    // Seed test data: 3 concurrent regimens, doses, and a lab result
    const fixture = await page.evaluate(async () => {
      const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
      const { todayEpochDay, startOfDayTimestamp } = await import('/src/lib/data/epochDay.ts');
      const today = todayEpochDay();

      // Regimen 1: Estradiol (started 100 days ago, last dose 5 days ago, daily)
      const estradiolEpisodeId = await j.regimen.upsertEpisode({
        drug: 'Estradiol',
        ester: 'Valerate',
        dose: 2,
        doseUnit: 'mg',
        route: 'oral',
        interval: 'daily',
        startEpochDay: today - 100,
        endEpochDay: null,
        endReason: null
      });
      await j.doses.upsertSchedule({
        episodeId: estradiolEpisodeId,
        recurrence: { kind: 'everyNDays', everyNDays: 1 },
        dosesPerDay: 1,
        doseAmounts: [{ dose: 2, doseUnit: 'mg' }],
        autoLogFromEpochDay: null
      });
      const estradiolDoseId = await j.doses.upsertDose({
        drug: 'Estradiol',
        timestamp: startOfDayTimestamp(today - 5) + 36000000,
        route: 'oral',
        dose: 2,
        doseUnit: 'mg',
        status: 'taken'
      });

      // Old dose for Estradiol: 120 days ago (prior to current 90-day window)
      const oldDoseId = await j.doses.upsertDose({
        drug: 'Estradiol',
        timestamp: startOfDayTimestamp(today - 120) + 36000000,
        route: 'oral',
        dose: 2,
        doseUnit: 'mg',
        status: 'taken'
      });

      // Regimen 2: Progesterone (started 50 days ago, last dose 2 days ago, daily)
      const progesteroneEpisodeId = await j.regimen.upsertEpisode({
        drug: 'Progesterone',
        ester: null,
        dose: 100,
        doseUnit: 'mg',
        route: 'oral',
        interval: 'daily',
        startEpochDay: today - 50,
        endEpochDay: null,
        endReason: null
      });
      await j.doses.upsertSchedule({
        episodeId: progesteroneEpisodeId,
        recurrence: { kind: 'everyNDays', everyNDays: 1 },
        dosesPerDay: 1,
        doseAmounts: [{ dose: 100, doseUnit: 'mg' }],
        autoLogFromEpochDay: null
      });
      const progesteroneDoseId = await j.doses.upsertDose({
        drug: 'Progesterone',
        timestamp: startOfDayTimestamp(today - 2) + 36000000,
        route: 'oral',
        dose: 100,
        doseUnit: 'mg',
        status: 'taken'
      });

      // Regimen 3: Sertraline (started 30 days ago, last dose 1 day ago, daily)
      const sertralineEpisodeId = await j.regimen.upsertEpisode({
        drug: 'Sertraline',
        ester: null,
        dose: 50,
        doseUnit: 'mg',
        route: 'oral',
        interval: 'daily',
        startEpochDay: today - 30,
        endEpochDay: null,
        endReason: null
      });
      await j.doses.upsertSchedule({
        episodeId: sertralineEpisodeId,
        recurrence: { kind: 'everyNDays', everyNDays: 1 },
        dosesPerDay: 1,
        doseAmounts: [{ dose: 50, doseUnit: 'mg' }],
        autoLogFromEpochDay: null
      });
      const sertralineDoseId = await j.doses.upsertDose({
        drug: 'Sertraline',
        timestamp: startOfDayTimestamp(today - 1) + 36000000,
        route: 'oral',
        dose: 50,
        doseUnit: 'mg',
        status: 'taken'
      });

      // Lab result: Estradiol 150 pg/mL on today - 15
      const labId = await j.labs.upsertResult({
        analyte: 'Estradiol',
        epochDay: today - 15,
        time: '09:00',
        value: 150,
        unit: 'pg/mL'
      });

      return {
        today,
        estradiolEpisodeId,
        progesteroneEpisodeId,
        sertralineEpisodeId,
        estradiolDoseId,
        oldDoseId,
        progesteroneDoseId,
        sertralineDoseId,
        labId
      };
    });

    // 1. Visit /care: one dose days row per running regimen, fifteen days each,
    // under one header of fifteen days.
    await visit('/care');
    await page.waitForSelector('[data-care-dose-days]');
    assert.equal(await page.locator('[data-care-dose-row]').count(), 3, 'a row for each of three concurrent regimens');
    assert.equal(await page.locator('.dose-days-head .dose-days-col').count(), 15, 'fifteen days in the header');
    const estradiolRow = page.locator('[data-care-dose-row="Estradiol"]');
    assert.equal(await estradiolRow.locator('[data-care-dose-day]').count(), 15, 'fifteen days in a row');
    /* Daily since long before the window, one dose five days back: the six other days
       before today passed with nothing logged, and today holds the next dose. */
    const kindOf = (row, back) => row.locator(`[data-care-dose-day="${fixture.today - back}"]`).getAttribute('data-kind');
    assert.equal(await kindOf(estradiolRow, 5), 'logged');
    for (const back of [7, 6, 4, 3, 2, 1]) assert.equal(await kindOf(estradiolRow, back), 'passed', `day -${back} passed`);
    assert.equal(await kindOf(estradiolRow, 0), 'next');
    assert.equal(await page.locator('[data-care-today-ring]').count(), 3, 'today ringed on every row');
    assert.equal(await page.locator('[data-care-dose-days]').getAttribute('aria-hidden'), 'true', 'the words carry the facts');

    // 1b. A square opens what its day holds; a past day that held nothing is no link.
    const squares = await page.$$eval('[data-care-dose-row] [data-care-dose-day]', (cells) =>
      cells.map((cell) => ({
        row: cell.closest('[data-care-dose-row]').getAttribute('data-care-dose-row'),
        day: Number(cell.getAttribute('data-care-dose-day')),
        kind: cell.getAttribute('data-kind'),
        href: cell.getAttribute('href'),
        tabindex: cell.getAttribute('tabindex')
      }))
    );
    const episodeOf = { Estradiol: fixture.estradiolEpisodeId, Progesterone: fixture.progesteroneEpisodeId, Sertraline: fixture.sertralineEpisodeId };
    for (const square of squares) {
      const where = `${square.row} day ${square.day - fixture.today} (${square.kind})`;
      if (square.kind === 'none' && square.day < fixture.today) {
        assert.equal(square.href, null, `${where}: no link`);
        continue;
      }
      assert.ok(square.href, `${where}: a link`);
      assert.equal(square.tabindex, '-1', `${where}: out of the tab order, the words are the keyboard's way`);
      const url = new URL(square.href, 'http://x');
      assert.equal(url.pathname, '/care/doses', where);
      assert.equal(url.searchParams.get('episode'), episodeOf[square.row], where);
      if (square.kind === 'logged') {
        assert.equal(url.searchParams.get('date'), String(square.day), `${where}: the dose log on that day`);
      } else if (square.kind === 'passed') {
        assert.equal(url.searchParams.get('view'), 'schedule', `${where}: the Schedule tab`);
        assert.equal(url.searchParams.get('date'), String(square.day), `${where}: on that day`);
      } else {
        assert.equal(url.searchParams.get('add'), '1', `${where}: Log a dose`);
      }
    }
    await estradiolRow.locator(`[data-care-dose-day="${fixture.today - 5}"]`).click();
    await page.waitForURL((url) => url.pathname === '/care/doses' && url.searchParams.get('date') === String(fixture.today - 5));
    await page.locator(`[data-dose-target] [data-dose="${fixture.estradiolDoseId}"]`).waitFor({ timeout: 5000 });
    await page.locator('[data-screen-back]').click();
    await assertBlocksReadTheSame('a logged square');

    const estradiolBlock = page.locator('[data-care-regimen-block="Estradiol"]');
    const progesteroneBlock = page.locator('[data-care-regimen-block="Progesterone"]');
    const sertralineBlock = page.locator('[data-care-regimen-block="Sertraline"]');
    assert.match(await estradiolBlock.locator('[data-care-next-dose]').innerText(), /Next dose\s+today/);
    assert.match(await estradiolBlock.locator('[data-care-nothing-logged]').innerText(), /^Nothing logged on 6 days since /);
    assert.match(await sertralineBlock.locator('[data-care-last-dose]').innerText(), /^Last dose\s+\S+ \d+ \S+ · yesterday$/);

    // 2. The last dose, in words, opens the recorded dose in /care/doses with its
    // row highlighted, never the new-dose editor.
    await estradiolBlock.locator('[data-care-last-dose]').click();
    await page.waitForURL('**/care/doses**');
    const dosesUrl = new URL(page.url());
    assert.equal(dosesUrl.searchParams.get('episode'), fixture.estradiolEpisodeId);
    assert.equal(dosesUrl.searchParams.get('drug'), null);
    assert.equal(dosesUrl.searchParams.get('dose'), fixture.estradiolDoseId);
    await page.locator(`[data-dose-target] [data-dose="${fixture.estradiolDoseId}"]`).waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-record-sheet]').count(), 0, 'new dose modal not open');

    // Back to /care, where no block is marked as the one followed from.
    await page.locator('[data-screen-back]').click();
    await assertBlocksReadTheSame('last dose, Estradiol');

    // 2b. The same handoff on a third concurrent drug.
    await sertralineBlock.locator('[data-care-last-dose]').click();
    await page.waitForURL('**/care/doses**');
    const sertralineUrl = new URL(page.url());
    assert.equal(sertralineUrl.searchParams.get('episode'), fixture.sertralineEpisodeId);
    assert.equal(sertralineUrl.searchParams.get('dose'), fixture.sertralineDoseId);
    await page.locator(`[data-dose-target] [data-dose="${fixture.sertralineDoseId}"]`).waitFor({ timeout: 5000 });
    await page.locator('[data-screen-back]').click();
    await assertBlocksReadTheSame('last dose, Sertraline');

    // 3. The next dose, in words, opens Log a dose on that regimen.
    await progesteroneBlock.locator('[data-care-next-dose]').click();
    await page.locator('[data-close-record]').waitFor();
    await page.waitForURL((url) => url.pathname === '/care/doses' && url.searchParams.get('episode') === fixture.progesteroneEpisodeId);
    assert.ok((await page.locator('[data-sheet]').last().textContent()).includes('Progesterone'), 'Next dose opens Log on that drug');
    await page.locator('[data-close-record]').click();
    await page.locator('[data-screen-back]').click();
    await assertBlocksReadTheSame('Log a dose, Progesterone');

    // 3b. "Nothing logged" opens the Schedule tab for that regimen, on the first of
    // the days, where each such day is a row that opens the dose editor.
    await progesteroneBlock.locator('[data-care-nothing-logged]').click();
    await page.waitForURL('**/care/doses**');
    const schedUrl = new URL(page.url());
    assert.equal(schedUrl.searchParams.get('view'), 'schedule');
    assert.equal(schedUrl.searchParams.get('episode'), fixture.progesteroneEpisodeId);
    assert.equal(schedUrl.searchParams.get('drug'), null);
    assert.equal(Number(schedUrl.searchParams.get('date')), fixture.today - 7);
    await page.waitForSelector('[data-slot]');
    assert.equal(await page.locator('.screen-part p', { hasText: 'Progesterone' }).count(), 1, 'schedule context names Progesterone');
    assert.equal(await page.locator('[data-dose-unavailable]').count(), 0, 'no unavailable notice for a scheduled fact');
    await page.locator('[data-screen-back]').click();
    await assertBlocksReadTheSame('nothing logged, Progesterone');

    // 4. The lab draw is the Labs row's, with how long ago it was.
    assert.match(await page.locator('[data-list-row="labs"]').innerText(), /· 15 days ago/);

    // 5. Test window expansion for historical dose older than 90 days:
    await visit(`/care/doses?date=${fixture.today - 120}&dose=${fixture.oldDoseId}&episode=${fixture.estradiolEpisodeId}`);
    const oldTargetDose = page.locator(`[data-dose-target] [data-dose="${fixture.oldDoseId}"]`);
    await oldTargetDose.waitFor({ timeout: 5000 });
    assert.equal(await oldTargetDose.count(), 1, 'old dose revealed and highlighted after window expansion');

    // 6. Test missing / deleted facts produce explicit unavailable state:
    // 6a: Deleted/non-existent dose in log view
    await visit(`/care/doses?date=20000&episode=${fixture.estradiolEpisodeId}&dose=00000000-0000-0000-0000-000000000000`);
    await page.waitForSelector('[data-dose-unavailable]');
    assert.equal(await page.locator('[data-dose-unavailable]').count(), 1, 'data-dose-unavailable shown');

    // 6b: Schedule link naming an episode that is no longer active - Care's links
    // only exist for running regimens, so a stale identity arrives only by an old
    // link. It falls back to a stated comparison rather than faking an
    // unavailable record: the regimen the screen does compare against is
    // named out loud.
    await visit('/care/doses?view=schedule&date=10000&episode=00000000-0000-0000-0000-000000000000');
    await page.waitForSelector('[data-slot]');
    assert.equal(
      await page.locator('.screen-part p', { hasText: 'Estradiol' }).count(),
      1,
      'stale schedule link lands on the named comparison, not a fake unavailable'
    );

    // 6c: Deleted/non-existent lab in labs view - the shared unavailable
    // state SourceRecordHandoff renders for every source link's target.
    await visit('/care/labs?date=20000&lab=00000000-0000-0000-0000-000000000000');
    await page.waitForSelector('[data-notice="source-unavailable"]');
    assert.equal(await page.locator('[data-notice="source-unavailable"]').count(), 1, 'data-lab-unavailable shown');

    assert.equal(errors.length, 0, `errors: ${errors.join(', ')}`);
    console.log('PASS Care dose links: concurrent regimens, dose days, words links, window expansion, return navigation, and unavailable states');
  } finally {
    await browser.close();
    await server.close();
  }
}

if (process.argv[1] && process.argv[1].endsWith('care-dose-links.mjs')) {
  verifyCareDoseLinks().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
