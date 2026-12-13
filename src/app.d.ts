declare global {
  namespace App {}

  /* Injected as a literal by vite.config.ts: true under `vite dev` and in a
     build only when VITE_DEMO=1 asked for the Nina persona. A literal
     rather than an imported const so Rollup folds `if (__DEMO__)` away and
     drops the demo module from a production bundle entirely;
     tests/browser-tier/verify-build.mjs checks that it did. */
  const __DEMO__: boolean;

  /* True only in the hosted demo build (`npm run build:demo-hosting`), which
     is also a `__DEMO__` build. The same literal treatment: the public bar's
     branches fold away everywhere else. */
  const __PUBLIC_DEMO__: boolean;

  /* The public version name this build was given, injected as a literal by
     vite.config.ts from the signed version tag. A development
     build carries a 0.0.0-dev name that says which commit it came from, so
     nothing here can be mistaken for a release. */
  const __APP_VERSION__: string;

  /* The app's languages from project.inlang/settings.json, the languages with a manifest of
     their own, and the disguised tab's name in each, written by vite.config.ts. */
  const __BOOT_LANGUAGES__: { locales: string[]; baseLocale: string; manifests: string[]; disguised: Record<string, string> };

  /* User-Agent Client Hints, which `lib.dom` does not declare yet. Only
     the hints this app reads: the device model, for a voice benchmark's
     capture chain (stores/voiceRecording.ts, ADR-0061), and the browser, system and
     device for a problem report (support/problemReport.ts).
     Optional on `Navigator` because Firefox and Safari implement none of it. */
  interface NavigatorUAData {
    getHighEntropyValues(hints: readonly string[]): Promise<{
      model?: string;
      platform?: string;
      platformVersion?: string;
      fullVersionList?: { brand: string; version: string }[];
      architecture?: string;
      bitness?: string;
    }>;
  }

  interface Navigator {
    readonly userAgentData?: NavigatorUAData;
  }
}

export {};
