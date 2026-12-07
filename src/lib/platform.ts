/* Which shell the page runs in: the Android app, the iOS app or a browser.

   The demo bar's phone-frame toggle used to answer this, which meant the
   answer was a review control: nothing could tell a real install from a
   reviewer looking at a 390px frame, and the toggle could not exist in a
   production build. The frame is a viewport preview now and nothing
   outside the demo module reads it.

   Capacitor injects `window.Capacitor` into the WebView it hosts, and only
   the native builds are hosted, so asking it is the honest question. A
   browser has no such global, and that is the whole test - no user-agent
   sniffing, which would guess wrong for a phone browser.

   This is the only module that reads `getPlatform`. Code asks `isNative()`
   by default and `platform() === 'android'` only where behaviour is truly
   Android-only; tests/node/security/platform-guard.test.ts holds that line. */

export type Platform = 'android' | 'ios' | 'web';

interface CapacitorGlobal {
  getPlatform?: () => string;
}

export function platform(): Platform {
  if (typeof window === 'undefined') return 'web';
  const name = (window as { Capacitor?: CapacitorGlobal }).Capacitor?.getPlatform?.();
  return name === 'android' || name === 'ios' ? name : 'web';
}

/** The installed app on either platform, as opposed to the web app. */
export function isNative(): boolean {
  return platform() !== 'web';
}

/** Browser form history and session restore must not keep journal text.
 * The installed apps keep their existing attributes so keyboard suggestions stay available. */
export function journalTextAutocomplete(): 'off' | undefined {
  return isNative() ? undefined : 'off';
}
