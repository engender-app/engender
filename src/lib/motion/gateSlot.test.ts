import { afterEach, describe, expect, it } from 'vitest';

import { discloseOrFade } from './gateSlot';

function stubDocument(reduced: boolean) {
  const g = globalThis as Record<string, unknown>;
  g.document = { documentElement: { dataset: reduced ? { a11yMotion: 'reduce' } : {} } };
  g.getComputedStyle = () => ({
    height: '56px', paddingTop: '8px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px',
    marginTop: '0px', marginBottom: '0px', display: 'block',
    getPropertyValue: (name: string) => ({ '--dur-crossfade': '120ms', '--dur-med': '240ms' })[name] ?? ''
  });
}

afterEach(() => {
  const g = globalThis as Record<string, unknown>;
  delete g.document;
  delete g.getComputedStyle;
});

const node = { getBoundingClientRect: () => ({ top: 0 }), previousElementSibling: null, nextElementSibling: null, parentElement: null } as unknown as Element;

describe('discloseOrFade', () => {
  it('opens the height of the slot in ordinary motion', () => {
    stubDocument(false);
    const config = discloseOrFade(node);
    expect(config.duration).toBe(240);
    expect(config.css?.(0.5, 0.5)).toContain('height');
  });

  it('is a crossfade from the nil opacity under reduced motion, never a cut or a height travel', () => {
    stubDocument(true);
    const config = discloseOrFade(node);
    expect(config.duration).toBe(120);
    const first = config.css?.(0, 1) ?? '';
    expect(first).toMatch(/^opacity: 0\.004/);
    expect(first).not.toContain('height');
  });
});
