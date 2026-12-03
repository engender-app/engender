import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isValidAndroidLaunchRoute } from '../../../src/lib/android/launch-routes';

/* The long-press New entry shortcut. Its label shows on
   the home screen while the app is locked, so exactly one shortcut exists, and the
   disguised alias carries none. */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const manifest = read('android/app/src/main/AndroidManifest.xml');
const shortcuts = read('android/app/launcher-shortcuts.xml');
const trampoline = read('android/app/src/main/java/dev/engender/app/launch/NewEntryShortcut.java');
const aliases = [...manifest.matchAll(/<activity-alias\b[\s\S]*?<\/activity-alias>/g)].map((m) => m[0]);
const identity = (alias: string) => /LAUNCHER_IDENTITY" android:value="([^"]+)"/.exec(alias)?.[1];
const shortcutMeta = '<meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />';

describe('launcher shortcut', () => {
  it('is offered by every flag identity and by no disguise', () => {
    expect(aliases.length).toBeGreaterThan(2);
    for (const alias of aliases) {
      const name = identity(alias);
      expect(alias.includes(shortcutMeta), name).toBe(name !== 'disguised');
    }
  });

  it('declares one shortcut, labelled New entry', () => {
    expect(shortcuts.match(/<shortcut\b/g)).toHaveLength(1);
    expect(shortcuts).toContain('android:shortcutShortLabel="@string/shortcut_new_entry"');
    expect(read('android/app/src/main/res/values/strings.xml')).toContain(
      '<string name="shortcut_new_entry">New entry</string>');
    expect(read('android/app/src/main/res/values-pl/strings.xml')).toContain(
      '<string name="shortcut_new_entry">Nowy wpis</string>');
  });

  it('names this build\'s own package, which the build writes in per variant', () => {
    expect(shortcuts).toContain('android:targetPackage="APPLICATION_ID"');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain("template.set(project.file('launcher-shortcuts.xml'))");
    expect(gradle).toContain(".replace('APPLICATION_ID', applicationId.get())");
    expect(gradle).toContain("new File(dir, 'shortcuts.xml')");
  });

  it('lands on a closed activity that hands an accepted route to the live alias', () => {
    expect(shortcuts).toContain('android:targetClass="dev.engender.app.launch.NewEntryShortcut"');
    const activity = /<activity\b[^>]*android:name="\.launch\.NewEntryShortcut"[^>]*>/.exec(manifest)?.[0] ?? '';
    expect(activity).toContain('android:exported="false"');
    expect(activity).toContain('android:excludeFromRecents="true"');
    expect(trampoline).toMatch(/AppLaunch\.routeIntent\(this, ROUTE,/);
    const route = /ROUTE = "([^"]+)"/.exec(trampoline)?.[1] ?? '';
    expect(route).toBe('/entry/new/today');
    expect(isValidAndroidLaunchRoute(route)).toBe(true);
  });
});
