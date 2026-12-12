import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { createReporter, launchChromium } from './browser-harness.mjs';

// Real app on the dev server. Every typed secret field: hidden at rest, an eye button that
// reveals and hides it again from the pointer and from the keyboard, and hidden again as the
// window leaves (before anything can be drawn from it) and on return.
const server = await createServer({ server: { port: 0, watch: null, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await launchChromium();
const { block, ok, finish } = createReporter();

const toggleOf = (page, field) => page.locator(`${field} ~ [data-secret-toggle]`);
const typeOf = (page, field) => page.locator(field).evaluate(el => el.type);

async function route(page, path) {
  await page.evaluate(async path => {
    const { goto } = await import('/node_modules/@sveltejs/kit/src/runtime/app/navigation.js');
    await goto(path);
  }, path);
}

async function leave(page, how) {
  // The three ways the window goes: Android's task snapshot follows visibility, pagehide and
  // blur. Reads the field in the same task as the event, before anything could paint.
  return page.evaluate(how => {
    if (how === 'visibility') {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    } else window.dispatchEvent(new Event(how));
    return Array.from(document.querySelectorAll('input[data-secret-probe]'), el => el.type);
  }, how);
}

async function back(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** One field through the whole contract. `others` are sibling secret fields on the screen. */
async function exercise(page, name, field) {
  await block(name, 6, async () => {
    const input = page.locator(field);
    const toggle = toggleOf(page, field);
    await input.waitFor();
    assert.equal(await typeOf(page, field), 'password', 'hidden at rest');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    assert.ok((await toggle.getAttribute('aria-label'))?.length, 'the button has a name');
    ok(`${name}: hidden at rest, button named, not pressed`);

    await input.fill('typed secret');
    await toggle.click();
    await page.waitForFunction(sel => document.querySelector(sel).type === 'text', field);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await input.inputValue(), 'typed secret');
    ok(`${name}: pointer reveals, value kept, pressed`);

    await toggle.click();
    await page.waitForFunction(sel => document.querySelector(sel).type === 'password', field);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    ok(`${name}: pointer hides again`);

    await input.focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-secret-toggle')), true, 'Tab from the field lands on the button');
    await page.keyboard.press('Space');
    await page.waitForFunction(sel => document.querySelector(sel).type === 'text', field);
    ok(`${name}: keyboard reaches the button and reveals`);

    await page.evaluate(sel => document.querySelector(sel).setAttribute('data-secret-probe', ''), field);
    const types = await leave(page, 'visibility');
    assert.deepEqual(types, ['password'], 'hidden in the leave event itself');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await back(page);
    await page.waitForTimeout(300);
    assert.equal(await typeOf(page, field), 'password', 'still hidden on return');
    assert.equal(await input.inputValue(), 'typed secret');
    ok(`${name}: hidden in the leave event, hidden on return, value kept`);

    for (const how of ['pagehide', 'blur']) {
      await input.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await page.waitForFunction(sel => document.querySelector(sel).type === 'text', field);
      assert.deepEqual(await leave(page, how), ['password'], `hidden on ${how}`);
    }
    await page.evaluate(sel => document.querySelector(sel).removeAttribute('data-secret-probe'), field);
    ok(`${name}: hidden on pagehide and blur`);
  });
}

async function ready(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  if (await page.locator('[data-leave-setup]').count()) await page.locator('[data-leave-setup]').click();
  return page;
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await ready(context);
  try {
    await route(page, '/settings/passphrase');
    for (const field of ['#current-passphrase', '#new-passphrase', '#new-passphrase-confirm']) await exercise(page, `passphrase change ${field}`, field);

    await route(page, '/settings/export');
    await exercise(page, 'backup password at export', '#exp-pass');
    await exercise(page, 'backup password at import', '#imp-pass');
    await page.locator('[data-change-backup-password]').click();
    await page.waitForSelector('[data-new-backup-password]');
    await exercise(page, 'new backup password', '[data-new-backup-password]');
    await exercise(page, 'repeat backup password', '[data-repeat-backup-password]');
    await page.keyboard.press('Escape');

    await route(page, '/settings/recovery-key');
    await page.locator('[data-make-recovery-key]').click();
    await exercise(page, 'current passphrase before a protection change', '#current-protection-secret');

    await route(page, '/settings/access-mode');
    await page.locator('[data-list-row="passphrase"]').click();
    await page.locator('[data-access-continue]').click();
    await exercise(page, 'passphrase setup', '#am-passphrase');
    await exercise(page, 'passphrase setup confirmation', '#am-passphrase-confirm');

    // Leaving the screen with the field revealed: the next visit starts hidden.
    await route(page, '/settings/passphrase');
    await page.locator('#new-passphrase').waitFor();
    await toggleOf(page, '#new-passphrase').click();
    await page.waitForFunction(() => document.querySelector('#new-passphrase').type === 'text');
    await route(page, '/settings');
    await route(page, '/settings/passphrase');
    await page.locator('#new-passphrase').waitFor();
    await block('screen leave', 1, async () => {
      assert.equal(await typeOf(page, '#new-passphrase'), 'password');
      ok('a revealed field is hidden again when its screen is left and reopened');
    });

    // The session unlock after a lock, then the cold gate after a reload.
    await page.evaluate(async () => {
      const { prefs } = await import('/src/lib/data/prefs/store.svelte.ts');
      prefs.lockAfter = 'immediately';
    });
    await leave(page, 'visibility');
    await back(page);
    await exercise(page, 'session unlock', '#session-passphrase');
    await page.evaluate(async () => {
      const { prefs } = await import('/src/lib/data/prefs/store.svelte.ts');
      prefs.lockAfter = 'restart';
    });
  } finally { await context.close(); }
} finally { await browser.close(); await server.close(); }
finish('every typed secret field reveals, hides, and is hidden on leave and return');
