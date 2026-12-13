/* The provider fields on labs and hair removal suggest the people the appointments keep: two
   letters of a saved provider offer it, a tap or the keyboard fills the field with its name, and
   nothing but the field's text is what the form holds. Needs a build made with VITE_DEMO=1 (the
   demo unlocks itself and holds a provider, the psychologist). The root argument is the checkout
   whose build/ is served, so the same check runs against a base build:
   node tests/browser-tier/provider-suggestions.mjs [root] */
import assert from 'node:assert/strict';
import { launchBrowser } from '../browser-harness.mjs';
import { serveBuild } from '../serve-build.mjs';

const server = await serveBuild(process.argv[2] ?? '.');
const origin = `http://localhost:${server.httpServer.address().port}`;
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const fields = [
  { route: '/care/labs', input: '#lab-provider' },
  { route: '/body/hair-removal', input: '#hair-removal-provider' }
];

try {
  for (const { route, input } of fields) {
    await page.goto(`${origin}${route}`);
    await page.waitForSelector('[data-app-root][data-boot="ready"]');
    await page.locator('[data-add]').click();
    await page.waitForSelector(input);
    assert.equal(await page.locator('[data-provider-suggestion]').count(), 0, `${route}: nothing offered before typing`);

    await page.locator(input).fill('p');
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished'));
    assert.equal(await page.locator('[data-provider-suggestion]').count(), 0, `${route}: one letter offers nothing`);

    await page.locator(input).fill('psych');
    const chip = page.locator('[data-provider-suggestion]');
    await chip.first().waitFor({ timeout: 5000 }).catch(() => {}); // the count assert below names the failure
    assert.equal(await chip.count(), 1, `${route}: two letters of a saved provider offer it`);
    const name = await chip.first().getAttribute('data-provider-suggestion');
    assert.ok(/psycholo/i.test(name ?? ''), `${route}: offered ${name}`);

    // A screen reader hears that one suggestion is offered, and focus has not moved.
    await page.waitForFunction(() => document.querySelector('[data-announce]')?.textContent?.trim() === '1 suggestion');
    assert.equal(await page.evaluate(() => document.activeElement?.id), input.slice(1), `${route}: the announcement leaves focus in the field`);

    // The keyboard reaches the chip straight after the field, and Enter fills it.
    await page.locator(input).focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-provider-suggestion')), name, `${route}: Tab from the field lands on the suggestion`);
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.id), input.slice(1), `${route}: focus returns to the field`);
    assert.equal(await page.locator(input).inputValue(), name, `${route}: the chip fills the field with the saved name`);
    await page.waitForFunction(() => document.querySelectorAll('[data-provider-suggestion]').length === 0);
    console.log(`PASS ${route}: "psych" offers ${name}, Tab then Enter fills it, the offer closes`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close().catch(() => {});
}
