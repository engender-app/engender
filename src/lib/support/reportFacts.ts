/* The facts a problem report holds, read from this device and this session. Kept apart
   from problemReport.ts so that the module building the text never imports a store: this
   one picks the few values out and hands them over as plain data. */
import { getLocale } from '$lib/paraglide/runtime';
import { isAndroid } from '$lib/platform';
import { prefs } from '$lib/data/prefs/store.svelte';
import { bootState } from '$lib/stores/boot.svelte';
import { LATEST_SCHEMA_VERSION } from '$lib/data/sqlite/schema-version';
import { accessModeTitle } from '$lib/components/AccessModeSetup.svelte';
import { describeAgent, type ReportFacts } from './problemReport';

export async function currentReportFacts(): Promise<ReportFacts> {
  const { browser, os, device } = await describeAgent(navigator.userAgent, navigator.userAgentData);
  return {
    appVersion: __APP_VERSION__,
    platform: isAndroid() ? 'android' : 'web',
    browser,
    os,
    device,
    // The journal is migrated to this before any screen with About opens; a journal that
    // could not be migrated stops at the boot failure notice instead.
    schema: LATEST_SCHEMA_VERSION,
    accessMode: bootState.accessMode ? accessModeTitle(bootState.accessMode) : '?',
    disguiseOn: prefs.disguise,
    locale: getLocale() === 'pl' ? 'pl' : 'en'
  };
}
