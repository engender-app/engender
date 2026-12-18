/* The Settings search list must name every place Settings can take somebody. A new route under
   /settings, or a new row on the Settings page, with no entry in the registry fails here, so
   the search field never goes stale. Each entry also has to have words in both languages. */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/paraglide/messages.js', async () => await import('../paraglide/messages.js'));
vi.mock('#lib/data/fold.ts', async () => await import('../data/fold.ts'));
vi.mock('#lib/notificationsTitle.ts', async () => {
  const { m } = await import('../paraglide/messages.js');
  return { notificationsTitle: () => m.notif_title_web() };
});

const { SETTINGS_DESTINATIONS, findSettings } = await import('./registry.ts');
const { overwriteGetLocale, baseLocale } = await import('../paraglide/runtime.js');

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) => readFileSync(`${root}/${path}`, 'utf8');
const keys = new Set(SETTINGS_DESTINATIONS.map((d) => d.key));
const hrefs = new Set(SETTINGS_DESTINATIONS.flatMap((d) => ('href' in d.target ? [d.target.href] : [])));

function inLocale<T>(locale: 'en' | 'pl', body: () => T): T {
  overwriteGetLocale(() => locale);
  try {
    return body();
  } finally {
    overwriteGetLocale(() => baseLocale);
  }
}

const everything = { native: true, android: true, notes: true };
const web = { native: false, android: false, notes: false };

describe('every Settings destination is searchable', () => {
  it('has an entry for each route under /settings', () => {
    const routes = readdirSync(`${root}/src/routes/settings`, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `/settings/${entry.name}`);
    expect(routes.length).toBeGreaterThan(10);
    const missing = routes.filter((route) => !hrefs.has(route));
    expect(missing).toEqual([]);
  });

  /* Rows that are not Settings destinations: setup links and the About sheet's outside links. */
  const NOT_DESTINATIONS = new Map([
    ['erase-backup', 'the erase sheet points at Export, which has its own entry'],
    ['about-guide', 'an outside link'],
    ['about-site', 'an outside link'],
    ['about-privacy', 'an outside link'],
    ['about-source', 'an outside link'],
    ['settings-search-none', 'the no-result notice']
  ]);

  it('has an entry for each row and control on the Settings page', () => {
    const source = read('src/routes/settings/+page.svelte') + read('src/lib/components/DisguiseSetting.svelte') + read('src/lib/components/CheckForUpdatesRow.svelte');
    const rowKeys = [...source.matchAll(/\bkey="([a-z-]+)"/g)].map((match) => match[1]);
    expect(rowKeys).toContain('trash');
    const missing = rowKeys.filter((key) => !keys.has(key) && !NOT_DESTINATIONS.has(key));
    expect(missing).toEqual([]);
  });

  it('names a destination only once, and no exemption has gone stale', () => {
    expect(keys.size).toBe(SETTINGS_DESTINATIONS.length);
    const source = read('src/routes/settings/+page.svelte');
    for (const key of NOT_DESTINATIONS.keys()) expect(source).toContain(`key="${key}"`);
  });
});

describe.each(['en', 'pl'] as const)('the registry in %s', (locale) => {
  it('gives every entry a title, an area and keywords', () => {
    inLocale(locale, () => {
      for (const d of SETTINGS_DESTINATIONS) {
        expect(d.title().trim(), `${d.key} title`).not.toBe('');
        expect(d.where().trim(), `${d.key} area`).not.toBe('');
        expect(d.keywords().trim(), `${d.key} keywords`).not.toBe('');
        expect(d.keywords(), `${d.key} keywords`).not.toMatch(/[—–]/);
      }
    });
  });
});

describe('finding', () => {
  it('lists a setting by part of its name, in English', () => {
    inLocale('en', () => {
      expect(findSettings('lock', everything).map((d) => d.key)).toContain('security');
      expect(findSettings('tag gro', everything).map((d) => d.key)[0]).toBe('tag-groups');
    });
  });

  it('lists a setting by part of its name or a keyword, in Polish, with or without the diacritics', () => {
    inLocale('pl', () => {
      expect(findSettings('blokad', everything).map((d) => d.key)).toContain('security');
      expect(findSettings('haslo', everything).map((d) => d.key)).toContain('passphrase');
      expect(findSettings('kopia', everything).map((d) => d.key)).toContain('export');
      expect(findSettings('grupy tag', everything).map((d) => d.key)[0]).toBe('tag-groups');
    });
  });

  it('puts a name match before a keyword match, and says nothing for a word that matches nothing', () => {
    inLocale('en', () => {
      const keys = findSettings('trash', everything).map((d) => d.key);
      expect(keys[0]).toBe('trash');
      expect(findSettings('zzzzqq', everything)).toEqual([]);
      expect(findSettings('   ', everything)).toEqual([]);
    });
  });

  it('leaves out a row the platform does not draw', () => {
    inLocale('en', () => {
      expect(findSettings('reminders', web).map((d) => d.key)).not.toContain('reminders');
      expect(findSettings('reminders', everything).map((d) => d.key)).toContain('reminders');
      expect(findSettings('app icon', web).map((d) => d.key)).not.toContain('launcher-icon-shape');
    });
  });

  it('lists Check for updates on the web and not in the installed app', () => {
    inLocale('en', () => {
      expect(findSettings('check for updates', web).map((d) => d.key)).toContain('about-check-updates');
      expect(findSettings('check for updates', everything).map((d) => d.key)).not.toContain('about-check-updates');
      expect(findSettings('new version', web).map((d) => d.key)).toContain('about-check-updates');
    });
  });

  it('lists Reset appearance by its name and by what it resets', () => {
    inLocale('en', () => {
      expect(findSettings('reset appearance', everything).map((d) => d.key)[0]).toBe('reset-appearance');
      expect(findSettings('defaults', web).map((d) => d.key)).toContain('reset-appearance');
    });
    inLocale('pl', () => {
      expect(findSettings('domyslny wyglad', web).map((d) => d.key)).toContain('reset-appearance');
    });
  });
});
