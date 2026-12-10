/* The finish row's release from `held` is a fade in place, and only a fade: no movement. So
   reduced motion substitutes a crossfade over --dur-crossfade rather than dropping it to an
   instant cut, which would paint the row at full opacity in one frame. Node cannot mount the
   component, so this reads its source. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./AreaFinish.svelte', import.meta.url), 'utf8');
const release = source.slice(source.indexOf('let wasHeld'), source.indexOf('wasHeld = held;'));

describe('letting go of a held finish row', () => {
  it('fades it in under reduced motion too, over the crossfade duration', () => {
    expect(release).toContain('isReducedMotion() ? crossfadeDuration()');
  });

  it('animates opacity alone, so the substitute moves nothing', () => {
    expect(release).toContain('[{ opacity: 0 }, { opacity: 1 }]');
    expect(release).not.toMatch(/transform|translate/);
  });
});
