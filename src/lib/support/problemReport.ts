/* The problem report a person sends from About.

   It is built from the few facts below and nothing else. This module imports no journal,
   preference store or boot state, so it cannot reach entries, tags, counts or the list of
   areas a person shows: the caller hands it plain values (problemReport.test.ts checks the
   import list). The app sends nothing itself. The person's own mail app does, from a
   mailto draft, or they copy the text. */
import { m } from '$lib/paraglide/messages';
import type { Platform } from '$lib/platform';
import type { CrashRecord } from './crashRecord';

export const SUPPORT_ADDRESS = 'help@engender.app';

type Locale = 'en' | 'pl';

export interface ReportFacts {
  appVersion: string;
  platform: Platform;
  /** "Firefox 133.0" on the web; on Android the system WebView's version alone. */
  browser: string;
  os: string;
  /** The phone's model; empty where the browser names none, as on every desktop. */
  device: string;
  schema: number;
  /** The access mode's name as the app shows it. */
  accessMode: string;
  disguiseOn: boolean;
  locale: Locale;
}

const PLATFORM_NAMES: Record<Platform, string> = { android: 'Android', ios: 'iOS', web: 'Web' };
const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', pl: 'Polski' };

/** The report exactly as the sheet shows it and the mail carries it. A `lastError`
    (crashRecord.ts) goes in as its own block before the line to fill in: type, the version
    and day it happened, then one code location a line. */
export function problemReportText(facts: ReportFacts, lastError?: CrashRecord | null): string {
  const locale = { locale: facts.locale };
  const line = (label: string, value: string) => `${label}: ${value}`;
  return [
    line(m.problem_report_line_version({}, locale), facts.appVersion),
    line(m.problem_report_line_platform({}, locale), PLATFORM_NAMES[facts.platform]),
    ...(facts.device ? [line(m.problem_report_line_device({}, locale), facts.device)] : []),
    // On Android the page runs in the system WebView, which is what support needs the version of.
    line(facts.platform !== 'web' ? 'WebView' : m.problem_report_line_browser({}, locale), facts.browser),
    line(m.problem_report_line_system({}, locale), facts.os),
    line(m.problem_report_line_schema({}, locale), String(facts.schema)),
    line(m.problem_report_line_access({}, locale), facts.accessMode),
    line(m.problem_report_line_disguise({}, locale), facts.disguiseOn ? m.on({}, locale) : m.off({}, locale)),
    line(m.language({}, locale), LANGUAGE_NAMES[facts.locale]),
    ...(lastError
      ? [
          '',
          line(m.problem_report_line_last_error({}, locale), `${lastError.type} (${lastError.appVersion}, ${lastError.day})`),
          ...lastError.frames.map((frame) => `  ${frame}`)
        ]
      : []),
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

/* Brands Chromium lists that say nothing about which browser this is. */
const GENERIC_BRANDS = /not.?a.?brand|^chromium$/i;

type HintValues = Awaited<ReturnType<NavigatorUAData['getHighEntropyValues']>>;

/** The browser, system and device, read from the user agent. Chromium freezes the version,
    system and model in its user agent, so its client hints are asked first where they
    exist; a refusal falls back to the user agent. `device` is empty where neither names
    one, which is every desktop. */
export async function describeAgent(
  ua: string,
  hints?: NavigatorUAData | null
): Promise<{ browser: string; os: string; device: string }> {
  let values: HintValues = {};
  if (hints) {
    try {
      values = await hints.getHighEntropyValues(['platform', 'platformVersion', 'fullVersionList', 'model', 'architecture', 'bitness']);
    } catch {
      // A refused hint leaves the user agent's reading.
    }
  }
  const webview = /; wv\)/.test(ua);
  const brands = values.fullVersionList ?? [];
  const named = brands.find((b) => !GENERIC_BRANDS.test(b.brand)) ?? brands.find((b) => /chromium/i.test(b.brand));
  // In the Android WebView the brand list names Chrome or nothing useful, so its version is the Chrome token.
  const browser = webview ? (/Chrome\/([\d.]+)/.exec(ua)?.[1] ?? '?') : named ? `${named.brand} ${named.version}` : fromUserAgent(ua);
  return { browser, os: system(ua, values), device: values.model || deviceFromUserAgent(ua) };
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

/** "Android 14.0.0 (build AP2A.240805.005, arm64)": the system's name and version, then
    what else narrows it down: the Android build id (which dates the security patch) and the
    processor architecture. Firefox and Safari freeze or leave out some of these numbers,
    and then the report says less. */
function system(ua: string, values: HintValues): string {
  const details: string[] = [];
  const build = /\bBuild\/([^;)\s]+)/.exec(ua)?.[1];
  if (build) details.push(`build ${build}`);
  let name: string;
  const android = /Android (\d+(?:\.\d+)*)/.exec(ua)?.[1];
  const windowsNt = /Windows NT ([\d.]+)/.exec(ua)?.[1];
  const ios = /(?:iPhone|iPad|CPU) OS (\d+(?:_\d+)*)/.exec(ua)?.[1];
  if (values.platform === 'Windows' && values.platformVersion) {
    // Windows reports 13 and up for Windows 11, and 1 to 10 for Windows 10.
    name = `${Number(values.platformVersion.split('.')[0]) >= 13 ? 'Windows 11' : 'Windows 10'}`;
    details.push(values.platformVersion);
  } else if (values.platform && values.platformVersion) {
    name = `${values.platform} ${values.platformVersion}`;
  } else if (android) {
    name = `Android ${android}`;
  } else if (ios) {
    name = `iOS ${ios.replaceAll('_', '.')}`;
  } else if (windowsNt) {
    // NT 10.0 is both Windows 10 and 11; only Chromium's hints tell them apart.
    name = 'Windows';
    details.push(`NT ${windowsNt}`);
  } else if (/Mac OS X/.test(ua)) {
    // Every browser freezes macOS at 10.15 in the user agent, so the number says nothing.
    name = 'macOS';
  } else if (/CrOS/.test(ua)) {
    name = 'ChromeOS';
  } else if (/Linux/.test(ua)) {
    name = 'Linux';
  } else {
    name = values.platform || '?';
  }
  if (values.architecture) details.push(`${values.architecture === 'x86' ? 'x86_' : values.architecture}${values.bitness ?? ''}`);
  else {
    const arch = /\b(x86_64|x64|aarch64|arm64|i686)\b/.exec(ua)?.[1];
    if (arch && !android) details.push(arch);
  }
  return details.length ? `${name} (${details.join(', ')})` : name;
}

/** The model an Android user agent names before its build id, or the Apple device kind. */
function deviceFromUserAgent(ua: string): string {
  const android = /Android [^;)]+;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?\s*[;)]/.exec(ua)?.[1]?.trim();
  if (android && android !== 'Mobile' && android !== 'K') return android;
  return /\b(iPhone|iPad)\b/.exec(ua)?.[1] ?? '';
}
