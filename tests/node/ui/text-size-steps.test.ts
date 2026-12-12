/* The four text sizes, as the stylesheet states them. The percentages are the contract:
   112.5% is what the old switch gave, so a person who had it on sees nothing move. */

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const base = readFileSync(new URL('../../../src/lib/theme/base.css', import.meta.url), 'utf8');

const sizeFor = (step: string): string | null => {
  const rule = base.match(new RegExp(`html\\[data-a11y-text-size='${step}'\\]\\s*\\{\\s*font-size:\\s*([\\d.]+%)`));
  return rule ? rule[1] : null;
};

it('names a root font size for each step above normal', () => {
  expect(sizeFor('larger')).toBe('112.5%');
  expect(sizeFor('large')).toBe('125%');
  expect(sizeFor('largest')).toBe('150%');
});

it('no longer styles the old boost attribute', () => {
  expect(base).not.toContain("data-a11y-text-size='boost'");
});
