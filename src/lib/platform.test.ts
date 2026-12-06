import { afterEach, expect, test, vi } from 'vitest';
import { isNative, journalTextAutocomplete, platform } from './platform';

afterEach(() => vi.unstubAllGlobals());

const capacitor = (name: string) => vi.stubGlobal('window', { Capacitor: { getPlatform: () => name } });

test('platform names the shell the page runs in', () => {
  capacitor('android');
  expect(platform()).toBe('android');
  capacitor('ios');
  expect(platform()).toBe('ios');
  capacitor('web');
  expect(platform()).toBe('web');
});

test('platform is web without a window, without Capacitor and for names it does not know', () => {
  vi.unstubAllGlobals();
  expect(platform()).toBe('web');
  vi.stubGlobal('window', {});
  expect(platform()).toBe('web');
  capacitor('electron');
  expect(platform()).toBe('web');
});

test('isNative is true on both installed apps and false on the web', () => {
  capacitor('android');
  expect(isNative()).toBe(true);
  capacitor('ios');
  expect(isNative()).toBe(true);
  capacitor('web');
  expect(isNative()).toBe(false);
  vi.stubGlobal('window', {});
  expect(isNative()).toBe(false);
});

test('journal text disables browser form history, including mobile browsers', () => {
  expect(journalTextAutocomplete()).toBe('off');
  vi.stubGlobal('window', {});
  expect(journalTextAutocomplete()).toBe('off');
  capacitor('web');
  expect(journalTextAutocomplete()).toBe('off');
});

test('the installed apps keep their existing journal field and keyboard behavior', () => {
  capacitor('android');
  expect(journalTextAutocomplete()).toBeUndefined();
  capacitor('ios');
  expect(journalTextAutocomplete()).toBeUndefined();
});
