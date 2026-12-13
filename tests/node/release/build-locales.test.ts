import { describe, expect, it } from 'vitest';
import { composeShell, selectLocale } from '../../../scripts/build-locales.mjs';
import { LOCALES } from '../../../scripts/locales.mjs';

function shell(locale: string, version = '123') {
  return `<html><head><script>/* boot preferences */</script><meta http-equiv="content-security-policy" content="script-src 'self'; object-src 'none'"><link rel="x-modulepreload" href="/_app/immutable/chunks/${locale}.js"><link href="/_app/immutable/assets/style.css" rel="stylesheet"></head><body><div><script>{ __sveltekit_${version} = { base: "" }; const element = document.currentScript.parentElement; Promise.all([import("/_app/immutable/entry/start.${locale}.js"),import("/_app/immutable/entry/app.${locale}.js")]).then(([kit, app]) => { kit.start(app, element); }); }</script></div></body></html>`;
}

describe('locale shell selection', () => {
  it('matches saved locale before ordered browser language negotiation', () => {
    expect(selectLocale('PL', ['en-US'], LOCALES)).toBe('pl');
    expect(selectLocale('invalid', ['fr', 'pl-PL', 'en-US'], LOCALES)).toBe('pl');
    expect(selectLocale(null, ['EN-gb', 'pl'], LOCALES)).toBe('en');
    expect(selectLocale(null, ['fr'], LOCALES)).toBe('en');
  });
  it('picks any listed language, and the first one when none is asked for', () => {
    const three = ['en', 'pl', 'xx'];
    expect(selectLocale(null, ['xx-YY', 'en'], three)).toBe('xx');
    expect(selectLocale('XX', ['pl'], three)).toBe('xx');
    expect(selectLocale(null, ['xx'], LOCALES)).toBe('en');
  });
  it('keeps startup graphs separate and selects before imports', () => {
    const result = composeShell({ en: shell('en'), pl: shell('pl') });
    expect(result.graph.en).toContain('/_app/immutable/chunks/en.js');
    expect(result.graph.en).not.toContain('/_app/immutable/chunks/pl.js');
    expect(result.graph.pl).toContain('/_app/immutable/chunks/pl.js');
    expect(result.html).toContain('import(engenderLocaleGraph.entries[0])');
    expect(result.html).toContain('const engenderLocaleGraphs');
    expect(result.html).toContain("object-src 'none'");
    expect(result.selectorGzipBytes).toBeGreaterThan(0);
  });
  it('keeps a graph for every language it is given', () => {
    const result = composeShell({ en: shell('en'), pl: shell('pl'), xx: shell('xx') });
    expect(Object.keys(result.graph)).toEqual(['en', 'pl', 'xx']);
    expect(result.graph.xx).toContain('/_app/immutable/chunks/xx.js');
    expect(result.html).toContain('["en","pl","xx"])');
  });
  it('refuses version, stylesheet and bootstrap changes', () => {
    expect(() => composeShell({ en: shell('en'), pl: shell('pl', '456') })).toThrow('share one SvelteKit version');
    expect(() => composeShell({ en: shell('en'), pl: shell('pl').replace('style.css', 'other.css') })).toThrow('share their startup stylesheets');
    expect(() => composeShell({ en: shell('en').replace('kit.start(app, element)', 'kit.launch()'), pl: shell('pl') })).toThrow('exactly one SvelteKit startup');
  });
});
