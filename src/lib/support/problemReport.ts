/* The problem report a person sends from About.

   It is built from the few facts below and nothing else. This module imports no journal,
   preference store or boot state, so it cannot reach entries, tags, counts or the list of
   areas a person shows: the caller hands it plain values (problemReport.test.ts checks the
   import list). The app sends nothing itself. The person's own mail app does, from a
   mailto draft, or they copy the text. */
import { m } from '$lib/paraglide/messages';

export const SUPPORT_ADDRESS = 'help@engender.app';

type Locale = 'en' | 'pl';

export interface ReportFacts {
  appVersion: string;
  platform: 'web' | 'android';
  /** "Firefox 133.0" on the web, "WebView 131.0.6778.39" on Android. */
  browser: string;
  os: string;
  schema: number;
  /** The access mode's name as the app shows it. */
  accessMode: string;
  disguiseOn: boolean;
  locale: Locale;
}

const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', pl: 'Polski' };

/** The report exactly as the sheet shows it and the mail carries it. */
export function problemReportText(facts: ReportFacts): string {
  const locale = { locale: facts.locale };
  const line = (label: string, value: string) => `${label}: ${value}`;
  // On Android the engine is the system WebView, and its version sits on its own line.
  const [engine, engineVersion] = facts.browser.startsWith('WebView ')
    ? ['WebView', facts.browser.slice('WebView '.length)]
    : [m.problem_report_line_browser({}, locale), facts.browser];
  return [
    line(m.problem_report_line_version({}, locale), facts.appVersion),
    line(m.problem_report_line_platform({}, locale), facts.platform === 'android' ? 'Android' : 'Web'),
    line(engine, engineVersion),
    line(m.problem_report_line_system({}, locale), facts.os),
    line(m.problem_report_line_schema({}, locale), String(facts.schema)),
    line(m.problem_report_line_access({}, locale), facts.accessMode),
    line(m.problem_report_line_disguise({}, locale), facts.disguiseOn ? m.on({}, locale) : m.off({}, locale)),
    line(m.language({}, locale), LANGUAGE_NAMES[facts.locale]),
    '',
    `${m.problem_report_line_what_happened({}, locale)}:`,
    ''
  ].join('\n');
}

/** A mail draft to support with the report as its body. RFC 6068 wants CRLF line breaks. */
export function problemReportMailto(text: string, locale: Locale): string {
  const subject = encodeURIComponent(m.problem_report_subject({ appName: m.app_name() }, { locale }));
  const body = encodeURIComponent(text.replaceAll('\n', '\r\n'));
  return `mailto:${SUPPORT_ADDRESS}?subject=${subject}&body=${body}`;
}

interface AgentHints {
  getHighEntropyValues(hints: readonly string[]): Promise<{
    platform?: string;
    platformVersion?: string;
    fullVersionList?: { brand: string; version: string }[];
  }>;
}

/* Brands Chromium lists that say nothing about which browser this is. */
const GENERIC_BRANDS = /not.?a.?brand|^chromium$/i;

/** The browser and system, read from the user agent. Chromium freezes the version and
    system numbers in its user agent, so its client hints are asked first where they exist;
    a refusal falls back to the user agent. */
export async function describeAgent(ua: string, hints?: AgentHints | null): Promise<{ browser: string; os: string }> {
  const android = /Android (\d+(?:\.\d+)*)/.exec(ua);
  if (/; wv\)/.test(ua) && android) {
    const chrome = /Chrome\/([\d.]+)/.exec(ua);
    return { browser: `WebView ${chrome?.[1] ?? '?'}`, os: `Android ${android[1]}` };
  }
  let browser = fromUserAgent(ua);
  let os = systemFromUserAgent(ua);
  if (hints) {
    try {
      const values = await hints.getHighEntropyValues(['platform', 'platformVersion', 'fullVersionList']);
      const brands = values.fullVersionList ?? [];
      const named = brands.find((b) => !GENERIC_BRANDS.test(b.brand)) ?? brands.find((b) => /chromium/i.test(b.brand));
      if (named) browser = `${named.brand} ${named.version}`;
      if (values.platform) os = systemFromHints(values.platform, values.platformVersion ?? '');
    } catch {
      // A refused hint leaves the user agent's reading, which is still an answer.
    }
  }
  return { browser, os };
}

function fromUserAgent(ua: string): string {
  const pick = (re: RegExp, name: string) => {
    const found = re.exec(ua);
    return found ? `${name} ${found[1]}` : null;
  };
  return (
    pick(/Firefox\/([\d.]+)/, 'Firefox') ??
    pick(/Edg\/([\d.]+)/, 'Microsoft Edge') ??
    pick(/Chrome\/([\d.]+)/, 'Chrome') ??
    pick(/Version\/([\d.]+).*Safari\//, 'Safari') ??
    '?'
  );
}

function systemFromUserAgent(ua: string): string {
  const android = /Android (\d+(?:\.\d+)*)/.exec(ua);
  if (android) return `Android ${android[1]}`;
  if (/iPhone|iPad/.test(ua)) return 'iOS';
  if (/Windows/.test(ua)) return 'Windows';
  // macOS froze its user agent at 10_15_7, so the number there says nothing.
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return '?';
}

function systemFromHints(platform: string, version: string): string {
  // Windows reports 13 and up for Windows 11, and 1 to 10 for Windows 10.
  if (platform === 'Windows') {
    const major = Number(version.split('.')[0]);
    return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows';
  }
  return version ? `${platform} ${version}` : platform;
}
