import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

/* The lab chart's marks say what they are: choosing one by mouse, finger or keyboard names it,
   dates it and, for a regimen start, shows the dose and links to that episode. Every mark can
   be reached by Tab, and the list for a screen reader holds the same facts. Two adjacent
   episodes of one drug (a dose change) read as two starts, each with its own dose. */
const server = await createServer({
  cacheDir: '.svelte-kit/lab-chart-marks-vite',
  server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }
});
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

async function visit(href) {
  await page.evaluate((target) => {
    const link = document.createElement('a');
    link.href = target;
    link.id = 'marks-proof-link';
    link.textContent = 'Open';
    document.querySelector('#marks-proof-link')?.remove();
    document.body.append(link);
  }, href);
  await page.locator('#marks-proof-link').click();
  await page.evaluate(() => document.querySelector('#marks-proof-link')?.remove());
}

const targets = () => page.locator('[data-annotation-target]');
const pinned = () => page.locator('[data-annotation-pinned]');

/** Tab from the top of the screen until every key in `want` has had focus. */
async function tabReaches(want) {
  await page.evaluate(() => document.activeElement?.blur());
  const seen = new Set();
  for (let i = 0; i < 80 && seen.size < want.length; i += 1) {
    await page.keyboard.press('Tab');
    const key = await page.evaluate(() => document.activeElement?.getAttribute('data-annotation-key') ?? null);
    if (key) seen.add(key);
  }
  return seen;
}

try {
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
  }

  const fixture = await page.evaluate(async () => {
    const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    const { fmtDay } = await import('/src/lib/data/dates.ts');
    const today = todayEpochDay();
    // A dose change on one drug: one episode ends the day the next begins.
    const first = await j.regimen.upsertEpisode({
      drug: 'Mark estradiol', ester: null, dose: 2, doseUnit: 'mg', route: 'oral',
      interval: 'daily', startEpochDay: today - 100, endEpochDay: today - 50, endReason: 'switchedDrugOrRoute'
    });
    const second = await j.regimen.upsertEpisode({
      drug: 'Mark estradiol', ester: null, dose: 4, doseUnit: 'mg', route: 'oral',
      interval: 'daily', startEpochDay: today - 50, endEpochDay: null, endReason: null
    });
    const milestone = await j.milestones.upsertMilestone({ name: 'Mark milestone', epochDay: today - 30, description: 'Written by hand' });
    for (const [back, value] of [[110, 40], [80, 70], [55, 90], [20, 110], [3, 100]]) {
      await j.labs.upsertResult({ epochDay: today - back, analyte: 'Mark estradiol level', value, unit: 'pg/mL' });
    }
    const year = { day: 'numeric', month: 'short', year: 'numeric' };
    return {
      first, second, milestone,
      secondDay: fmtDay(today - 50, year), milestoneDay: fmtDay(today - 30, year)
    };
  });

  await visit('/care/labs');
  await page.locator('[data-lab-series]').waitFor();

  // Every mark is a control, and Tab reaches each.
  await targets().first().waitFor();
  // The demo persona brings an appointment of its own; the three marks seeded here are among the rest.
  const keys = await targets().evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-annotation-key')));
  for (const key of [fixture.first, fixture.second, fixture.milestone]) assert.ok(keys.includes(key), `mark ${key} is on the chart`);
  const seen = await tabReaches(keys);
  assert.deepEqual([...seen].sort(), [...keys].sort(), 'Tab reaches every mark');

  // The text alternative lists the marks with their dose and date.
  const list = await page.locator('ul.visually-hidden li').allTextContents();
  assert.ok(list.some((t) => t.includes('Mark estradiol 2 mg')), `list names the first episode: ${list}`);
  assert.ok(list.some((t) => t.includes('Mark estradiol 4 mg')), 'list names the dose change');
  assert.ok(list.some((t) => t.includes('Mark milestone')), 'list names the milestone');

  // Keyboard: Enter on the later episode's start names it, dates it, shows the dose and links to it.
  const secondTarget = page.locator(`[data-annotation-key="${fixture.second}"]`);
  await secondTarget.focus();
  await page.keyboard.press('Enter');
  await pinned().waitFor();
  const text = await pinned().innerText();
  assert.ok(text.includes('Mark estradiol 4 mg'), `names the drug and dose: ${text}`);
  assert.ok(text.includes(fixture.secondDay), `gives the day it started (${fixture.secondDay}): ${text}`);
  assert.ok(!text.includes('Mark estradiol 2 mg'), 'and only this episode, not its neighbour');
  const href = await pinned().locator('[data-annotation-link]').getAttribute('href');
  assert.ok(href.startsWith(`/care/regimen?`) || href.startsWith('/care/regimen#'), `links to the regimen: ${href}`);
  assert.ok(href.includes(`#${fixture.second}`), `the episode itself: ${href}`);
  assert.equal(await secondTarget.getAttribute('aria-expanded'), 'true');

  // The earlier episode is the other mark: its own dose, not the later one's.
  await page.keyboard.press('Escape');
  await pinned().waitFor({ state: 'detached' });
  assert.equal(await secondTarget.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-annotation-key')), fixture.second, 'focus stays on the mark');
  await page.locator(`[data-annotation-key="${fixture.first}"]`).click();
  await pinned().waitFor();
  assert.ok((await pinned().innerText()).includes('Mark estradiol 2 mg'), 'the first start reads its own dose');
  await page.keyboard.press('Escape');
  await pinned().waitFor({ state: 'detached' });

  // A finger or a click on a milestone: its name, day and what was written, with nothing to open.
  await page.locator(`[data-annotation-key="${fixture.milestone}"]`).click();
  await pinned().waitFor();
  const note = await pinned().innerText();
  assert.ok(note.includes('Mark milestone') && note.includes(fixture.milestoneDay) && note.includes('Written by hand'), note);
  assert.equal(await pinned().locator('[data-annotation-link]').count(), 0, 'a milestone has no episode to open');
  // Choosing the plot elsewhere puts it away.
  await page.locator('.kit-area-plot-wrap').click({ position: { x: 4, y: 60 } });
  await pinned().waitFor({ state: 'detached' });

  // The link opens the episode, and back returns to the same chart with its marks working.
  await secondTarget.click();
  await pinned().locator('[data-annotation-link]').click();
  await page.waitForURL((url) => url.pathname === '/care/regimen');
  assert.equal(new URL(page.url()).hash, `#${fixture.second}`);
  await page.locator(`[data-episode="${fixture.second}"]`).waitFor();
  await page.locator('[data-source-return]').click();
  await page.waitForURL((url) => url.pathname === '/care/labs');
  await targets().first().waitFor();
  assert.equal(await targets().count(), keys.length, 'the marks are back on a return visit');
  await page.locator(`[data-annotation-key="${fixture.second}"]`).focus();
  await page.keyboard.press('Space');
  await pinned().waitFor();

  assert.deepEqual(errors, []);
  console.log('PASS lab chart marks: reachable by Tab, named, dated and linked, on a first and a return visit');
} catch (error) {
  console.error(error, errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
