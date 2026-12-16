/* The install contract. A manifest is inert data, so nothing at
   runtime fails loudly when a field goes missing - the app simply stops
   being installable, or installs with a stale colour or a shortcut that
   404s. These assertions are the parts of it that have to stay true, read
   off the file the build copies verbatim into the release.

   What Chromium itself makes of the file is checked where a browser is
   available: tests/browser-tier/verify-build.mjs asks it whether the built
   app is installable.

   Greps by design. A manifest is data: the check is that a
   field holds a value, read off the file the build ships, and there is
   nothing to run. */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { bootLanguages } from '../../../scripts/locales.mjs';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const exists = (path: string) => existsSync(fileURLToPath(new URL(path, root)));

/** The build writes the app's languages into the script (hooks.server.ts); the test does the same. */
const withLanguages = (script: string) => script.replace('/*boot-languages*/{}', () => JSON.stringify(bootLanguages()));

const manifest = JSON.parse(read('static/manifest.webmanifest'));
const disguised = JSON.parse(read('static/manifest-notes.webmanifest'));
const polish = JSON.parse(read('static/manifest-pl.webmanifest'));
const disguisedPolish = JSON.parse(read('static/manifest-notes-pl.webmanifest'));

describe('the web app manifest', () => {
  it('offers an Apple install icon and hides its flag before disguised boot', () => {
    const html = read('src/app.html');
    const href = html.match(/<link rel="apple-touch-icon" href="([^"]+)"/)?.[1];
    expect(href).toBeDefined();
    const script = withLanguages(html.match(/<script>([\s\S]*?)<\/script>/)![1]);
    for (const disguise of [false, true]) {
      const links: Record<string, { href: string }> = {
        'link[rel="icon"]': { href: '/favicon-trans.svg' },
        'link[rel="manifest"]': { href: '/manifest.webmanifest' },
        'link[rel="apple-touch-icon"]': { href: href! }
      };
      runInNewContext(script, {
        localStorage: { getItem: () => JSON.stringify({ disguise }) },
        document: { documentElement: { dataset: {} }, querySelector: (key: string) => links[key] },
        navigator: { language: 'en' }, matchMedia: () => ({ matches: false }), addEventListener: () => {},
        performance: { getEntriesByType: () => [] }
      });
      const file = links['link[rel="apple-touch-icon"]'].href.replace('%sveltekit.assets%', 'static');
      expect(file).toBe(disguise ? 'static/apple-touch-icon-notes.png' : 'static/apple-touch-icon.png');
      expect(exists(file)).toBe(true);
    }
  });

  it('uses the localised decoy title before first paint', () => {
    const script = withLanguages(read('src/app.html').match(/<script>([\s\S]*?)<\/script>/)![1]);
    for (const locale of ['en', 'pl']) {
      const document = {
        title: 'engender', documentElement: { dataset: {} },
        querySelector: () => ({ href: '/manifest.webmanifest' })
      };
      runInNewContext(script, {
        localStorage: { getItem: (key: string) => key === 'PARAGLIDE_LOCALE' ? locale : JSON.stringify({ disguise: true }) },
        document, navigator: { language: 'en' }, matchMedia: () => ({ matches: false }), addEventListener: () => {},
        performance: { getEntriesByType: () => [] }
      });
      expect(document.title).toBe(locale === 'pl' ? 'Notatki' : 'Notes');
    }
  });

  it('offers raster install icons in both languages and under disguise', () => {
    for (const candidate of [manifest, polish, disguised, disguisedPolish]) {
      for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
        const icon = candidate.icons.find((item: { sizes: string; type: string; purpose: string }) =>
          item.sizes === size && item.type === 'image/png' && item.purpose === purpose);
        expect(icon, `${candidate.lang}: ${candidate.name} ${size} ${purpose}`).toBeDefined();
        const png = readFileSync(new URL(`static${icon.src}`, root));
        expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
        expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(size);
      }
    }
  });

  it('names the app and installs it as a standalone window', () => {
    expect(manifest.name).toBe('engender');
    expect(manifest.short_name).toBe('engender');
    // Not 'browser': a display mode of 'browser' is the one value that makes
    // Chromium refuse to install the app at all.
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
  });

  it('carries the theme colours the app paints its own first frame with', () => {
    /* app.html stamps a theme-color before any module parses, and the layout
       replaces it with the live palette's background once preferences load.
       The manifest is what the OS paints around the window and on the splash
       screen before either runs, so it has to agree with that first frame or
       an install flashes a colour the app never uses. */
    const firstFrame = read('src/app.html').match(/name="theme-color" content="(#[0-9A-Fa-f]{6})"/);
    expect(firstFrame).not.toBeNull();
    expect(manifest.theme_color).toBe(firstFrame![1]);
    expect(manifest.background_color).toBe(firstFrame![1]);
  });

  it('locks the installed app to portrait in both languages and under disguise', () => {
    /* A browser tab cannot be locked; an installed window can. The app has no landscape
       layout. */
    for (const candidate of [manifest, polish, disguised, disguisedPolish]) {
      expect(candidate.orientation, `${candidate.lang}: ${candidate.name}`).toBe('portrait');
    }
  });

  it('points at local icons that are in the repository', () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/')).toBe(true);
      expect(exists(`static${icon.src}`)).toBe(true);
    }
  });

  it('offers a maskable icon as well as a plain one', () => {
    // Without a maskable icon, Android crops the plain one into whatever
    // shape the launcher uses and clips the flag's outer stripes.
    const purposes = manifest.icons.map((icon: { purpose?: string }) => icon.purpose ?? 'any');
    expect(purposes).toContain('any');
    expect(purposes).toContain('maskable');
  });

  it('exposes New entry as a shortcut into a route that exists', () => {
    expect(manifest.shortcuts).toHaveLength(1);
    const [shortcut] = manifest.shortcuts;
    expect(shortcut.name).toBe('New entry');
    expect(shortcut.url).toBe('/entry/new/today');
    // The route reads 'today' as a day parameter, so a long-press shortcut
    // opens the editor on the current epoch day without a date in the URL.
    expect(exists('src/routes/entry/new/[day]/+page.svelte')).toBe(true);
    expect(read('src/routes/entry/new/[day]/+page.svelte')).toContain('parseDayParam(page.params.day, untrack(currentDay))');
  });

  it('keeps install text and shortcut destination paired across languages', () => {
    expect(manifest.lang).toBe('en');
    expect(polish.lang).toBe('pl');
    expect(polish.description).toBe('Dziennik zostaje na tym urządzeniu. Bez konta.');
    expect(polish.shortcuts[0].name).toBe('Nowy wpis');
    expect(polish.shortcuts[0].url).toBe(manifest.shortcuts[0].url);
    for (const key of ['id', 'name', 'start_url', 'scope', 'display', 'theme_color', 'background_color']) {
      expect(polish[key], key).toEqual(manifest[key]);
    }
    expect(polish.icons).toEqual(manifest.icons);
  });
});

