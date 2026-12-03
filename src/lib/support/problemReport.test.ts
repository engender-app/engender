/* problemReport.ts: the text a person sends from About. It carries the few
   facts support needs to place a defect and nothing a journal holds. */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, vi } from 'vitest';

// vitest.config.ts (node tier) has no `$lib` alias; see dayAheadRows.test.ts.
vi.mock('$lib/paraglide/messages', async () => await import('../paraglide/messages.js'));
const { describeAgent, problemReportText, problemReportMailto, SUPPORT_ADDRESS } = await import('./problemReport.ts');
const { persona, demoPreferences } = await import('../data/demo/persona.ts');

const FACTS = {
  appVersion: '1.3.0',
  platform: 'android' as const,
  browser: 'WebView 131.0.6778.39',
  os: 'Android 14',
  schema: 125,
  accessMode: 'PIN',
  disguiseOn: true,
  locale: 'en' as const
};

test('holds the agreed lines in order, and an empty line to fill in', () => {
  const lines = problemReportText(FACTS).split('\n');
  assert.deepEqual(lines, [
    'Version: 1.3.0',
    'Platform: Android',
    'WebView: 131.0.6778.39',
    'System: Android 14',
    'Database schema: 125',
    'Access: PIN',
    'Disguise: on',
    'Language: English',
    '',
    'What happened:',
    ''
  ]);
});

test('names the browser on the web and speaks the app language', () => {
  const text = problemReportText({ ...FACTS, platform: 'web', browser: 'Firefox 133.0', os: 'Linux', disguiseOn: false, locale: 'pl' });
  assert.match(text, /^Wersja: 1\.3\.0$/m);
  assert.match(text, /^Przeglądarka: Firefox 133\.0$/m);
  assert.match(text, /^Kamuflaż: wył\.$/m);
  assert.match(text, /^Język: Polski$/m);
  assert.doesNotMatch(text, /WebView/);
});

test('reads the browser and system from the user agent and its hints', async () => {
  const webview =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36';
  assert.deepEqual(await describeAgent(webview), { browser: 'WebView 131.0.6778.39', os: 'Android 14' });

  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
  assert.deepEqual(await describeAgent(firefox), { browser: 'Firefox 133.0', os: 'Linux' });

  const safari =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  assert.deepEqual(await describeAgent(safari), { browser: 'Safari 18.1', os: 'macOS' });

  // Chromium freezes its user agent, so the hints carry the real numbers.
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const hints = {
    getHighEntropyValues: async () => ({
      platform: 'Windows',
      platformVersion: '15.0.0',
      fullVersionList: [
        { brand: 'Not_A Brand', version: '24.0.0.0' },
        { brand: 'Chromium', version: '131.0.6778.86' },
        { brand: 'Microsoft Edge', version: '131.0.2903.70' }
      ]
    })
  };
  assert.deepEqual(await describeAgent(chrome, hints), { browser: 'Microsoft Edge 131.0.2903.70', os: 'Windows 11' });

  const refused = { getHighEntropyValues: async () => Promise.reject(new Error('no')) };
  assert.deepEqual(await describeAgent(chrome, refused), { browser: 'Chrome 131.0.0.0', os: 'Windows' });
});

test('the mail draft goes to the support address with the shown text as its body', () => {
  const text = problemReportText(FACTS);
  const url = new URL(problemReportMailto(text, 'en'));
  assert.equal(url.protocol, 'mailto:');
  assert.equal(decodeURIComponent(url.pathname), SUPPORT_ADDRESS);
  assert.equal(SUPPORT_ADDRESS, 'help@engender.app');
  const params = new URLSearchParams(url.search.replaceAll('+', '%2B'));
  assert.equal(params.get('body')?.replaceAll('\r\n', '\n'), text);
  assert.match(params.get('subject') ?? '', /engender/);
});

/* The report over a populated journal. The node tier cannot open a real
   journal, so the demo persona stands in for one: every string it would
   write (entries, tags, area and era names, notes) and every count of it
   must be absent from a report built while that journal is the open one. */
test('a report over the demo persona carries none of its content or counts', () => {
  const journalStrings = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === 'string') {
      if (value.trim().length >= 4) journalStrings.add(value.trim());
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(walk);
    }
  };
  for (const locale of ['en', 'pl'] as const) walk(persona(20000, locale));
  walk(demoPreferences(20000));
  assert.ok(journalStrings.size > 100, `the persona should be a populated journal, got ${journalStrings.size} strings`);

  for (const locale of ['en', 'pl'] as const) {
    const text = problemReportText({ ...FACTS, locale });
    for (const s of journalStrings) assert.ok(!text.includes(s), `journal text in the report: ${JSON.stringify(s)}`);
    // Every number in the report belongs to a fact it was given.
    const allowed = [FACTS.appVersion, FACTS.browser, FACTS.os, String(FACTS.schema)].join(' ');
    for (const n of text.match(/\d+/g) ?? []) assert.ok(allowed.includes(n), `a number the facts did not hold: ${n}`);
  }
});

test('the report module cannot reach the journal', () => {
  const source = readFileSync(new URL('./problemReport.ts', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.deepEqual(imports, ['$lib/paraglide/messages']);
});
