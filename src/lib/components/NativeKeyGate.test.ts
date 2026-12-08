/* Node cannot mount the gate, so its one ordering rule is read from the source: the prompt
   the mount fires waits for the splash handover (splashGone), and is queued once. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./NativeKeyGate.svelte', import.meta.url)), 'utf8');

describe('the cold gate prompt on mount', () => {
  const effect = source.slice(source.indexOf('$effect(() => {\n    if (fired) return;'), source.indexOf('let explanation'));

  it('waits for splashGone before it calls authenticate', () => {
    expect(effect).toContain('splashGone()');
    expect(effect.indexOf('splashGone()')).toBeLessThan(effect.indexOf('authenticate(false)'));
    expect(effect).not.toMatch(/\n\s*void authenticate\(false\);/);
  });

  it('is queued once, and stands down for a press that already fired it', () => {
    expect(effect).toContain('if (queued) return;');
    expect(effect).toContain('if (!fired)');
  });
});
