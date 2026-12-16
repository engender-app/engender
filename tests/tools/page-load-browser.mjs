import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { preview } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

const previewServer = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const local = `http://127.0.0.1:${previewServer.httpServer.address().port}`;
const production = 'https://journal.engender.app';
const browser = await launchChromium();
const context = await browser.newContext({ serviceWorkers: 'block' });
const counts = [];
await context.route(`${production}/**`, async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.pathname.startsWith('/_stats/')) {
    counts.push({ url: request.url(), method: request.method(), body: request.postData(), headers: request.headers() });
    await route.fulfill({ status: 204 });
  } else {
    const response = await route.fetch({ url: `${local}${url.pathname}${url.search}` });
    await route.fulfill({ response });
  }
});
try {
  const page = await context.newPage();
  await page.goto(`${production}/search?q=synthetic-private-query`);
  await page.waitForLoadState('networkidle');
  await delay(1000);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await delay(1000);
  // Only the website is counted. The journal sends nothing on opening or reload.
  assert.deepEqual(counts, [], 'the journal must not send a page-opening count');
  console.log('App page counts: none sent on opening or reload.');
} finally {
  await browser.close();
  await new Promise(resolve => previewServer.httpServer.close(resolve));
}
