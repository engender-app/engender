import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

/* Four records that belong together used to sit on different screens with no way
   across: a lab result and the regimen running on its day, a roadmap goal's milestone
   row and that milestone, a surgery and its dilation schedule, and a pose's timeline and
   the collage export. Each link is driven here as a person would, and each return lands
   where the person was. Every link reports for itself so one failure does not hide
   another. */

const server = await createServer({
  cacheDir: '.svelte-kit/neighbour-links-vite',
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
    link.id = 'neighbour-proof-link';
    link.textContent = 'Open';
    document.querySelector('#neighbour-proof-link')?.remove();
    document.body.append(link);
  }, href);
  await page.locator('#neighbour-proof-link').click();
  await page.evaluate(() => document.querySelector('#neighbour-proof-link')?.remove());
}

const here = () => {
  const url = new URL(page.url());
  return url.pathname + url.search + url.hash;
};

const results = [];
async function link(name, run) {
  // A failed link can leave a sheet open over the next one.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  try {
    await run();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    const at = /neighbour-links-check\.mjs:(\d+)/.exec(error.stack ?? '')?.[1];
    console.error(`FAIL ${name} (line ${at}): ${error.message.split('\n')[0]}`);
  }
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
    const { POLISH_PACK } = await import('/src/lib/data/roadmap.ts');
    const today = todayEpochDay();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
    const full = new Uint8Array(await blob.arrayBuffer());
    const photo = { full, thumb: full };

    // 1. A lab result on a day an episode was running, on an analyte the screen
    // does not open on, so a return that forgets the analyte is visible.
    const episode = await j.regimen.upsertEpisode({
      drug: 'Neighbour estradiol', ester: null, dose: 2, doseUnit: 'mg', route: 'oral',
      interval: 'daily', startEpochDay: today - 100, endEpochDay: null, endReason: null
    });
    const lab = await j.labs.upsertResult({ epochDay: today - 60, analyte: 'Neighbour testosterone', value: 40, unit: 'ng/dL' });
    await j.labs.upsertResult({ epochDay: today - 10, analyte: 'Neighbour estradiol level', value: 90, unit: 'pg/mL' });
    // A day before any episode began, which has no regimen to link to.
    const bareLab = await j.labs.upsertResult({ epochDay: today - 300, analyte: 'Neighbour testosterone', value: 12, unit: 'ng/dL' });

    // 2. A milestone minted from a roadmap goal.
    const goal = POLISH_PACK.goals.at(-1).key;
    const milestone = await j.milestones.upsertMilestone({ name: 'Neighbour milestone', epochDay: today - 20, roadmapGoalKey: goal });
    await j.milestones.upsertMilestone({ name: 'Another milestone', epochDay: today - 30 });

    // 3. A surgery that calls for dilation, and the schedule that follows it.
    const procedure = await j.procedures.upsertProcedure({ name: 'Neighbour procedure', kind: 'vaginoplasty', surgeryEpochDay: today + 30 });
    const plain = await j.procedures.upsertProcedure({ name: 'Plain procedure', kind: 'custom' });
    await j.taper.upsertTaper({ procedureId: procedure, startEpochDay: today, stages: [{ days: 30, everyNDays: 1, timesPerDay: 1 }] });

    // 4. Front has two shots, side has one, and the library holds a photograph of
    // another kind that the pose export must leave out.
    await j.progressPhotos.addPhoto(today - 40, 'front', photo);
    await j.progressPhotos.addPhoto(today - 20, 'front', photo);
    await j.progressPhotos.addPhoto(today - 10, 'side', photo);
    const session = await j.hairRemoval.upsertSession({ epochDay: today - 5, area: 'chin', method: 'laser', painRating: 2 });
    await j.hairRemoval.addPhoto(session, photo);
    return { episode, lab, bareLab, goal, milestone, procedure, plain };
  });

  await link('lab result to the regimen of its day, and back', async () => {
    await visit(`/care/labs?lab=${fixture.lab}`);
    await page.locator(`[data-lab-result="${fixture.lab}"]`).click();
    await page.locator('[data-lab-regimen-link]').click();
    await page.waitForURL((url) => url.pathname === '/care/regimen');
    assert.equal(new URL(page.url()).hash, `#${fixture.episode}`, 'the link names the episode that was running');
    await page.locator(`[data-episode="${fixture.episode}"]`).waitFor();
    await page.locator('[data-source-return]').click();
    await page.waitForURL((url) => url.pathname === '/care/labs');
    await page.locator(`[data-lab-result="${fixture.lab}"]`).waitFor();
    assert.equal(await page.locator('[data-lab-result]').count(), 2, 'back on the analyte the person was reading');
    // The header arrow goes to the same place with the result's sheet open again.
    await page.locator('[data-lab-regimen-link]').waitFor();
    await page.locator('[data-lab-regimen-link]').click();
    await page.waitForURL((url) => url.pathname === '/care/regimen');
    await page.locator('[data-screen-back]').click();
    await page.waitForURL((url) => url.pathname === '/care/labs');
    await page.locator('[data-lab-regimen-link]').waitFor();
    assert.equal(await page.locator('[data-lab-result]').count(), 2);
  });

  await link('lab result with no regimen on its day has no link', async () => {
    await visit(`/care/labs?lab=${fixture.bareLab}`);
    await page.locator(`[data-lab-result="${fixture.bareLab}"]`).click();
    await page.locator('[data-lab-context]').waitFor();
    assert.equal(await page.locator('[data-lab-regimen-link]').count(), 0);
    await page.keyboard.press('Escape');
  });

  await link('roadmap goal milestone row opens that milestone, and back', async () => {
    await visit(`/transition/roadmap?goal=${fixture.goal}`);
    await page.locator('[data-list-row="goal-milestone"]').click();
    await page.locator('#ms-name').waitFor();
    assert.equal(await page.locator('#ms-name').inputValue(), 'Neighbour milestone');
    await page.keyboard.press('Escape');
    await page.locator('[data-source-return]').click();
    await page.waitForURL((url) => url.pathname === '/transition/roadmap');
    await page.locator(`[data-goal-sheet-status="${fixture.goal}"]`).waitFor();
    // The header arrow reopens the goal's sheet too.
    await page.locator('[data-list-row="goal-milestone"]').click();
    await page.locator('#ms-name').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-screen-back]').click();
    await page.waitForURL((url) => url.pathname === '/transition/roadmap');
    await page.locator(`[data-goal-sheet-status="${fixture.goal}"]`).waitFor();
  });

  await link('surgery to its dilation schedule and the schedule back, and back', async () => {
    await visit(`/health/surgery/${fixture.procedure}`);
    await page.locator('[data-list-row="dilation"]').click();
    await page.waitForURL((url) => url.pathname === '/health/dilation');
    await page.locator('[data-dilation-procedure-link]').click();
    await page.waitForURL((url) => url.pathname === `/health/surgery/${fixture.procedure}`);
    await page.locator('[data-screen-back]').click();
    await page.waitForURL((url) => url.pathname === '/health/dilation');
    await page.locator('[data-screen-back]').click();
    await page.waitForURL((url) => url.pathname === `/health/surgery/${fixture.procedure}`);
  });

  await link('a surgery that does not call for dilation has no link', async () => {
    await visit(`/health/surgery/${fixture.plain}`);
    await page.locator('[data-save-procedure]').waitFor();
    // The screen it came from is still leaving; wait for its row to go, then for the new one to stay out.
    await page.waitForFunction(() => document.querySelectorAll('[data-list-row="dilation"]').length === 0);
    await page.locator('[data-hosted-reserve]').waitFor({ state: 'detached', timeout: 3000 });
  });

  await link('a pose with two shots opens the export on that pose, and back', async () => {
    await visit('/transition/progress-photos');
    await page.locator('[data-progress-grid="front"]').waitFor();
    await page.locator('[data-pose-export]').click();
    await page.waitForURL((url) => url.pathname === '/media/photos/export');
    assert.equal(new URL(page.url()).searchParams.get('pose'), 'front');
    await page.locator('[data-photo-source="progress"]').first().waitFor();
    assert.equal(await page.locator('[data-photo-key]').count(), 2, 'only that pose, not the hair session or the other pose');
    await page.locator('[data-screen-back]').click();
    await page.waitForURL((url) => url.pathname === '/transition/progress-photos');
    await page.locator('[data-progress-grid="front"]').waitFor();
  });

  await link('a pose with one shot has no export link', async () => {
    await visit('/transition/progress-photos');
    await page.locator('[data-segment="side"]').click();
    await page.locator('[data-progress-grid="side"]').waitFor();
    // The link fades out over the crossfade rather than cutting; wait for it to be gone.
    await page.locator('[data-pose-export]').waitFor({ state: 'detached' });
  });

  assert.deepEqual(errors, []);
  const failed = results.filter((result) => !result.ok);
  if (failed.length) throw new Error(`${failed.length} of ${results.length} failed: ${failed.map((r) => r.name).join('; ')}`);
  console.log(`PASS ${results.length} neighbour link checks`);
} catch (error) {
  console.error('Route:', here(), 'Page errors:', errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
