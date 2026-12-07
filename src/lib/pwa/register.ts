import { dev, version } from '$app/environment';
import { base } from '$app/paths';
import { whenIdle } from '$lib/idle';
import { isNative } from '$lib/platform';
import { SHELL_CACHE_PREFIX } from './shell-assets';
import { CLIENT_RELEASE } from './sw-messages';
import { checkForNewerRelease as checkWatchedRelease, watchForUpdates } from './update';

let scheduled = false;
let registrationRequest: Promise<void> | null = null;

/** Register the service worker once, when boot is ready or needs-setup, the
    splash is gone and the browser is idle. Early precaching competes with SQLite WASM
    and first paint. Idle time alone was not late enough: the main thread is idle while
    the network is still busy, so the install began about a second before the splash left
    and shared the connection with the route chunks the first screen waits for.
    An unlock registers after it reaches ready. One registration keeps one watcher. */
export function registerServiceWorkerAfterBoot(status: string): void {
  if (scheduled || (status !== 'ready' && status !== 'needs-setup')) return;
  scheduled = true;
  afterSplash(() => whenIdle(registerServiceWorker));
}

/** Runs now when no splash is up (no document, or already removed), otherwise
    when app.html's first frame has left and lib/splash.ts has taken it out. */
function afterSplash(run: () => void): void {
  const root = typeof document === 'undefined' ? undefined : document.documentElement;
  if (!root || root.dataset.splash === undefined) return run();
  const watch = new MutationObserver(() => {
    if (root.dataset.splash !== undefined) return;
    watch.disconnect();
    run();
  });
  watch.observe(root, { attributes: true, attributeFilter: ['data-splash'] });
}

/** Installs the offline shell, which is also what makes the app installable: without a
    worker Chromium offers no install prompt. Then watches for the next release.

    Not in development, where the precached shell would be served ahead of every edit and no
    change would reach the browser until the worker was unregistered by hand.

    Not on Android either. Neither half of what this does has a job there: every asset the
    WebView loads is already a local file inside the APK, so there is no offline shell to
    build, and a new release arrives as an APK rather than as a worker script, so there is
    no update to watch for. Registering anyway copied about 50 MB of the app's own assets
    into WebView cache storage - a second copy of what was already on the device. */
function registerServiceWorker(): void {
  void ensureServiceWorkerRegistration().catch(() => {
    /* Background registration failure leaves the journal usable online. */
  });
}

/** Recovery is an explicit action, so it does not wait for boot or idle time.
    It shares registration with normal boot to install only one watcher. */
export async function checkForNewerRelease(): Promise<boolean> {
  if (!(await ensureServiceWorkerRegistration())) return false;
  const found = await checkWatchedRelease();
  // Chromium can resolve update() offline without finding a release.
  if (!found && navigator.onLine === false) throw new Error('Cannot check for a newer release while offline');
  return found;
}

async function ensureServiceWorkerRegistration(): Promise<boolean> {
  if (dev || !('serviceWorker' in navigator)) return false;
  if (isNative()) {
    removeNativeServiceWorker();
    return false;
  }

  registrationRequest ??= navigator.serviceWorker
    .register(`${base}/service-worker.js`, { updateViaCache: 'none' })
    .then((registration) => {
      // Controller takeover does not change the document's compiled release.
      const reportRelease = () => {
        (navigator.serviceWorker.controller ?? registration.active)?.postMessage({ type: CLIENT_RELEASE, version });
      };
      reportRelease();
      navigator.serviceWorker.addEventListener('controllerchange', reportRelease);
      watchForUpdates(registration, {
        onControllerChange: (listener) => {
          navigator.serviceWorker.addEventListener('controllerchange', listener);
          return () => navigator.serviceWorker.removeEventListener('controllerchange', listener);
        },
        reload: () => location.reload()
      });

      /* An installed app can stay open for days without a navigation, and a
         navigation is the only thing that makes the browser re-fetch the
         worker script on its own - so an app nobody closes would never learn
         that a release exists. Asked on the way back to the tab rather than
         on a timer, because that is the moment a person is about to use the
         app and an update found then is one they can act on. Cheap:
         updateViaCache: 'none' makes it a conditional request for one small
         file, and finding nothing new costs a 304. */
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          reportRelease();
          void registration.update().catch(() => {});
        }
      });
    })
    .catch((error) => {
      registrationRequest = null;
      throw error;
    });
  await registrationRequest;
  return true;
}

/** Undoes an install made before the rule above existed. Leaving that worker
    in place would be worse than the storage it wastes: it goes on answering
    navigations from the release it precached, so the WebView would keep
    showing the old app after an APK update had replaced the assets underneath
    it. Its caches go with it, and they are the ~50 MB second copy of the APK's
    own assets that this early return exists to stop making.

    A no-op on an install that never had one, which is every install from here.
    Nothing is awaited or reported: a WebView that will not give up its worker
    is not something a person can act on, and the app opens either way. */
function removeNativeServiceWorker() {
  void navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => {});

  /* Only this app's own caches, by the same prefix the worker deletes by:
     another key on this origin would belong to something that is not ours. */
  if (typeof caches === 'undefined') return;
  void caches
    .keys()
    .then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith(SHELL_CACHE_PREFIX)).map((key) => caches.delete(key)))
    )
    .catch(() => {});
}
