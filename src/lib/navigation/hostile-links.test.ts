/* red-team J7: return params arrive in addresses anyone can send. They must
   stay same-origin in-app paths. */
import { describe, it, expect } from 'vitest';
import { sourceReturnTo, listReturnTo, careEpisodeId, careLaneReturnHref } from './sourceRecord.ts';
import { withoutJournalText } from './journalTextParams.ts';

const ORIGIN = 'https://engender.app';
const at = (param: string, value: string) => {
  const u = new URL(ORIGIN + '/entry/new/today');
  u.searchParams.set(param, value);
  return u;
};

const HOSTILE = [
  'https://evil.example/', '//evil.example/x', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)',
  '/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/%09/evil.example', 'data:text/html,<script>1</script>',
  ' //evil.example', '///evil.example', '/@evil.example', '/..//evil.example', '', 'evil.example', '/media/photos\\..\\x'
];

describe('hostile links', () => {
  for (const value of HOSTILE) {
    it(`returnTo ${JSON.stringify(value)} yields null or a same-origin path`, () => {
      const out = sourceReturnTo(at('returnTo', value));
      if (out !== null) {
        expect(out.startsWith('/') && !out.startsWith('//')).toBe(true);
        expect(new URL(out, ORIGIN).origin).toBe(ORIGIN);
      }
    });
    it(`from ${JSON.stringify(value)} yields null or a same-origin path`, () => {
      const out = listReturnTo(at('from', value));
      if (out !== null) {
        expect(out.startsWith('/') && !out.startsWith('//')).toBe(true);
        expect(new URL(out, ORIGIN).origin).toBe(ORIGIN);
      }
    });
  }

  it('returnTo only accepts the three source-record surfaces', () => {
    expect(sourceReturnTo(at('returnTo', '/settings/erase'))).toBeNull();
    expect(sourceReturnTo(at('returnTo', '/media/photos?photo=x'))).toBe('/media/photos?photo=x');
    expect(sourceReturnTo(at('returnTo', '/media/documents/a/b'))).toBeNull();
    expect(sourceReturnTo(at('returnTo', '/care/labs?lab=x'))).toBe('/care/labs?lab=x');
    expect(sourceReturnTo(at('returnTo', '/transition/roadmap?goal=x'))).toBe('/transition/roadmap?goal=x');
    expect(sourceReturnTo(at('returnTo', '/care/regimen'))).toBeNull();
  });

  it('from refuses another entry', () => {
    expect(listReturnTo(at('from', '/entry/new/today'))).toBeNull();
  });

  it('episode must be a UUID and date a bare integer, so HTML in either never reaches a link', () => {
    const u = new URL(ORIGIN + '/care');
    u.searchParams.set('episode', '"><script>alert(1)</script>');
    u.searchParams.set('date', '1;javascript:alert(1)');
    expect(careEpisodeId(u)).toBeNull();
    expect(careLaneReturnHref(u)).toBe('/more');
  });

  it('nested return paths lose journal text parameters', () => {
    const u = new URL(ORIGIN + '/calendar?returnTo=' + encodeURIComponent('/search?q=secret') + '&drug=x');
    const clean = withoutJournalText(u)!;
    expect(clean.search).not.toMatch(/secret|drug/);
  });
});
