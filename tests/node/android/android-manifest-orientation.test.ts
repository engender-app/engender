/* The app is portrait only, on every device (Alicja, 2026-12-09): landscape is not
   designed or tested anywhere. Android 16 ignores screenOrientation on screens 600dp and
   wider for apps targeting API 36 unless the activity or application carries the
   restricted-resizability opt-out, so the lock is the attribute and the property together. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const manifest = readFileSync(new URL('android/app/src/main/AndroidManifest.xml', root), 'utf8');
const gradle = readFileSync(new URL('android/variables.gradle', root), 'utf8');

const tag = (name: string) => {
  const match = manifest.match(new RegExp(`<activity\\b[^>]*?android:name="\\.${name}"[^>]*>`));
  if (!match) throw new Error(`${name} not found in AndroidManifest.xml`);
  return match[0];
};

describe('android orientation lock', () => {
  it('locks the main activity to portrait', () => {
    expect(tag('MainActivity')).toContain('android:screenOrientation="portrait"');
  });

  it('opts the application out of Android 16 ignoring the lock on large screens', () => {
    const application = manifest.match(/<application\b[\s\S]*?<\/application>/)![0];
    const beforeFirstComponent = application.slice(0, application.search(/<(activity|provider|service|receiver)\b/));
    expect(beforeFirstComponent).toMatch(
      /<property\s+android:name="android\.window\.PROPERTY_COMPAT_ALLOW_RESTRICTED_RESIZABILITY"\s+android:value="true"\s*\/>/
    );
  });

  it('gives every launcher alias the lock by targeting the main activity', () => {
    const aliases = [...manifest.matchAll(/<activity-alias\b[^>]*>/g)].map((m) => m[0]);
    expect(aliases.length).toBeGreaterThan(1);
    for (const alias of aliases) {
      expect(alias).toContain('android:targetActivity=".MainActivity"');
      expect(alias).not.toContain('screenOrientation');
    }
  });

  it('still targets an API level where the opt-out holds', () => {
    /* Google drops the opt-out at API 37: a target bump past 36 brings landscape back on
       tablets, so this fails the bump until the lock is reconsidered. */
    expect(Number(gradle.match(/targetSdkVersion\s*=\s*(\d+)/)![1])).toBeLessThanOrEqual(36);
  });
});
