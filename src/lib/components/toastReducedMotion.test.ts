import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/* Toasts.svelte is a component the Node tier cannot mount, so this holds its source to
   DIRECTION.md's "Substitute, never delete": under reduced motion a toast fades over
   --dur-crossfade rather than cutting in. */
describe('toast arrival under reduced motion', () => {
  const source = readFileSync(new URL('./Toasts.svelte', import.meta.url), 'utf8');
  it('reads the crossfade duration when motion is reduced', () => {
    expect(source).toMatch(/isReducedMotion\(\)[^]*crossfadeDuration\(\)/);
  });
});
