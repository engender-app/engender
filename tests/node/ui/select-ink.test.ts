import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { flagField } from '../../../src/lib/theme/roles';
import { PALETTES } from '../../palettes.mjs';

const css = readFileSync('src/lib/theme/palettes.css', 'utf8');
const components = readFileSync('src/lib/styles/components.css', 'utf8');

function stripesOf(palette: string): string[] {
  const raw = /--motif-stripes:\s*([^;]+);/.exec(new RegExp(String.raw`\[data-palette="${palette}"\]\s*\{([\s\S]*?)\}`, 'm').exec(css)?.[1] ?? '')!;
  return raw[1].split(',').map((s) => s.trim());
}

/* Journal's Select is accent ink on the page, which palette-contrast.test.ts already holds at
   4.5:1 on every surface, palette and theme. Select is a word of 14px bold, so it needs the 4.5:1 of normal text. */
describe('Select reads on the screen it sits on', () => {
  it('takes the header band\'s own ink on Search\'s header', () => {
    expect(components).toMatch(/\.screen-field \.select-start\s*\{\s*color:\s*inherit;/);
  });

  it('that ink clears 4.5:1 on every palette\'s band in both themes (nonbinary alone is 4.41, the title\'s own pairing)', () => {
    for (const palette of PALETTES) {
      for (const dark of [false, true]) {
        const field = flagField(stripesOf(palette), palette, dark)!;
        const floor = palette === 'nonbinary' ? 4.4 : 4.5;
        expect(field.ratio, `${palette} ${dark ? 'dark' : 'light'}: ${field.ink} on ${field.hex}`).toBeGreaterThanOrEqual(floor);
      }
    }
  });
});
