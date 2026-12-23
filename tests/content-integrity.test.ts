/* red-team K1/K3: content that a poisoned pull request could alter without
   breaking any behaviour test. Changing a crisis number, a resource link or
   adding a URL or phone number to a message catalogue has to edit this file,
   which makes it a reviewed change. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RESOURCES } from '../src/lib/resources/directory.ts';
import { BUNDLED_PACKS } from '../src/lib/data/packs.ts';

const root = resolve(__dirname, '..');

/** key -> [phone, url], pinned 2026-12-08 against directory.ts (reviewed 2026-10-21). */
const EXPECTED: Record<string, [string | undefined, string | undefined]> = {
  'pl-lambda': ['+48 22 628 52 22', 'https://www.lambdawarszawa.org/wsparcie'],
  'pl-116123': ['116 123', 'https://116sos.pl/'],
  'pl-centrum-wsparcia': ['800 70 2222', 'https://centrumwsparcia.pl/'],
  'pl-116111': ['116 111', 'https://116111.pl/'],
  'pl-transfuzja': [undefined, 'https://www.transfuzja.org/pomoc'],
  'pl-tranzycja': [undefined, 'https://tranzycja.pl/'],
  'pl-zaimki': [undefined, 'https://zaimki.pl/'],
  'int-translifeline': ['+1 877 565 8860', 'https://translifeline.org/'],
  'int-mindline-trans': ['+44 300 330 5468', 'https://www.mindinsomerset.org.uk/our-services/mindline-trans/'],
  'int-gdb': [undefined, 'https://genderdysphoria.fyi/'],
  'int-transfemscience': [undefined, 'https://transfemscience.org/'],
  'int-wpath-soc8': [undefined, 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9553112/']
};

describe('red-team K1: crisis and support resources are pinned', () => {
  it('the directory holds exactly the reviewed numbers and addresses', () => {
    const actual = Object.fromEntries(RESOURCES.map((r) => [r.key, [r.phone, r.url]]));
    expect(actual).toEqual(EXPECTED);
  });

  it('every address is https and every number is plain digits, spaces and a plus', () => {
    for (const r of RESOURCES) {
      if (r.url) expect(new URL(r.url).protocol, r.key).toBe('https:');
      if (r.phone) expect(r.phone, r.key).toMatch(/^\+?[\d ]+$/);
    }
  });
});

/** Message key -> the exact matches it may carry. Vetted 2026-12-08: every
    match in en.json and pl.json today. */
const MESSAGE_ALLOWLIST: Record<string, string[]> = {
  clinician_summary_dob_placeholder: ['1995-04-12']
};

/** Pack -> string key -> the exact matches it may carry, in every language file of the pack.
    Vetted 2026-12-16, when the Polish pack's sources moved here from the catalogues. */
const PACK_ALLOWLIST: Record<string, Record<string, string[]>> = {
  pl: { sources: ['tranzycja.pl', 'gov.pl'] }
};

/** Matches only one catalogue carries. Vetted 2026-12-13: the Polish label
    of the comfort list's text action, "Napisz SMS: {{text}}", is a word and
    a colon, not an sms: link. */
const LOCALE_ALLOWLIST: Record<string, Record<string, string[]>> = {
  pl: { comfort_list_text: ['SMS:'] }
};

const LINKISH = [
  /(?:https?|ftp|tel|mailto|sms|intent|javascript|data):[^\s"<)]*/gi,
  /\bwww\.[^\s"<)]+/gi,
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  /\b[\w-]+(?:\.[\w-]+)*\.(?:app|org|com|pl|net|io|eu|dev|info|me|uk|gov|edu)\b/gi,
  /\+?\d[\d ()-]{6,}\d/g,
  /\b(?:112|116 ?\d{3}|800[ \d]+|999|911|988)\b/g
];

describe('red-team K3: message catalogues carry no stray URL, address or phone number', () => {
  for (const locale of ['en', 'pl']) {
    it(`${locale}.json matches only the vetted allowlist`, () => {
      const catalogue = JSON.parse(readFileSync(resolve(root, `messages/${locale}.json`), 'utf8')) as Record<string, unknown>;
      expect(Object.keys(catalogue).length).toBeGreaterThan(1000);
      const found: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(catalogue)) {
        if (typeof value !== 'string') continue;
        const hits = LINKISH.flatMap((re) => value.match(re) ?? []);
        // a hit that is a substring of an earlier hit (a domain inside a URL) is the same finding
        const unique = [...new Set(hits)].filter((h, _, all) => !all.some((o) => o !== h && o.includes(h)));
        if (unique.length) found[key] = unique.sort();
      }
      const allowlist = { ...MESSAGE_ALLOWLIST, ...LOCALE_ALLOWLIST[locale] };
      expect(found).toEqual(Object.fromEntries(Object.entries(allowlist).map(([k, v]) => [k, [...v].sort()])));
    });
  }
});

describe('red-team K3: country packs carry no stray URL, address or phone number', () => {
  for (const { pack, texts } of BUNDLED_PACKS) {
    for (const [language, text] of Object.entries(texts)) {
      it(`${pack.key}/${language}.json matches only the vetted allowlist`, () => {
        const found: Record<string, string[]> = {};
        for (const [key, value] of Object.entries(text)) {
          const hits = LINKISH.flatMap((re) => value.match(re) ?? []);
          const unique = [...new Set(hits)].filter((h, _, all) => !all.some((o) => o !== h && o.includes(h)));
          if (unique.length) found[key] = unique.sort();
        }
        // A translation may be unfinished: only the strings it holds are checked.
        const allowlist = Object.entries(PACK_ALLOWLIST[pack.key] ?? {}).filter(([key]) => language === pack.source || key in text);
        expect(found).toEqual(Object.fromEntries(allowlist.map(([k, v]) => [k, [...v].sort()])));
      });
    }
  }
});
