import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { createReporter, launchChromium } from './browser-harness.mjs';

// Real app on the dev server. Three photos picked in the library: starred together, unstarred
// together, and handed to the share sheet as three files behind the plain-file warning.
const server = await createServer({ server: { port: 0, watch: null, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await launchChromium();
const { block, ok, finish } = createReporter();

async function ready(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  return page;
}

const starredIds = (page, among) => page.evaluate(async (among) => {
  const { journal } = await import('/src/lib/data/live/journal.svelte.ts');
  return (await journal.photoLibrary.inJournal()).filter((p) => p.starred && among.includes(p.id)).map((p) => p.id);
}, among);

async function pickAll(page, ids) {
  await page.locator('[data-hold-select-start]').click();
  for (const id of ids) await page.locator(`[data-photo-view="${id}"]`).click();
  await page.waitForFunction((n) => document.querySelector('[data-hold-select-count]')?.textContent?.includes(String(n)), ids.length);
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await ready(context);
  try {
    const seeded = await page.evaluate(async () => {
      const { journal: j } = await import('/src/lib/data/live/journal.svelte.ts');
      const jpeg = async (shade) => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
        const g = canvas.getContext('2d'); g.fillStyle = `rgb(${shade},40,90)`; g.fillRect(0, 0, 16, 16);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { full: bytes, thumb: bytes };
      };
      const known = new Set((await j.photoLibrary.inJournal()).map((p) => p.id));
      for (let i = 0; i < 3; i++) {
        const entry = await j.entries.upsertEntry({ epochDay: 20000 + i, mood: 3 });
        await j.photos.attach({ entryId: entry }, await jpeg(60 + i * 60));
      }
      await j.progressPhotos.addPhoto(20010, 'front', await jpeg(10));
      const added = (await j.photoLibrary.inJournal()).filter((p) => !known.has(p.id));
      return { entry: added.filter((p) => p.source === 'entry').map((p) => p.id), progress: added.find((p) => p.source === 'progress').id };
    });
    assert.equal(seeded.entry.length, 3);
    await page.evaluate(async () => {
      const { goto } = await import('/node_modules/@sveltejs/kit/src/runtime/app/navigation/client.js');
      await goto('/media/photos');
      window.__shared = [];
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data) => { window.__shared.push(data.files.map((f) => ({ name: f.name, type: f.type, size: f.size }))); }
      });
    });
    await page.locator(`[data-photo-view="${seeded.entry[0]}"]`).waitFor();

    await block('star together', 2, async () => {
      await pickAll(page, seeded.entry);
      const star = page.locator('[data-hold-select-star]');
      assert.equal(await star.getAttribute('data-star-next'), 'star');
      await star.click();
      await page.waitForFunction(() => document.querySelector('[data-hold-select-bar]') === null);
      assert.deepEqual((await starredIds(page, seeded.entry)).sort(), [...seeded.entry].sort());
      ok('three photos starred in one press, selection leaves');
      assert.match(await page.locator('[role="status"]', { hasText: /starred/i }).first().innerText(), /3 photos starred/);
      ok('the toast says three were starred');
    });

    await block('unstar together', 1, async () => {
      await pickAll(page, seeded.entry);
      const star = page.locator('[data-hold-select-star]');
      assert.equal(await star.getAttribute('data-star-next'), 'unstar');
      await star.click();
      await page.waitForFunction(() => document.querySelector('[data-hold-select-bar]') === null);
      assert.deepEqual(await starredIds(page, seeded.entry), []);
      assert.match(await page.locator('[role="status"]', { hasText: /unstarred/i }).first().innerText(), /3 photos unstarred/);
      ok('three photos unstarred together and the toast says so');
    });

    await block('share as three files', 3, async () => {
      await pickAll(page, seeded.entry);
      await page.locator('[data-hold-select-share]').click();
      const sheet = page.locator('[data-photo-share-sheet]');
      await sheet.waitFor();
      assert.match(await sheet.innerText(), /not encrypted/i);
      ok('the plain-file warning is on the sheet');
      assert.deepEqual(await page.evaluate(() => window.__shared), [], 'nothing leaves before the confirm');
      await page.locator('[data-hold-select-share-confirm]').click();
      await page.waitForFunction(() => window.__shared.length === 1);
      const calls = await page.evaluate(() => window.__shared);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].length, 3);
      assert.equal(new Set(calls[0].map((f) => f.name)).size, 3, 'three distinct file names');
      assert.ok(calls[0].every((f) => f.type === 'image/jpeg' && f.size > 0));
      ok('one share with three jpeg files');
      await page.waitForFunction(() => document.querySelector('[data-hold-select-bar]') === null);
      ok('selection leaves after the share');
    });

    await block('a progress photo is not starrable', 1, async () => {
      await pickAll(page, [seeded.progress]);
      assert.equal(await page.locator('[data-hold-select-star]').isDisabled(), true);
      ok('the star waits when nothing picked can be starred');
    });
  } finally { await context.close(); }
} finally { await browser.close(); await server.close(); }
finish('three photos star, unstar and share together');
