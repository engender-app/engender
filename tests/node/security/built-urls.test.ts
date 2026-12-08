/* The built output holds no http(s) address outside scripts/scan-build-urls.mjs's
   allowlist (ADR-0100). The first tests pin the matcher; the last reads the real
   build, so run npm run build before npm test, as for csp.test.ts. */
import { existsSync } from 'node:fs';
import { expect, test } from 'vitest';
import { disallowedUrls, scanBuiltUrls } from '../../../scripts/scan-build-urls.mjs';

test('a remote address in a bundle is reported, in a string, a template or CSS', () => {
  expect(disallowedUrls('fetch("https://collector.example.net/ping?x=1")')).toEqual(['https://collector.example.net']);
  expect(disallowedUrls('const u=`http://evil.test:8080/a`')).toEqual(['http://evil.test']);
  expect(disallowedUrls('a{background:url(https://cdn.jsdelivr.net/x.png)}')).toEqual(['https://cdn.jsdelivr.net']);
});

test('a listed host passes, and a look-alike of one does not', () => {
  expect(disallowedUrls('xmlns="http://www.w3.org/2000/svg" https://github.com/engender-app/engender')).toEqual([]);
  expect(disallowedUrls('https://www.w3.org.evil.test/a https://notgithub.com/')).toEqual(['https://www.w3.org.evil.test', 'https://notgithub.com']);
});

test.skipIf(!existsSync('build'))('the real build has no remote URL outside the allowlist', () => {
  expect(scanBuiltUrls('build')).toEqual([]);
});
