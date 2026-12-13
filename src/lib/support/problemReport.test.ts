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
  browser: '131.0.6778.39',
  os: 'Android 14.0.0 (build AP2A.240805.005, arm64)',
  device: 'Pixel 7',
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
    'Device: Pixel 7',
    'WebView: 131.0.6778.39',
    'System: Android 14.0.0 (build AP2A.240805.005, arm64)',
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
  const text = problemReportText({ ...FACTS, platform: 'web', browser: 'Firefox 133.0', os: 'Linux (x86_64)', device: '', disguiseOn: false, locale: 'pl' });
  assert.match(text, /^Wersja: 1\.3\.0$/m);
  assert.match(text, /^Przeglądarka: Firefox 133\.0$/m);
  assert.match(text, /^Kamuflaż: wył\.$/m);
  assert.match(text, /^Język: Polski$/m);
  assert.doesNotMatch(text, /WebView/);
});

test('reads the browser, system and device from the user agent and its hints', async () => {
  const webview =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36';
  assert.deepEqual(await describeAgent(webview), { browser: '131.0.6778.39', os: 'Android 14 (build AP2A.240805.005)', device: 'Pixel 7' });
  // The hints carry the full Android version where the user agent has only the major.
  const webviewHints = {
    getHighEntropyValues: async () => ({ platform: 'Android', platformVersion: '14.0.0', model: 'Pixel 7', architecture: 'arm', bitness: '64' })
  };
  assert.deepEqual(await describeAgent(webview, webviewHints), {
    browser: '131.0.6778.39',
    os: 'Android 14.0.0 (build AP2A.240805.005, arm64)',
    device: 'Pixel 7'
  });

  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
  assert.deepEqual(await describeAgent(firefox), { browser: 'Firefox 133.0', os: 'Linux (x86_64)', device: '' });

  const firefoxWindows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
  assert.deepEqual(await describeAgent(firefoxWindows), { browser: 'Firefox 133.0', os: 'Windows (NT 10.0, x64)', device: '' });

  const firefoxAndroid = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
  assert.deepEqual(await describeAgent(firefoxAndroid), { browser: 'Firefox 133.0', os: 'Android 14', device: '' });

  const safari =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  assert.deepEqual(await describeAgent(safari), { browser: 'Safari 18.1', os: 'macOS', device: '' });

  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  assert.deepEqual(await describeAgent(iphone), { browser: 'Safari 18.1', os: 'iOS 18.1', device: 'iPhone' });

  // Chromium freezes its user agent, so the hints carry the real numbers.
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const hints = {
    getHighEntropyValues: async () => ({
      platform: 'Windows',
      platformVersion: '15.0.0',
      architecture: 'x86',
      bitness: '64',
      model: '',
      fullVersionList: [
        { brand: 'Not_A Brand', version: '24.0.0.0' },
        { brand: 'Chromium', version: '131.0.6778.86' },
        { brand: 'Microsoft Edge', version: '131.0.2903.70' }
      ]
    })
  };
  assert.deepEqual(await describeAgent(chrome, hints), { browser: 'Microsoft Edge 131.0.2903.70', os: 'Windows 11 (15.0.0, x86_64)', device: '' });

  const mac = {
    getHighEntropyValues: async () => ({ platform: 'macOS', platformVersion: '14.5.0', architecture: 'arm', bitness: '64', model: '' })
  };
  assert.equal((await describeAgent(safari.replace('Version/18.1 Safari', 'Chrome/131.0.0.0 Safari'), mac)).os, 'macOS 14.5.0 (arm64)');

  const refused = { getHighEntropyValues: async () => Promise.reject(new Error('no')) };
  assert.deepEqual(await describeAgent(chrome, refused), { browser: 'Chrome 131.0.0.0', os: 'Windows (NT 10.0, x64)', device: '' });
});

test('the device line is there only when the device is known', () => {
  assert.doesNotMatch(problemReportText({ ...FACTS, device: '' }), /^Device:/m);
  assert.match(problemReportText({ ...FACTS, locale: 'pl' }), /^Urządzenie: Pixel 7$/m);
});

test('a last error adds its type, version, day and locations above the line to fill in', () => {
  const lastError = { type: 'TypeError', frames: ['chunks/Bx1.js:1:2345', 'nodes/2.js:4:56'], appVersion: '1.2.0', day: '2026-12-03' };
  const lines = problemReportText(FACTS, lastError).split('\n');
  assert.deepEqual(lines.slice(-7), [
    '',
    'Last error: TypeError (1.2.0, 2026-12-03)',
    '  chunks/Bx1.js:1:2345',
    '  nodes/2.js:4:56',
    '',
    'What happened:',
    ''
  ]);
  assert.ok(problemReportText({ ...FACTS, locale: 'pl' }, lastError).includes('Ostatni błąd: TypeError (1.2.0, 2026-12-03)'));
  assert.equal(problemReportText(FACTS, null), problemReportText(FACTS));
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
  // The seen version is the build's own version, which the report carries
  // as a fact: on a tagged build it equals FACTS.appVersion (v1.3.0's CI).
  const { whatChangedSeenVersion: _seen, ...preferences } = demoPreferences(20000);
  walk(preferences);
  assert.ok(journalStrings.size > 100, `the persona should be a populated journal, got ${journalStrings.size} strings`);

  for (const locale of ['en', 'pl'] as const) {
    const text = problemReportText({ ...FACTS, locale });
    for (const s of journalStrings) assert.ok(!text.includes(s), `journal text in the report: ${JSON.stringify(s)}`);
    // Every number in the report belongs to a fact it was given.
    const allowed = new Set([FACTS.appVersion, FACTS.browser, FACTS.os, FACTS.device, String(FACTS.schema)].join(' ').match(/\d+/g));
    for (const n of text.match(/\d+/g) ?? []) assert.ok(allowed.has(n), `a number the facts did not hold: ${n}`);
  }
});

test('the report module cannot reach the journal', () => {
  const source = readFileSync(new URL('./problemReport.ts', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.deepEqual(imports, ['$lib/paraglide/messages', '../i18n/locales', '$lib/platform', './crashRecord']);
  // And the record's module, whose type it borrows, imports nothing at all.
  const record = readFileSync(new URL('./crashRecord.ts', import.meta.url), 'utf8');
  assert.deepEqual([...record.matchAll(/from\s+['"]([^'"]+)['"]/g)], []);
});
