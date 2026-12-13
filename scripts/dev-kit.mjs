/* The browser tier's gallery pages inside the dev server, at /dev/kit/, with switches for
   palette, theme and reduced motion.

   Nothing is copied: /dev/kit/<name>.html is tests/browser-tier/<name>.html, served by the
   same Vite config the harness scripts (tests/tools/<name>-gallery.mjs) use, so the pages and
   their stubs and stylesheets are the ones those scripts screenshot. That config is a second
   Vite server in middleware mode, started on the first request, which is why a gallery never
   meets the app's own boot (the gates gallery drives a boot store of its own).

   A plugin that applies to `serve` only: it is not part of a build or of the hosted demo,
   and no file under src/ imports a gallery (tests/node/ui/dev-tools-gating.test.ts). */
import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTES } from '../tests/palettes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tierDir = resolve(root, 'tests/browser-tier');
export const DEV_KIT_BASE = '/dev/kit/';

/** The galleries, named as the harness pages are: `kit` for kit-gallery.svelte and kit.html. */
export const galleryNames = () =>
  readdirSync(tierDir)
    .filter((file) => file.endsWith('-gallery.svelte'))
    .map((file) => file.slice(0, -'-gallery.svelte'.length))
    .sort();

/** @param {string} value */
const option = (value) => `<option value="${value}">${value}</option>`;

export function renderIndex(names = galleryNames()) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>kit galleries</title>
<style>
  body { margin: 0; font: 13px/1.2 system-ui, sans-serif; background: #f2f2f2; color: #111; }
  header { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 8px 12px; background: #fff; border-bottom: 1px solid #ccc; position: sticky; top: 0; }
  iframe { display: block; width: 100%; max-width: 430px; height: calc(100vh - 44px); margin: 0 auto; border: 0; background: #fff; }
</style>
</head>
<body data-dev-kit>
<header>
  <label>Gallery <select id="gallery">${names.map(option).join('')}</select></label>
  <label>Palette <select id="palette">${PALETTES.map(option).join('')}</select></label>
  <label>Theme <select id="theme">${['dark', 'light'].map(option).join('')}</select></label>
  <label><input id="reduced" type="checkbox"> Reduced motion</label>
  <a href="/" id="app">App</a>
</header>
<iframe id="frame" title="gallery"></iframe>
<script>
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const first = (select, value) => { if ([...select.options].some((o) => o.value === value)) select.value = value; };
  first($('gallery'), query.get('gallery')); first($('palette'), query.get('palette')); first($('theme'), query.get('theme'));
  $('reduced').checked = query.get('motion') === 'reduce';

  const OWN = { Palette: () => $('palette').value, Theme: () => $('theme').value, Motion: () => ($('reduced').checked ? 'reduce' : 'full') };

  /* The gallery's own selectors are driven the way a script's selectOption drives them, since
     its drawing reads its own state, and a change made on one of them moves the switches. */
  function apply() {
    const doc = $('frame').contentDocument;
    if (!doc || !doc.body) return;
    const html = doc.documentElement;
    html.dataset.palette = $('palette').value;
    html.dataset.theme = $('theme').value;
    if ($('reduced').checked) html.dataset.a11yMotion = 'reduce'; else delete html.dataset.a11yMotion;
    for (const [label, value] of Object.entries(OWN)) {
      const select = doc.querySelector('select[aria-label="' + label + '"]');
      if (!select || select.value === value() || ![...select.options].some((o) => o.value === value())) continue;
      select.value = value();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function remember() {
    const next = new URLSearchParams({ gallery: $('gallery').value, palette: $('palette').value, theme: $('theme').value });
    if ($('reduced').checked) next.set('motion', 'reduce');
    history.replaceState(null, '', '?' + next);
  }

  function open() {
    const name = $('gallery').value;
    const frame = $('frame');
    frame.onload = () => {
      const doc = frame.contentDocument;
      /* The mount publishes once the gallery has mounted, after its own first stamp. */
      const timer = setInterval(() => {
        if (!doc.body.hasAttribute('data-' + name + '-ready')) return;
        clearInterval(timer);
        apply();
        doc.addEventListener('change', (event) => {
          const label = event.target.getAttribute && event.target.getAttribute('aria-label');
          if (label === 'Palette') $('palette').value = event.target.value;
          else if (label === 'Theme') $('theme').value = event.target.value;
          else if (label === 'Motion') $('reduced').checked = event.target.value === 'reduce';
          remember();
        });
      }, 100);
    };
    frame.src = '${DEV_KIT_BASE}' + name + '.html';
  }

  $('gallery').onchange = () => { remember(); open(); };
  for (const id of ['palette', 'theme', 'reduced']) $(id).onchange = () => { remember(); apply(); };
  remember();
  open();
</script>
</body>
</html>
`;
}

/** @returns {import('vite').Plugin} */
export function devKit() {
  return {
    name: 'engender:dev-kit',
    apply: 'serve',
    configureServer(server) {
      /** @type {Promise<import('vite').ViteDevServer> | undefined} */
      let tier;
      server.httpServer?.once('close', () => void tier?.then((started) => started.close()));
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        const bare = DEV_KIT_BASE.slice(0, -1);
        if (!path.startsWith(bare)) return next();
        if (path === bare) {
          res.statusCode = 302;
          res.setHeader('Location', DEV_KIT_BASE);
          res.end();
          return;
        }
        if (path === DEV_KIT_BASE) {
          res.setHeader('Content-Type', 'text/html');
          res.setHeader('Cache-Control', 'no-store');
          res.end(renderIndex());
          return;
        }
        try {
          tier ??= import('vite').then(({ createServer }) =>
            createServer({
              configFile: resolve(tierDir, 'browser-tier.vite.config.ts'),
              base: DEV_KIT_BASE,
              appType: 'mpa',
              // The app's server owns .vite, the socket and the port.
              cacheDir: resolve(root, 'node_modules/.vite-dev-kit'),
              server: { middlewareMode: true, hmr: false }
            })
          );
          (await tier).middlewares(req, res, next);
        } catch (error) {
          next(error);
        }
      });
    }
  };
}
