export const demoTime = new Date('2026-10-12T20:15:00Z');

export async function startDemoTimer(page) {
  // Replace the fixture's nine-hour session with one that started 42 minutes ago.
  const timer = page.locator('[data-wear-running-tile]');
  await timer.locator('[data-wear-stop]').click();
  await timer.waitFor({ state: 'detached' });
  await page.locator('[data-nav-fab]').click();
  await page.locator('[data-choose="wear"]:enabled').click();
  await timer.waitFor();
  await page.clock.setFixedTime(new Date(demoTime.getTime() + 42 * 60_000));
}

/* The landing page shows one live panel. Today's own editor holds the switch
   for each; calling this twice puts the dose panel back. Starts on Today. */
export async function toggleDosePanel(page) {
  await page.locator('[data-edit-today]').click();
  await page.locator('[data-edit-tile="dose-panel"]').getByRole('switch').click();
  await new Promise((done) => setTimeout(done, 500));
  await page.locator('[data-edit-done]').click();
}

export async function waitForDemoPanels(page) {
  await page.locator('[data-wear-running-tile]').waitFor();
  await page.locator('[data-dose-panel-tile][data-weight="row"]').waitFor();
  await page.locator('[data-wear-duration-cue]').waitFor({ state: 'detached' });
}
