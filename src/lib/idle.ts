/* When the browser next has nothing better to do.

   Three callers: boot's two housekeeping passes, which no screen waits for,
   the service-worker registration (pwa/register.ts), and the entry editor
   mounting the step Back leads to ahead of a back gesture, which takes the
   work back when a step change starts first.
   requestIdleCallback is what the platform offers for exactly this, and both platforms have it - Chromium since 47, and the
   Android shell is a Chromium WebView (the app's floor is Chrome 104). The
   fallback is there for a browser that has withheld it, not for a platform
   that lacks it.

   The timeout is a ceiling, not a delay: a page that stays busy would
   otherwise never run the work at all, and housekeeping that only happens on
   idle machines is housekeeping that does not happen. Where the callback is
   missing the same number becomes a plain delay, which is the fallback's whole
   job - be late rather than land on top of the first screen. */

interface IdleWindow {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/** How long the work may be held back before it runs anyway. */
const IDLE_TIMEOUT_MS = 3000;

/** Returns a cancel that takes the work back if it has not run yet. */
export function whenIdle(run: () => void): () => void {
  // Called as a method rather than through a saved reference: a detached
  // platform function is an illegal invocation in some engines.
  const idle = globalThis as IdleWindow;
  if (idle.requestIdleCallback) {
    const handle = idle.requestIdleCallback(() => run(), { timeout: IDLE_TIMEOUT_MS });
    return () => idle.cancelIdleCallback?.(handle);
  }
  const timer = setTimeout(run, IDLE_TIMEOUT_MS);
  return () => clearTimeout(timer);
}
