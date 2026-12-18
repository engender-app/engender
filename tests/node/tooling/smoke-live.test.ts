import { describe, expect, it } from 'vitest';
import { FIRST_SCREEN_STATES, problemsIn, summaryFor } from '../../../scripts/smoke-live.mjs';

const healthy = { boot: 'needs-setup', worker: 'activated', violations: [], errors: [] };

describe('live smoke verdict', () => {
  it('passes an app on a first screen with an activated worker and nothing logged', () => {
    for (const boot of FIRST_SCREEN_STATES) expect(problemsIn({ ...healthy, boot })).toEqual([]);
  });

  it.each([
    ['no boot state', { boot: null }, 'never published a boot state'],
    ['still booting', { boot: 'booting' }, 'stopped at boot state "booting"'],
    ['the app error screen', { boot: 'error' }, 'stopped at boot state "error"'],
    ['no service worker', { worker: null }, 'not registered, not activated'],
    ['a worker stuck installing', { worker: 'installing' }, 'installing, not activated'],
    ['a CSP violation', { violations: ['script-src blocked inline'] }, 'CSP violation: script-src blocked inline'],
    ['an uncaught error', { errors: ['boom'] }, 'error: boom']
  ])('fails on %s', (_name, change, expected) => {
    expect(problemsIn({ ...healthy, ...change }).join('\n')).toContain(expected);
  });

  it('lists a repeated violation once and caps distinct errors', () => {
    const repeated = problemsIn({ ...healthy, violations: ['a', 'a', 'a'] });
    expect(repeated).toEqual(['CSP violation: a']);
    const many = problemsIn({ ...healthy, errors: ['1', '2', '3', '4', '5', '6', '7'] });
    expect(many).toHaveLength(6);
    expect(many.at(-1)).toBe('2 more distinct errors');
  });

  it('puts the problems and the rollback command in the summary, and says nothing was rolled back', () => {
    const text = summaryFor(['the service worker is not registered, not activated'], 'https://journal.engender.app', 'node scripts/journal-release.mjs rollback --previous');
    expect(text).toContain('Live smoke failed: https://journal.engender.app');
    expect(text).toContain('- the service worker is not registered, not activated');
    expect(text).toContain('not** rolled back');
    expect(text).toContain('node scripts/journal-release.mjs rollback --previous');
  });
});
