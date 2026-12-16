import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/paraglide/messages.js', async () => await import('../../../lib/paraglide/messages.js'));
const { emptiedLine } = await import('./emptiedLine.ts');

describe('the line Empty Trash leaves', () => {
  it('counts what it deleted', () => {
    expect(emptiedLine(3)).toBe('3 entries are deleted for good.');
    expect(emptiedLine(1)).toBe('1 entry is deleted for good.');
  });
  it('says Trash had nothing left, not that zero entries went', () => {
    expect(emptiedLine(0)).toBe('Nothing was left in Trash to delete.');
  });
});
