import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/* The share sheet target for photos. The sheet shows the enabled alias's name and
   icon, so every identity carries the same filter and the disguise shows as Notes.
   MainActivity itself stays unexported and off the sheet. */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const manifest = read('android/app/src/main/AndroidManifest.xml');
const aliases = [...manifest.matchAll(/<activity-alias\b[\s\S]*?<\/activity-alias>/g)].map((m) => m[0]);
const main = /<activity\b[^>]*android:name="\.MainActivity"[\s\S]*?<\/activity>/.exec(manifest)?.[0] ?? '';
const shareFilter = /<intent-filter>\s*<action android:name="android\.intent\.action\.SEND" \/>\s*<action android:name="android\.intent\.action\.SEND_MULTIPLE" \/>\s*<category android:name="android\.intent\.category\.DEFAULT" \/>\s*<data android:mimeType="image\/\*" \/>\s*<\/intent-filter>/;

describe('share target', () => {
  it('takes images, one or several, under every identity, disguise included', () => {
    expect(aliases).toHaveLength(33);
    for (const alias of aliases) expect(alias).toMatch(shareFilter);
    expect(aliases.some((alias) => alias.includes('android:label="@string/app_name_disguised"'))).toBe(true);
  });

  it('offers nothing but images', () => {
    expect(manifest.match(/android\.intent\.action\.SEND"/g)).toHaveLength(33);
    for (const alias of aliases) expect(alias).not.toMatch(/android:mimeType="(?!image\/\*")/);
  });

  it('never makes MainActivity a share target of its own', () => {
    expect(main).toContain('android:exported="false"');
    expect(main).not.toContain('action.SEND');
  });
});
