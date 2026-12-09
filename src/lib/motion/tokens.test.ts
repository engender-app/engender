import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DISTANCE_FALLBACK, DURATION_FALLBACK, NIL_OPACITY, isReducedMotion, motionDistance, motionDuration } from './tokens';

const root = fileURLToPath(new URL('../../../', import.meta.url));

describe('isReducedMotion', () => {
  it('is true when the document is marked reduced', () => {
    expect(isReducedMotion({ documentElement: { dataset: { a11yMotion: 'reduce' } } })).toBe(true);
  });

  it('is false for a normal document', () => {
    expect(isReducedMotion({ documentElement: { dataset: {} } })).toBe(false);
  });

  it('is false with no document available (SSR)', () => {
    expect(isReducedMotion(undefined)).toBe(false);
  });
});

describe('motionDuration and motionDistance without a DOM', () => {
  it('fall back to the token\'s own authored value', () => {
    expect(motionDuration('--dur-med')).toBe(240);
    expect(motionDistance('--motion-distance-md')).toBe(24);
  });
});

/* getComputedStyle().getPropertyValue() brings the whole document's style up to date, and a
   transition is built right after Svelte has inserted new DOM, so a read per transition was a
   style recalculation in the middle of every update: 55 ms of opening Quick add in a 4x CPU
   profile. The values only change with the reduced-motion state. */
describe('the tokens are read from computed style once per reduced-motion state', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('answers every later read from what it read the first time', async () => {
    const authored: Record<string, Record<string, string>> = {
      normal: { '--dur-med': '240ms', '--dur-slow': '.38s', '--dur-crossfade': '120ms', '--motion-distance-md': '24px' },
      reduce: { '--dur-med': '1ms', '--dur-slow': '1ms', '--dur-crossfade': '120ms', '--motion-distance-md': '24px' }
    };
    const dataset: Record<string, string> = { a11yMotion: 'normal' };
    let reads = 0;
    vi.stubGlobal('document', { documentElement: { dataset } });
    vi.stubGlobal('getComputedStyle', () => {
      reads++;
      const state = dataset.a11yMotion;
      return { getPropertyValue: (name: string) => authored[state][name] ?? '' };
    });
    vi.resetModules();
    const tokens = await import('./tokens');
    const readAll = () => [
      tokens.motionDuration('--dur-med'),
      tokens.motionDuration('--dur-slow'),
      tokens.crossfadeDuration(),
      tokens.motionDistance('--motion-distance-md')
    ];

    for (let i = 0; i < 20; i++) expect(readAll()).toEqual([240, 380, 120, 24]);
    expect(reads).toBe(1);

    dataset.a11yMotion = 'reduce';
    for (let i = 0; i < 20; i++) expect(readAll()).toEqual([0, 0, 120, 24]);
    expect(reads).toBe(2);

    dataset.a11yMotion = 'normal';
    for (let i = 0; i < 20; i++) expect(readAll()).toEqual([240, 380, 120, 24]);
    expect(reads).toBe(2);
  });

  it('keeps nothing read before the stylesheet applies', async () => {
    let applied = false;
    let reads = 0;
    vi.stubGlobal('document', { documentElement: { dataset: { a11yMotion: 'normal' } } });
    vi.stubGlobal('getComputedStyle', () => {
      reads++;
      return { getPropertyValue: (name: string) => (applied && name === '--dur-med' ? '300ms' : '') };
    });
    vi.resetModules();
    const tokens = await import('./tokens');
    expect(tokens.motionDuration('--dur-med')).toBe(240);
    expect(tokens.motionDuration('--dur-med')).toBe(240);
    expect(reads).toBe(2);
    applied = true;
    expect(tokens.motionDuration('--dur-med')).toBe(300);
    expect(tokens.motionDuration('--dur-med')).toBe(300);
    expect(reads).toBe(3);
  });

  it('serves every token from the one read', async () => {
    const authored = new Map<string, string>([
      ...Object.keys(DURATION_FALLBACK).map((token, i) => [token, `${1000 + i}ms`] as [string, string]),
      ['--dur-crossfade', '999ms'],
      ...Object.keys(DISTANCE_FALLBACK).map((token, i) => [token, `${50 + i}px`] as [string, string])
    ]);
    let reads = 0;
    vi.stubGlobal('document', { documentElement: { dataset: { a11yMotion: 'normal' } } });
    vi.stubGlobal('getComputedStyle', () => {
      reads++;
      return { getPropertyValue: (name: string) => authored.get(name) ?? '' };
    });
    vi.resetModules();
    const tokens = await import('./tokens');
    for (const [i, token] of Object.keys(DURATION_FALLBACK).entries()) {
      expect(tokens.motionDuration(token as keyof typeof DURATION_FALLBACK), token).toBe(1000 + i);
    }
    expect(tokens.crossfadeDuration()).toBe(999);
    for (const [i, token] of Object.keys(DISTANCE_FALLBACK).entries()) {
      expect(tokens.motionDistance(token as keyof typeof DISTANCE_FALLBACK), token).toBe(50 + i);
    }
    expect(reads).toBe(1);
  });
});

/* The fallback used to be a second parameter every caller restated by hand, and it had
   already drifted - --dur-fast is authored at 150ms and two call sites passed 160. Held
   against base.css itself, the same way flagSun.test.ts holds its palette list against
   palettes.css, so the next drift fails here instead of shipping. */
describe('the fallback table agrees with what base.css authors', () => {
  const base = readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8');

  it('every duration token', () => {
    for (const [token, fallback] of Object.entries(DURATION_FALLBACK)) {
      const match = new RegExp(`${token}:\\s*(\\d+)ms`).exec(base);
      expect(match, `${token} should be authored in ms in base.css`).not.toBeNull();
      expect(Number(match![1]), token).toBe(fallback);
    }
  });

  it('every distance token', () => {
    for (const [token, fallback] of Object.entries(DISTANCE_FALLBACK)) {
      const match = new RegExp(`${token}:\\s*(\\d+)px`).exec(base);
      expect(match, `${token} should be authored in px in base.css`).not.toBeNull();
      expect(Number(match![1]), token).toBe(fallback);
    }
  });
});

/* Content fading in from 0 is not drawn until its fade's first frame, and on the Pixel that
   frame stalled the motion. Every arrival starts at the nil opacity instead, the
   stylesheet's as well as the script's. */
describe('arrivals start at the nil opacity', () => {
  const base = readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8');
  const app = readFileSync(join(root, 'src/lib/styles/app.css'), 'utf8');

  it('base.css publishes the same value as NIL_OPACITY', () => {
    expect(base).toContain(`--nil-opacity: ${NIL_OPACITY};`);
  });

  it.each(['screen-fade-in', 'screen-axis-in', 'screen-axis-back-in', 'screen-crossfade', 'field-part-in'])(
    '%s starts at it, not at 0',
    (name) => {
      const frames = new RegExp(`@keyframes ${name} \\{\\s*from \\{ ([^}]*)\\}`).exec(app);
      expect(frames, `@keyframes ${name}`).not.toBeNull();
      expect(frames![1]).toContain('opacity: var(--nil-opacity)');
    }
  );

  it('no arrival keyframe in the app stylesheet starts from opacity 0', () => {
    const fromZero = [...app.matchAll(/@keyframes ([\w-]+-in) \{\s*from \{[^}]*opacity: 0[;\s}]/g)].map((m) => m[1]);
    expect(fromZero).toEqual([]);
  });
});
