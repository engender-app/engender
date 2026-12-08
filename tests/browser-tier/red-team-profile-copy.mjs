/* Red-team probes H2 and H3 against the production build (run `npm run build`
   first). Needs a short real TMPDIR, e.g. `TMPDIR=/tmp/rt node ...`.

   H2: set up a PIN journal in profile A, copy the whole profile directory to
       B, and unlock in B with the right PIN. Records whether the web device
       key (an IndexedDB CryptoKey) travelled with the copy.
   H3: enter wrong PINs, delete `engender-pin-attempts` from localStorage and
       reload; records whether the throttle came back.

   Prints one JSON object. Does not assert: the outcome is the finding. */
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { launchPersistentChromium } from '../browser-harness.mjs';

const PIN = '1357';
const WRONG = '2468';
const root = mkdtempSync(join(tmpdir(), 'rt-'));
const server = await preview({ preview: { port: 47831, strictPort: true } });
const origin = 'http://localhost:47831';
const out = {};

async function open(dir) {
  const ctx = await launchPersistentChromium(dir, { viewport: { width: 440, height: 940 }, locale: 'en-US', reducedMotion: 'reduce' });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.setDefaultTimeout(30000);
  return { ctx, page };
}

async function pad(page, digits) {
  for (const d of digits) await page.locator(`[data-key="${d}"]`).click();
}

async function setupPin(page) {
  await page.goto(origin, { waitUntil: 'networkidle' });
  for (let i = 0; i < 12 && !(await page.locator('[data-access-modes]').count()); i++) {
    await page.locator('[data-next]').click();
    await page.waitForTimeout(350);
  }
  await page.locator('[data-list-row="pin"]').click();
  await page.locator('[data-access-continue]').click();
  await pad(page, PIN);
  await page.waitForTimeout(800);
  await pad(page, PIN);
  await page.locator('[data-app-root][data-boot="ready"], [data-next]').first().waitFor({ timeout: 60000 });
  for (let i = 0; i < 12 && (await page.locator('[data-next]').count()); i++) {
    await page.locator('[data-next]').click();
    await page.waitForTimeout(300);
  }
  await page.locator('[data-finish]').click();
  await page.locator('[data-home-hello]').waitFor();
}

try {
  // ---- H2
  const dirA = join(root, 'A');
  mkdirSync(dirA);
  let { ctx, page } = await open(dirA);
  await setupPin(page);
  out.h2_setup = { mode: await page.evaluate(() => localStorage.getItem('engender-boot-access-mode')) };
  await ctx.close();

  const dirB = join(root, 'B');
  cpSync(dirA, dirB, { recursive: true, filter: (p) => !/Singleton/.test(p) });

  // control: wrong PIN in B must not unlock
  ({ ctx, page } = await open(dirB));
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.locator('[data-key="1"]').waitFor();
  const t0 = Date.now();
  await pad(page, WRONG);
  await page.waitForTimeout(3000);
  out.h2_wrong_pin_in_copy = { unlocked: (await page.locator('[data-home-hello]').count()) > 0, text: (await page.locator('body').innerText()).slice(0, 160) };
  // right PIN in the copy (after the throttle, so wait it out if one showed)
  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.removeItem('engender-pin-attempts'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('[data-key="1"]').waitFor();
  const t1 = Date.now();
  await pad(page, PIN);
  let unlocked = false;
  try {
    await page.locator('[data-home-hello]').waitFor({ timeout: 20000 });
    unlocked = true;
  } catch { /* stays on the gate */ }
  out.h2_right_pin_in_copy = {
    unlocked,
    ms: Date.now() - t1,
    gateText: unlocked ? null : (await page.locator('body').innerText()).slice(0, 200)
  };
  await ctx.close();

  // ---- H3 on a fresh copy so profile B's state does not matter
  const dirC = join(root, 'C');
  cpSync(dirA, dirC, { recursive: true, filter: (p) => !/Singleton/.test(p) });
  ({ ctx, page } = await open(dirC));
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.locator('[data-key="1"]').waitFor();
  const attempts = [];
  for (let i = 0; i < 6; i++) {
    if (!(await page.locator('[data-key="1"]').isEnabled().catch(() => false))) {
      attempts.push({ i, padDisabled: true, stored: await page.evaluate(() => localStorage.getItem('engender-pin-attempts')) });
      break;
    }
    await pad(page, WRONG);
    await page.waitForTimeout(1500);
    attempts.push({ i, stored: await page.evaluate(() => localStorage.getItem('engender-pin-attempts')), body: (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 120) });
  }
  out.h3_wrong_attempts = attempts;
  await page.evaluate(() => localStorage.removeItem('engender-pin-attempts'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('[data-key="1"]').waitFor();
  out.h3_after_clear = {
    stored: await page.evaluate(() => localStorage.getItem('engender-pin-attempts')),
    padEnabled: await page.locator('[data-key="1"]').isEnabled(),
    body: (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 160)
  };
  await pad(page, PIN);
  let ok = false;
  try { await page.locator('[data-home-hello]').waitFor({ timeout: 20000 }); ok = true; } catch { /* still gated */ }
  out.h3_right_pin_after_clear_unlocks = ok;
  await ctx.close();
} finally {
  console.log(JSON.stringify(out, null, 1));
  await server.close();
  rmSync(root, { recursive: true, force: true });
}
