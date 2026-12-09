import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { TAG_ICON_NAMES } from './tagIcons';

// vitest has no `$lib` alias: point the module at the compiled catalogue.
vi.mock('$lib/paraglide/messages', async () => await import('../paraglide/messages.js'));
const { tagIconLabel } = await import('./tagIconLabels');

const en = JSON.parse(readFileSync('messages/en.json', 'utf8')) as Record<string, string>;

describe('tagIconLabel', () => {
  it("reads each icon's own message, and unavailable for an icon without one", () => {
    for (const icon of TAG_ICON_NAMES) {
      expect(tagIconLabel(icon), icon).toBe(en[`tag_icon_${icon.replaceAll('-', '_')}`] ?? en.tag_icon_unavailable);
    }
  });

  it('reads unavailable for a name that is no icon, prototype keys included', () => {
    for (const icon of ['no-such-icon', 'constructor', '__proto__', 'toString']) expect(tagIconLabel(icon)).toBe(en.tag_icon_unavailable);
  });
});
