import { afterEach, expect, test, vi } from 'vitest';
import { windowCannotKeepJournal } from './journal-window';

afterEach(() => vi.unstubAllGlobals());

function withStorage(storage: unknown) {
  vi.stubGlobal('navigator', { storage });
}

test('a window whose private file storage refuses to open cannot keep a journal', async () => {
  withStorage({
    getDirectory: async () => {
      throw new DOMException('The operation failed for an unknown transient reason', 'UnknownError');
    }
  });
  expect(await windowCannotKeepJournal()).toBe(true);
});

test('a window whose private file storage opens can keep one', async () => {
  withStorage({ getDirectory: async () => ({}) });
  expect(await windowCannotKeepJournal()).toBe(false);
});

test('a window with no file storage API is not a private window', async () => {
  withStorage({});
  expect(await windowCannotKeepJournal()).toBe(false);
});
