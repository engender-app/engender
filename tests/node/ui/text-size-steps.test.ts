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

it('holds the display sizes at their 100% pixel size from the third step up', () => {
  const px = (step: string, token: string) => {
    const rule = base.match(new RegExp(`html\\[data-a11y-text-size='${step}'\\]\\s*\\{([^}]*)\\}`));
    const rem = rule?.[1].match(new RegExp(`${token}:\\s*([\\d.]+)rem`));
    return rem ? Math.round(parseFloat(rem[1]) * (step === 'large' ? 20 : 24)) : null;
  };
  for (const step of ['large', 'largest']) {
    expect(px(step, '--text-4xl')).toBe(48);
    expect(px(step, '--text-3xl')).toBe(40);
  }
});
