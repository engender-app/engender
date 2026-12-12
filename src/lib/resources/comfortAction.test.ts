/* What a comfort list entry can hand over to the phone: a number to call or text, an address
   to open, or nothing. Node tier. */

import { test, expect } from 'vitest';
import { comfortAction } from './comfortAction.ts';

test('an entry with a phone number calls it, without the spaces a tel: URI cannot take', () => {
  expect(comfortAction('Mum +48 601 234 567')).toEqual({ kind: 'call', href: 'tel:+48601234567', target: '+48 601 234 567' });
  expect(comfortAction('ring Ola 601-234-567 any time')).toEqual({ kind: 'call', href: 'tel:601234567', target: '601-234-567' });
});

test('an entry that says to text or message someone texts the number instead', () => {
  expect(comfortAction('text Ola 601 234 567')).toEqual({ kind: 'text', href: 'sms:601234567', target: '601 234 567' });
  expect(comfortAction('Napisz do Oli: 601 234 567')).toEqual({ kind: 'text', href: 'sms:601234567', target: '601 234 567' });
});

test('an entry with a web address opens it, adding https to a bare www address', () => {
  expect(comfortAction('the calm playlist https://open.spotify.com/playlist/abc')).toEqual({
    kind: 'open',
    href: 'https://open.spotify.com/playlist/abc',
    target: 'open.spotify.com'
  });
  expect(comfortAction('see www.example.org/hug.')).toEqual({ kind: 'open', href: 'https://www.example.org/hug', target: 'example.org' });
});

test('a number wins over an address when an entry holds both', () => {
  expect(comfortAction('Ola 601 234 567 or https://example.org')?.kind).toBe('call');
});

test('an entry with neither, or with a date or a short number, has no action', () => {
  expect(comfortAction('walk by the river')).toBeNull();
  expect(comfortAction('since 2026-12-12')).toBeNull();
  expect(comfortAction('12.12.2026 was good')).toBeNull();
  expect(comfortAction('3 deep breaths, 4 counts')).toBeNull();
  expect(comfortAction('')).toBeNull();
});
