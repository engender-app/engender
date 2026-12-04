import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/* The share sheet target for photos. Android's share sheet shows the application's
   own label and icon, which no alias can change (ADR-0101, what Android itself
   prints), so the disguise is simply not a share target: every flag identity
   carries the filter and the disguised alias none. MainActivity stays unexported. */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const manifest = read('android/app/src/main/AndroidManifest.xml');
const aliases = [...manifest.matchAll(/<activity-alias\b[\s\S]*?<\/activity-alias>/g)].map((m) => m[0]);
const main = /<activity\b[^>]*android:name="\.MainActivity"[\s\S]*?<\/activity>/.exec(manifest)?.[0] ?? '';
const shareFilter = /<intent-filter>\s*<action android:name="android\.intent\.action\.SEND" \/>\s*<action android:name="android\.intent\.action\.SEND_MULTIPLE" \/>\s*<category android:name="android\.intent\.category\.DEFAULT" \/>\s*<data android:mimeType="image\/\*" \/>\s*<\/intent-filter>/;

describe('share target', () => {
  it('takes images, one or several, under every flag identity and never under the disguise', () => {
    expect(aliases.length).toBeGreaterThan(2);
    for (const alias of aliases) {
      const disguised = alias.includes('LAUNCHER_IDENTITY" android:value="disguised"');
      expect(shareFilter.test(alias), alias.slice(0, 60)).toBe(!disguised);
    }
  });

  it('offers nothing but images', () => {
    expect(manifest.match(/android\.intent\.action\.SEND"/g)).toHaveLength(aliases.length - 1);
    for (const alias of aliases) expect(alias).not.toMatch(/android:mimeType="(?!image\/\*")/);
  });

  it('never makes MainActivity a share target of its own', () => {
    expect(main).toContain('android:exported="false"');
    expect(main).not.toContain('action.SEND');
  });
});
