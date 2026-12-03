/* Measure three Polish care lanes at 390px. Report painted caption
   boxes and same-row overlaps per lane and the shared pair at the
   head. Rows may reuse the same horizontal space. careSpine.ts sizes
   for the widest label, Następna dawka.

   VITE_DEMO=1 npm run build
   node tests/guards/care-lane-labels.mjs */
import { preview } from 'vite';
import { createReporter, launchChromium } from '../browser-harness.mjs';

const reporter = createReporter();
const app = await preview({ preview: { port: 0 } });
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 900 }, deviceScaleFactor: 2 });

page.on('pageerror', error => reporter.fail('Care page error', error));

async function settle(path) {
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 30000 });
  if (await page.locator('[data-leave-setup]').count()) {
    await page.locator('[data-leave-setup]').click();
    await page.waitForSelector('[data-home-hello]');
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
  }
}

try {
  await reporter.block('Care captions', 2, async () => {
    await settle('/');
    await page.locator('[data-fill-every-feature]').click();
    await page.waitForURL('**/more', { timeout: 180000 });
    await page.waitForTimeout(1000);

    for (const locale of ['en', 'pl']) {
      await settle('/settings');
      /* setLocale() reloads the page when the language changes. Navigating
         before that reload lands aborts the navigation (net::ERR_ABORTED). */
      const switching = await page.locator('html').getAttribute('lang') !== locale;
      await Promise.all([
        switching ? page.waitForEvent('load') : undefined,
        page.locator(`[data-segment="${locale}"]`).click()
      ]);
      await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 60000 });
      if (await page.locator('html').getAttribute('lang') !== locale) throw new Error(`Language did not switch to ${locale}`);

      await settle('/care');
      await page.waitForSelector('[data-care-rail]');
      /* Every caption settles on a delay proportional to its distance from the
         middle, so the measurement waits out the longest of them. */
      await page.waitForTimeout(1200);

      const measured = await page.evaluate(() => {
        const trackOf = (el) => el.closest('.care-head, .care-lane-track');
        const groups = [];
        const seen = new Map();
        for (const mark of document.querySelectorAll('[data-care-mark]')) {
          const track = trackOf(mark);
          const lane = track.closest('.care-lane')?.dataset.careLane ?? 'shared';
          if (!seen.has(track)) {
            const group = { lane, width: track.getBoundingClientRect().width, labels: [] };
            seen.set(track, group);
            groups.push(group);
          }
          const box = mark.getBoundingClientRect();
          const inner = mark.closest('.care-at-inner');
          seen.get(track).labels.push({
            kind: mark.dataset.careMark,
            what: mark.querySelector('.care-what')?.textContent ?? '',
            when: mark.querySelector('.care-when')?.textContent ?? '',
            /* The caption's widest line rather than its box: the box is held
               open to the 44px touch floor, and what collides is the text. */
            whatWidth: mark.querySelector('.care-what')?.getBoundingClientRect().width ?? 0,
            whenWidth: mark.querySelector('.care-when')?.getBoundingClientRect().width ?? 0,
            left: box.left,
            right: box.right,
            row: Number(getComputedStyle(inner).getPropertyValue('--care-row') || 0)
          });
        }
        return groups;
      });

      console.log(`\n=== ${locale} at 390px ===`);
      let localeCollisions = 0;
      for (const group of measured) {
        console.log(`lane "${group.lane}" - rail ${group.width.toFixed(1)}px`);
        for (const label of group.labels) {
          console.log(
            `  row ${label.row}  ${label.kind.padEnd(9)} "${label.what}" ${label.whatWidth.toFixed(1)}px / "${label.when}" ${label.whenWidth.toFixed(1)}px  box ${label.left.toFixed(1)}..${label.right.toFixed(1)}`
          );
        }
        const sorted = [...group.labels].sort((a, b) => a.left - b.left);
        let collisions = 0;
        for (let i = 1; i < sorted.length; i++) {
          for (let j = 0; j < i; j++) {
            if (sorted[i].row !== sorted[j].row) continue;
            const overlap = Math.min(sorted[i].right, sorted[j].right) - Math.max(sorted[i].left, sorted[j].left);
            if (overlap > 0) {
              collisions += 1;
              console.log(`  COLLISION ${sorted[j].kind} / ${sorted[i].kind} on row ${sorted[i].row}: ${overlap.toFixed(1)}px`);
            }
          }
        }
        localeCollisions += collisions;
        if (collisions === 0) console.log('  no two captions on one row overlap');
      }
      if (localeCollisions > 0 || measured.length === 0) {
        reporter.fail(`${locale} Care captions`, `${localeCollisions} collisions across ${measured.length} measured tracks`);
      } else {
        reporter.ok(`${locale} Care captions do not overlap`);
      }
    }

  });
} finally {
  await page.close().catch(error => reporter.fail('Close Care page', error));
  await browser.close().catch(error => reporter.fail('Close Care browser', error));
  await app.close().catch(error => reporter.fail('Close Care server', error));
  reporter.finish('Care captions passed');
}
