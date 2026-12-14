import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { dateValue, fillDate, fillTime, launchChromium } from '../browser-harness.mjs';

/* One draw, three results: date, time and provider are typed once, and what the draw cost is
   counted once. */
const server = await createServer({ cacheDir: '.svelte-kit/lab-same-draw-vite', server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const read = (analyte) => page.evaluate(async (analyte) => {
  const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
  return bootState.journal.labs.getResults(analyte);
}, analyte);
const costs = () => page.evaluate(async () => {
  const { bootState } = await import('/src/lib/stores/boot.svelte.ts');
  return (await bootState.journal.costs.getCosts()).filter((c) => c.source === 'lab');
});
const field = (id) => page.locator(`#${id}`);
async function save() {
  await page.locator('[data-save-lab]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
}
async function another() {
  await page.locator('[data-toast-action]').click();
  await field('lab-analyte').waitFor();
}
try {
  await page.goto(`${server.resolvedUrls.local[0]}care/labs`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();

  await page.locator('[data-add]').click();
  await field('lab-analyte').waitFor();
  await field('lab-analyte').selectOption('estradiol');
  await field('lab-value').fill('100');
  await field('lab-unit').fill('pg/mL');
  await field('lab-provider').fill('Same-draw lab');
  await fillDate(page, '#lab-date', '2024-03-11');
  await fillTime(page, '#lab-time', '08:30');
  await page.locator('[name="lab-cost-amount"]').fill('80');
  await save();

  await another();
  assert.equal(await field('lab-analyte').inputValue(), '', 'the next result starts with no analyte');
  assert.equal(await field('lab-value').inputValue(), '', 'and no value');
  assert.equal(await field('lab-note').inputValue(), '', 'and no note');
  assert.equal(await field('lab-provider').inputValue(), 'Same-draw lab', 'the lab carries over');
  assert.equal(await dateValue(page.locator('#lab-date')), '2024-03-11', 'the day carries over');
  assert.equal(await field('lab-time').inputValue(), '08:30', 'the time carries over');
  assert.equal(await page.locator('[name="lab-cost-amount"]').inputValue(), '', 'the cost stays with the first result');
  await field('lab-analyte').selectOption('testosterone');
  await field('lab-value').fill('5');
  await field('lab-unit').fill('ng/mL');
  await save();

  await another();
  await field('lab-analyte').selectOption('prolactin');
  await field('lab-value').fill('12');
  await field('lab-unit').fill('ng/mL');
  await save();

  const drawn = (await Promise.all(['estradiol', 'testosterone', 'prolactin'].map(read))).flat().filter((r) => r.provider === 'Same-draw lab');
  assert.equal(drawn.length, 3, 'three results saved');
  for (const r of drawn) {
    assert.deepEqual([r.epochDay, r.drawTime, r.provider], [drawn[0].epochDay, '08:30', 'Same-draw lab'], 'one draw');
  }
  const ids = new Set(drawn.map((r) => r.id));
  const drawCosts = (await costs()).filter((c) => ids.has(c.id));
  assert.equal(drawCosts.length, 1, 'the draw is costed once, not once per analyte');
  assert.equal(drawCosts[0].cost.amount, 80);
  assert.deepEqual(errors, []);
  console.log('PASS three results from one draw take one entry of day, time and provider, and the cost is counted once');
} catch (error) {
  console.error(error, errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