/* The disguised install. An installed app has no tab strip, so this file is the whole
   disguise there: whatever it says is what the launcher, the window switcher and the
   install prompt say. */
describe('the disguised manifest', () => {
  it('says nothing about a journal, a transition or this app', () => {
    const words = /gender|diary|transition|journal|trans|entry|entries|mood|hrt/i;
    for (const [field, value] of Object.entries(disguised)) {
      if (typeof value === 'string') expect(value, field).not.toMatch(words);
    }
    expect(disguised.name).toBe('Notes');
    expect(disguised.short_name).toBe('Notes');
    // No shortcuts at all rather than renamed ones: a long-press menu is one
    // more surface to keep neutral, and the disguise loses nothing without it.
    expect(disguised.shortcuts).toBeUndefined();
    expect(disguisedPolish.lang).toBe('pl');
    expect(disguisedPolish.name).toBe('Notatki');
    expect(disguisedPolish.short_name).toBe('Notatki');
    expect(disguisedPolish.description).toBe('Miejsce na Twoje notatki.');
    expect(disguisedPolish.shortcuts).toBeUndefined();
  });

  it('is the same app renamed, not a second app to install', () => {
    /* id, start_url and scope are what a browser matches an install against.
       Diverge on any of them and a disguised visit offers a fresh install
       next to the one already on the device, which is the opposite of the
       point: two apps where there was one, and one of them still named. */
    for (const key of ['id', 'start_url', 'scope', 'display', 'theme_color', 'background_color']) {
      expect(disguised[key], key).toBe(manifest[key]);
    }
  });

  it('carries its own icons, in the repository, for both purposes', () => {
    expect(disguised.icons.length).toBe(manifest.icons.length);
    for (const icon of disguised.icons) {
      expect(icon.src).not.toBe('/icons/icon.svg');
      expect(exists(`static${icon.src}`)).toBe(true);
      // A flag left in the disguised icon would defeat the whole file.
      expect(read(`static${icon.src}`)).not.toContain('#5BCEFA');
    }
    const purposes = disguised.icons.map((icon: { purpose?: string }) => icon.purpose ?? 'any');
    expect(purposes).toContain('any');
    expect(purposes).toContain('maskable');
  });

  it('is what the document points at while disguised, from before first paint', () => {
    const appHtml = read('src/app.html');
    const manifestLink = '<link rel="manifest" href="%sveltekit.assets%/manifest.webmanifest" />';
    const manifestLinkAt = appHtml.indexOf(manifestLink);
    const scriptAt = appHtml.indexOf('<script>');

    /* The head script only wins the race if the parser has already created
       the manifest link by the time the script runs. Move the link below the
       script and this test fails even though both files still name the
       neutral manifest somewhere. */
    expect(manifestLinkAt).toBeGreaterThan(-1);
    expect(scriptAt).toBeGreaterThan(-1);
    expect(manifestLinkAt).toBeLessThan(scriptAt);
    expect(appHtml).toContain("const manifest = document.querySelector('link[rel=\"manifest\"]');");
    expect(appHtml).toContain(
      "manifest.href = manifest.href.replace('manifest.webmanifest', 'manifest-notes.webmanifest');"
    );

    /* app.html swaps it before first paint; the layout keeps it in step
       when the toggle moves after boot. Which name each of them should
       land on is the shared rule's answer, asserted against
       prefs/fixtures/document-chrome.json by documentChrome.test.ts and
       app-html-chrome.test.ts. All that is left for a source read is that
       the layout takes its href from that rule rather than deciding again
       on its own. */
    expect(read('src/routes/+layout.svelte')).toContain('asset(manifest as AssetPath)');
    expect(appHtml).toContain("localStorage.getItem('PARAGLIDE_LOCALE')");
    expect(appHtml).toContain("manifest.href.replace('.webmanifest', '-' + locale + '.webmanifest')");
    expect(read('src/routes/+layout.svelte')).toContain('manifestFor(chrome.manifest, getLocale())');
  });
});
