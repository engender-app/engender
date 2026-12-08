import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/* Shared code asks platform() or isNative(); only src/lib/platform.ts reads
   Capacitor's getPlatform. Behaviour that is truly Android-only may compare
   platform() to 'android', but only in the files below, each with the reason.
   Anywhere else the comparison would leave iOS on the web path unnoticed. */

const root = fileURLToPath(new URL('../../../', import.meta.url));

const ANDROID_ONLY: Record<string, string> = {
  'src/lib/components/BootFailureNotice.svelte': 'the notice names Android System WebView',
  'src/lib/components/DisguisePreview.svelte': 'the gap note describes the Android launcher',
  'src/lib/data/archive/folder-sync.ts': 'folder sync is not on iOS yet',
  'src/lib/motion/appOpening.ts': "the opening's paint hold is the same Android WebView workaround as a tab transition's",
  'src/lib/motion/navigation.ts': 'sheet entrance delay is an Android WebView workaround',
  'src/lib/navigation/navigationTransition.ts': 'tab transition holds are Android WebView workarounds',
  'src/lib/support/lastCrash.svelte.ts': 'native crash reports are Android only for now',
  'src/routes/+layout.svelte': 'retained-door preload is an Android WebView workaround',
  'src/routes/settings/+page.svelte': 'the launcher icon shape row exists only on Android',
  'src/routes/settings/licences/+page.svelte': 'the Android libraries section lists what only the Android app ships'
};

function sources(): string[] {
  const listed = execFileSync('git', ['ls-files', '-z', '--', 'src'], { cwd: root, encoding: 'utf8' });
  return listed
    .split('\0')
    .filter((path) => /\.(ts|svelte)$/.test(path) && !/\.test\.ts$/.test(path) && !path.startsWith('src/lib/paraglide/'));
}

export function platformOffenders(files: Record<string, string>): { getPlatform: string[]; android: string[] } {
  const getPlatform: string[] = [];
  const android: string[] = [];
  for (const [path, source] of Object.entries(files)) {
    if (path !== 'src/lib/platform.ts' && /getPlatform/.test(source)) getPlatform.push(path);
    if (path !== 'src/lib/platform.ts' && /platform\(\)\s*[!=]==?\s*['"]android['"]/.test(source) && !(path in ANDROID_ONLY)) android.push(path);
  }
  return { getPlatform, android };
}

const files = Object.fromEntries(sources().map((path) => [path, readFileSync(`${root}${path}`, 'utf8')]));

it('only the platform module reads getPlatform', () => {
  expect(platformOffenders(files).getPlatform).toEqual([]);
});

it("platform() === 'android' appears only in the allowlisted files", () => {
  expect(platformOffenders(files).android).toEqual([]);
});

it('every allowlisted file still needs its entry', () => {
  const stale = Object.keys(ANDROID_ONLY).filter(
    (path) => !/platform\(\)\s*[!=]==?\s*['"]android['"]/.test(files[path] ?? '')
  );
  expect(stale).toEqual([]);
});

it('the guard catches a new getPlatform call and an unlisted android comparison', () => {
  const planted = {
    'src/lib/platform.ts': 'window.Capacitor.getPlatform()',
    'src/lib/data/new.ts': 'Capacitor.getPlatform()',
    'src/lib/data/other.ts': "if (platform() === 'android') run();"
  };
  expect(platformOffenders(planted)).toEqual({
    getPlatform: ['src/lib/data/new.ts'],
    android: ['src/lib/data/other.ts']
  });
});
