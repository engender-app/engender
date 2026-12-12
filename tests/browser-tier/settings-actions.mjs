/* Empty Trash, Reset appearance and Check for updates on the real screens. Fails on a build
   with none of them. Run directly for the focused check:
   node tests/browser-tier/settings-actions.mjs */
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function settingsActions(browser, origin) {
  const results = [];
  const pass = (label) => { results.push(label); console.log('PASS', label); };
  const errors = [];

  async function open(query = '') {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/settings-actions.html${query}`);
    await page.waitForSelector('body[data-ready]', { state: 'attached' });
    return page;
  }
  const call = (page, name, ...args) => page.evaluate(([name, args]) => window.settingsActions[name](...args), [name, args]);
  const settled = (page) => page.waitForFunction(() => window.settingsActions.settled());
  const arrived = (page) => page.waitForFunction(() => window.settingsActions.arrived());

  // Empty Trash: nothing is deleted until the confirmation says so.
  {
    const page = await open();
    try {
      const trashed = await call(page, 'showTrash', 3);
      await page.waitForSelector('[data-empty-trash]');
      await settled(page);
      await page.locator('[data-empty-trash]').click();
      await page.locator('[data-sheet]').waitFor();
      const sheet = await page.locator('[data-sheet]').innerText();
      assert.match(sheet, /Delete 3 entries forever\?/, 'the sheet counts the entries');
      assert.match(sheet, /cannot be undone/, 'the sheet says it cannot be undone');
      assert.deepEqual(await call(page, 'writes'), [], 'opening the sheet writes nothing');
      assert.equal((await call(page, 'ids')).length, 3, 'the entries are still in Trash with the sheet open');
      pass('Empty Trash asks first, saying how many entries and that it cannot be undone');

      await page.getByRole('button', { name: 'Keep in Trash' }).click();
      await page.locator('[data-sheet]').waitFor({ state: 'detached' });
      assert.deepEqual(await call(page, 'writes'), [], 'cancelling writes nothing');
      assert.deepEqual((await call(page, 'ids')).sort(), [...trashed].sort(), 'cancelling leaves every entry in Trash');
      pass('cancelling Empty Trash deletes nothing');

      await page.locator('[data-empty-trash]').click();
      await page.locator('[data-confirm-empty-trash]').click();
      const result = page.locator('[data-trash-purged]');
      await result.waitFor();
      await page.waitForSelector('.empty-state');
      assert.deepEqual(await call(page, 'writes'), ['purgeEntries:3']);
      assert.deepEqual(await call(page, 'ids'), [], 'Trash is empty');
      assert.equal(await call(page, 'liveCount'), 1, 'the entry that was never in Trash is still in the journal');
      assert.match(await result.innerText(), /3 entries are deleted for good\./, 'the result line says it worked');
      await page.waitForFunction(() => document.activeElement?.matches('[data-trash-purged]'), null, { timeout: 3000 });
      pass('confirming deletes exactly what was in Trash, says how many, and keeps the rest of the journal');
    } finally {
      await page.close();
    }
  }

  // Reset appearance and its undo.
  {
    const page = await open();
    try {
      await call(page, 'showSettings', { palette: 'nonbinary', theme: 'dark', moodPreset: 'plum', a11yTextSizeBoost: true, a11yLegibilityBoost: true, a11yMotionReduce: true, name: 'Reader', language: 'en' });
      await page.locator('[data-reset-appearance]').waitFor();
      await arrived(page);
      await page.locator('[data-reset-appearance]').click();
      await page.waitForFunction(() => window.settingsActions.prefs().palette === 'trans');
      assert.deepEqual(await call(page, 'prefs'), {
        palette: 'trans', theme: 'system', moodPreset: 'teal',
        a11yTextSizeBoost: false, a11yLegibilityBoost: false, a11yMotionReduce: false,
        language: 'en', name: 'Reader'
      }, 'appearance is back to the catalogue defaults and nothing else moved');
      assert.deepEqual(await call(page, 'toasts'), [{ message: 'Appearance is back to the defaults.', kind: 'saved', action: 'Undo' }]);
      pass('Reset appearance restores the defaults, says so and offers Undo');

      await call(page, 'pressToastAction');
      await page.waitForFunction(() => window.settingsActions.prefs().palette === 'nonbinary');
      assert.deepEqual(await call(page, 'prefs'), {
        palette: 'nonbinary', theme: 'dark', moodPreset: 'plum',
        a11yTextSizeBoost: true, a11yLegibilityBoost: true, a11yMotionReduce: true,
        language: 'en', name: 'Reader'
      }, 'Undo brings back what was there');
      assert.ok((await call(page, 'toasts')).some((t) => t.message === 'Your appearance is back as it was.'), 'Undo says that it worked');
      pass('Undo brings the previous appearance back and says so');

      await call(page, 'showSettings', {});
      await page.locator('[data-reset-appearance]').click();
      await page.waitForFunction(() => window.settingsActions.toasts().length > 0);
      assert.deepEqual(await call(page, 'toasts'), [{ message: 'Appearance already uses the defaults.', kind: 'saved', action: undefined }]);
      pass('Reset appearance with nothing to reset says so and offers no Undo');
    } finally {
      await page.close();
    }
  }

  // Check for updates: on the web, in About; the same bundle under the installed app's shell has no row.
  for (const shell of ['web', 'android']) {
    const page = await open(shell === 'android' ? '?native=android' : '');
    try {
      await call(page, 'showSettings', {});
      await page.locator('[data-list-row="about"]').click();
      await page.locator('[data-about-report]').waitFor();
      await arrived(page);
      if (shell === 'web') {
        const row = page.locator('[data-check-updates]');
        await row.waitFor();
        await row.click();
        const answer = page.locator('[data-update-result]');
        await answer.waitFor();
        assert.match(await answer.innerText(), /latest version|Couldn.t check|new version is ready/, 'the row answers');
        assert.equal(await page.locator('[role="status"] [data-update-result]').count(), 1, 'the answer is in a live region');
        pass('Check for updates is in About on the web and answers');
      } else {
        assert.equal(await page.locator('[data-check-updates]').count(), 0, 'no Check for updates row in the installed app');
        assert.equal(await page.locator('[data-update-result]').count(), 0);
        assert.equal(await page.locator('[data-launcher-icon-shape]').count(), 1, 'the shell really is Android: its own launcher-icon row is drawn');
        pass('Check for updates is absent when the page runs under the Android shell');
      }
    } finally {
      await page.close();
    }
  }

  assert.deepEqual(errors, []);
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { createServer } = await import('vite');
  const { launchChromium } = await import('../browser-harness.mjs');
  const server = await createServer({ configFile: resolve(import.meta.dirname, 'browser-tier.vite.config.ts'), server: { port: 0, watch: null } });
  await server.listen();
  const browser = await launchChromium();
  try {
    await settingsActions(browser, `http://localhost:${server.config.server.port}`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
  }
}
