/* Measure Care's text at 390px in English and Polish: the dose days grid's
   header, where fifteen day labels share the column width, and each
   regimen block's words line, where the last and next dose share a line
   and wrap onto two. Report painted boxes and same-row overlaps per group.
   Polish is the long case ("Następna dawka").

   VITE_DEMO=1 npm run build
   node tests/guards/care-dose-days-labels.mjs */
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
  await reporter.block('Care dose days labels', 2, async () => {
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
      await page.waitForSelector('[data-care-dose-days]');
      /* Cells and rings arrive staggered across fifteen columns; wait the stagger out. */
      await page.waitForTimeout(1200);

      const measured = await page.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const groups = [];
        const head = document.querySelector('.dose-days-head');
        if (head) {
          groups.push({
            lane: 'header',
            left: box(head).left,
            width: box(head).width,
            labels: [...head.querySelectorAll('.dose-days-col')].map((col) => {
              const [letter, number] = col.querySelectorAll('span');
              return {
                kind: 'day', what: letter?.textContent ?? '', when: number?.textContent ?? '',
                whatWidth: box(letter).width, whenWidth: box(number).width,
                left: box(letter).left < box(number).left ? box(letter).left : box(number).left,
                right: Math.max(box(letter).right, box(number).right),
                row: 0
              };
            })
          });
        }
        for (const line of document.querySelectorAll('[data-care-regimen-days]')) {
          const top = box(line).top;
          groups.push({
            lane: line.closest('[data-care-regimen-block]')?.dataset.careRegimenBlock ?? 'block',
            left: box(line).left,
            width: box(line).width,
            labels: [...line.querySelectorAll('.care-day')].map((day) => ({
              kind: day.hasAttribute('data-care-last-dose') ? 'lastDose' : 'nextDose',
              what: day.querySelector('.care-day-what')?.textContent ?? '',
              when: day.querySelector('.care-day-when')?.textContent ?? '',
              whatWidth: box(day.querySelector('.care-day-what')).width,
              whenWidth: box(day.querySelector('.care-day-when')).width,
              left: box(day).left,
              right: box(day).right,
              /* A wrapped line puts the next dose on a second row, which may reuse the width. */
              row: Math.round((box(day).top - top) / 20)
            }))
          });
        }
        return groups;
      });

      console.log(`\n=== ${locale} at 390px ===`);
      let localeCollisions = 0;
      for (const group of measured) {
        console.log(`group "${group.lane}" - ${group.width.toFixed(1)}px`);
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
        for (const label of group.labels) {
          if (label.right > (group.left ?? 0) + group.width + 0.5) {
            collisions += 1;
            console.log(`  OVERFLOW ${label.kind} "${label.what}" past the group's right edge`);
          }
        }
        localeCollisions += collisions;
        if (collisions === 0) console.log('  no two labels on one row overlap, none runs past its group');
      }
      if (localeCollisions > 0 || measured.length === 0) {
        reporter.fail(`${locale} Care dose days labels`, `${localeCollisions} collisions or overflows across ${measured.length} measured groups`);
      } else {
        reporter.ok(`${locale} Care dose days labels do not overlap`);
      }
    }

  });
} finally {
  await page.close().catch(error => reporter.fail('Close Care page', error));
  await browser.close().catch(error => reporter.fail('Close Care browser', error));
  await app.close().catch(error => reporter.fail('Close Care server', error));
  reporter.finish('Care dose days labels passed');
}
