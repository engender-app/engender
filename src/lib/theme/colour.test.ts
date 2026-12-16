import { afterEach, describe, expect, it, vi } from 'vitest';
import { cssHex } from './colour';

/* The built stylesheet is minified by Lightning CSS, which writes every colour in its
   shortest form: palettes.css's #FFFFFF reaches script as #fff, #800080 as purple. */
describe('cssHex', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('expands every hex form to the long, upper-case one', () => {
    expect(cssHex('#fff')).toBe('#FFFFFF');
    expect(cssHex(' #5bcefa ')).toBe('#5BCEFA');
    expect(cssHex('#5BCEFA')).toBe('#5BCEFA');
    expect(cssHex('#0009')).toBe('#00000099');
    expect(cssHex('#0f141a73')).toBe('#0F141A73');
  });

  it('resolves any other colour through the browser, as #RRGGBB or #RRGGBBAA', () => {
    const named: Record<string, string> = { purple: '#800080', 'rgb(15 20 26 / .45)': 'rgba(15, 20, 26, 0.45)' };
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => {
          let fill = '#000000';
          return {
            get fillStyle() { return fill; },
            set fillStyle(value: string) { fill = value === '#000' ? '#000000' : value === '#fff' ? '#ffffff' : (named[value] ?? fill); }
          };
        }
      })
    });
    expect(cssHex('purple')).toBe('#800080');
    expect(cssHex('rgb(15 20 26 / .45)')).toBe('#0F141A73');
    expect(cssHex('var(--text)')).toBe('var(--text)');
  });

  it('leaves a value it cannot read alone where there is no browser', () => {
    expect(cssHex('purple')).toBe('purple');
  });
});
