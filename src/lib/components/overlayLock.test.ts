import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const lock = readFileSync(root + '/src/lib/components/overlayLock.ts', 'utf8');
const kit = root + '/node_modules/@sveltejs/kit/src/runtime';

describe('overlayLock history cover depends on two router details', () => {
  it('reads the history index where SvelteKit writes it', () => {
    const constants = readFileSync(kit + '/client/constants.js', 'utf8');
    const key = /HISTORY_METADATA_KEY\s*=\s*'([^']+)'/.exec(constants)?.[1];
    expect(key).toBeTruthy();
    expect(lock).toContain(`const ROUTER_METADATA_KEY = '${key}'`);
    const client = readFileSync(kit + '/client/client.js', 'utf8');
    expect(client).toMatch(/const history_index = history_metadata\.historyIndex;/);
    expect(lock).toContain('?.[ROUTER_METADATA_KEY]?.historyIndex');
  });

  it('SvelteKit still ignores a popstate onto the index it is already on', () => {
    const client = readFileSync(kit + '/client/client.js', 'utf8');
    expect(client).toMatch(/if \(history_index === current_history_index\) return;/);
  });

  it('reads the router busy flag from $app/state navigating', () => {
    expect(lock).toContain("import('$app/state')");
    expect(lock).toContain('state.navigating.to');
    const state = readFileSync(kit + '/app/state/index.js', 'utf8');
    expect(state).toContain('navigating');
  });
});
