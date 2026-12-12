/* Today's "Logged at" line opens the latest entry of the day. With nothing logged there is no
   line and so no link; with an entry, the line is a link named for what it opens; a second
   entry moves the link to it; and the line stays a link on a return visit, because the Today
   door stays mounted between visits. The faces still start a new entry, the ringed one included. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

const server = await createServer({
  cacheDir: '.svelte-kit/today-logged-link-vite',
  server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }
});
await server.listen();
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

async function navigate(path) {
  await page.evaluate((path) => {
    const link = document.createElement('a');
    link.href = path;
    document.body.append(link);
    link.click();
    link.remove();
  }, path);
  await page.waitForURL(`**${path}`);
}
const addEntry = (mood, minutesAgo) => page.evaluate(async ({ mood, minutesAgo }) => {
  const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
  const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
  return journal.entries.upsertEntry({ epochDay: todayEpochDay(), timestamp: Date.now() - minutesAgo * 60000, mood });
}, { mood, minutesAgo });
const settled = () => page.waitForFunction(() => document.querySelectorAll('[data-home-log-logged]').length === 1);

try {
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  await page.evaluate(() => { const bar = document.querySelector('.demo-bar'); if (bar) bar.style.display = 'none'; });
  await page.locator('[data-mood-chips]').waitFor();

  // The dev build opens on a persona with an entry today; clear the day so the empty state is real.
  await page.evaluate(async () => {
    const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
    const { todayEpochDay } = await import('/src/lib/data/epochDay.ts');
    for (const entry of await journal.entries.entriesForDay(todayEpochDay())) await journal.entries.deleteEntry(entry.id);
  });
  await page.waitForFunction(() => document.querySelectorAll('[data-home-log-logged]').length === 0);
  assert.equal(await page.locator('[data-home-log-logged]').count(), 0, 'nothing logged: no line');
  assert.equal(await page.locator('a[data-home-log-logged]').count(), 0, 'nothing logged: no link');

  const first = await addEntry(3, 30);
  await settled();
  const link = page.locator('a[data-home-log-logged]:not([inert])');
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), `/entry/${first}`, 'the line links to the entry it times');
  assert.match(await link.getAttribute('aria-label'), /^Logged at .+\. Open the entry$/, 'the name says what it opens');

  // A later entry takes the link over, and the earlier one's line is gone.
  const second = await addEntry(5, 0);
  await page.waitForFunction((id) => document.querySelectorAll('[data-home-log-logged]').length === 1
    && document.querySelector('a[data-home-log-logged]')?.getAttribute('href') === `/entry/${id}`, second);

  // Return visit: leave and come back; the door was kept, the line is still a link.
  await navigate('/settings');
  await navigate('/');
  await settled();
  assert.equal(await page.locator('a[data-home-log-logged]').getAttribute('href'), `/entry/${second}`, 'a return visit keeps the link');

  await page.locator('a[data-home-log-logged]').click();
  await page.waitForURL(`**/entry/${second}`);
  console.log('PASS the logged-at line opens the latest entry of today, on a cold load and a return visit');

  await navigate('/');
  await page.locator('[data-mood-chips]').waitFor();
  await page.locator('[data-mood-chips] [data-mood="5"]').click();
  await page.waitForURL(/\/entry\/new\/today\?seedMood=5/);
  console.log('PASS the ringed face still starts a new entry');

  assert.deepEqual(errors, [], 'no page errors');
} finally {
  await browser.close();
  await server.close();
}
