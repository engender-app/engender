import { describe, expect, it } from 'vitest';
import { restoreEntries, writeEach } from './entrySelection';

describe('writeEach', () => {
  it('writes every id in order and reports what landed', async () => {
    const seen: number[] = [];
    const result = await writeEach([3, 1, 2], async (id) => void seen.push(id));
    expect(seen).toEqual([3, 1, 2]);
    expect(result).toEqual({ done: [3, 1, 2], failed: [] });
  });

  it('carries on past a failed write and names it', async () => {
    const result = await writeEach([1, 2, 3], async (id) => {
      if (id === 2) throw new Error('disk');
    });
    expect(result).toEqual({ done: [1, 3], failed: [2] });
  });
});

describe('restoreEntries', () => {
  it('brings back every entry and says so only when all came back', async () => {
    const restored: number[] = [];
    const ok = await restoreEntries([1, 2], async (id) => (restored.push(id), 'restored' as const));
    expect(restored).toEqual([1, 2]);
    expect(ok).toBe('restored');
  });

  it('says partial when the purge took one in the meantime', async () => {
    const ok = await restoreEntries([1, 2], async (id) => (id === 2 ? 'not-found' : 'restored'));
    expect(ok).toBe('partial');
  });
});
