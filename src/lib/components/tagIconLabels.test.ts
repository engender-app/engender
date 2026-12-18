import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TAG_ICON_NAMES } from './tagIcons';

const { tagIconLabel } = await import('./tagIconLabels');

const en = JSON.parse(readFileSync('messages/en.json', 'utf8')) as Record<string, string>;

describe('tagIconLabel', () => {
  it("reads each icon's own message", () => {
    for (const icon of TAG_ICON_NAMES) {
      const name = en[`tag_icon_${icon.replaceAll('-', '_')}`];
      expect(name, icon).toBeTruthy();
      expect(tagIconLabel(icon), icon).toBe(name);
    }
  });

  it('reads unavailable for a name that is no icon, prototype keys included', () => {
    for (const icon of ['no-such-icon', 'constructor', '__proto__', 'toString']) expect(tagIconLabel(icon)).toBe(en.tag_icon_unavailable);
  });
});
