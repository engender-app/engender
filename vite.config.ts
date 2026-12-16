import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglide } from './scripts/paraglide.mjs';
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import { appVersion } from './scripts/app-version.mjs';
import { bootLanguages } from './scripts/locales.mjs';
import { devKit } from './scripts/dev-kit.mjs';
import { lockfilePackages } from './scripts/check-licences.mjs';
import { noticesFromDisk, packagePathOf } from './scripts/licence-notices.mjs';
import capacitorConfig from './capacitor.config.ts';
import kitConfig from './kit.config.js';
import { buildRequestHandler } from './tests/serve-build.mjs';

/* What the client build actually emitted, written where src/service-worker.ts
   can import it - the shell cannot be precached from SvelteKit's own `build`
   list, which omits the database worker and its copy of the SQLite
   WASM. verify-build.mjs fails if anything the build wrote is missing from
   the cache the worker fills. */
const GENERATED = 'src/lib/pwa/emitted-client-assets.generated.ts';
const locale = process.env.ENGENDER_BUILD_LOCALE;
const previousAssets = process.env.ENGENDER_PREVIOUS_ASSETS
  ? JSON.parse(readFileSync(process.env.ENGENDER_PREVIOUS_ASSETS, 'utf8')) as string[]
  : [];


/* Groups the layout's startup graph into one chunk. The group names only the root, and Rolldown
   captures its static dependencies itself (includeDependenciesRecursively, the default). Rolldown
   follows the bindings it linked, so of the Paraglide catalogue only the messages the layout calls
   come along, and nothing the group needs is left in an entry chunk for the group to import back.
   Left out, those modules land in the layout's entry and close a static cycle with the group.

   Kit's payload module is the one dependency the group must not capture. Kit's start entry imports
   only that module, hands it the page's payload in init(), and only then imports the rest of the
   client, whose modules read it as they evaluate ($app/env's version, $app/paths). Captured, it
   makes the start entry import the whole group, which then evaluates before init(): version came
   out undefined, so every error page took the app for outdated and reloaded itself forever. The
   start entry's one other static dependency, Vite's preload helper for that import, goes in the
   same small chunk: left to automatic chunking it shares a chunk with app modules that import
   the group. */
const LAYOUT = resolve('src/routes/+layout.svelte');
const isKitPayload = (id: string) => id.endsWith('/@sveltejs/kit/src/runtime/client/payload.js');
const KIT_START_GROUP = {
  name: 'kit-start',
  priority: 2,
  test: (id: string) => isKitPayload(id) || id.endsWith('vite/preload-helper.js')
};
/** The demo's early worker owner: the modules src/lib/data/demo/prewarm.ts loads the worker with. */
const DEMO_BOOTSTRAP = ['src/lib/data/sqlite/mc-driver.ts', 'src/lib/data/legacy-journal.ts', 'src/lib/platform.ts']
  .map((file) => resolve(file));

function layoutStartupChunks(): Plugin {
  const demo = process.env.VITE_DEMO === '1';
  let entry: string | undefined;
  return {
    name: 'engender:layout-startup-chunks',
    // SvelteKit builds its ssr, client and serviceWorker environments through this one config.
    applyToEnvironment: (environment) => environment.name === 'client',
    buildStart() {
      entry = demo ? this.emitFile({ type: 'chunk', id: 'src/lib/data/demo/prewarm.ts', name: 'demo-prewarm' }) : undefined;
    },
    outputOptions(options) {
      const groups = demo
        ? [
            KIT_START_GROUP,
            // Keep the early worker owner small while the screen bundle loads. Its higher priority
            // claims the bootstrap modules before the screen group captures them too.
            { name: 'demo-worker-bootstrap', priority: 1, test: (id: string) => DEMO_BOOTSTRAP.includes(id) },
            { name: 'demo-startup', test: (id: string) => id === LAYOUT || id === resolve('src/routes/+page.svelte') }
          ]
        : [KIT_START_GROUP, { name: 'layout-startup', test: (id: string) => id === LAYOUT }];
      // SvelteKit sets its own group (the route manifest), so add to the list rather than replace it.
      const splitting = typeof options.codeSplitting === 'object' ? options.codeSplitting : {};
      return { ...options, codeSplitting: { ...splitting, groups: [...(splitting.groups ?? []), ...groups] } };
    },
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
      // Whatever Kit's start entry loads statically evaluates before init(): none of it may read
      // the payload. A module that reads it imports the payload module itself.
      const start = chunks.find((chunk) => chunk.facadeModuleId?.endsWith('/@sveltejs/kit/src/runtime/client/entry.js'));
      if (!start) this.error("SvelteKit's start entry is missing");
      const early = new Set<string>();
      const reach = (file: string) => {
        if (early.has(file)) return;
        early.add(file);
        const chunk = bundle[file];
        if (chunk?.type === 'chunk') for (const imported of chunk.imports) reach(imported);
      };
      reach(start.fileName);
      for (const file of early) {
        const chunk = bundle[file];
        if (chunk?.type !== 'chunk') continue;
        const readers = Object.keys(chunk.modules).filter((id) => id !== start.facadeModuleId &&
          this.getModuleInfo(id)?.importedIds.some(isKitPayload));
        if (readers.length) this.error(`SvelteKit's start entry evaluates ${readers.join(', ')} before init() sets the payload`);
      }
      if (demo) return;
      const startup = chunks.find((chunk) => chunk.name === 'layout-startup');
      if (!startup) this.error('The production layout startup chunk is missing');
      // Captured dependencies are eager already. A module that should stay lazy is not.
      for (const id of Object.keys(startup.modules)) {
        const source = id.split('?')[0];
        if ((source.includes('/src/routes/') && source !== LAYOUT) ||
            source.endsWith('/src/lib/components/VocabularyManagerSheets.svelte') ||
            source.endsWith('/src/lib/navigation/RetainedDoors.svelte') ||
            source.endsWith('/src/lib/data/vocabulary/vocabulary.ts')) {
          this.error(`Layout startup grouping crosses a lazy or bootstrap boundary: ${id}`);
        }
      }
      // Check the rendered chunk graph: source imports do not establish this.
      const complete = new Set<string>();
      const active = new Set<string>();
      const visit = (file: string) => {
        if (active.has(file)) this.error(`Layout startup grouping creates a static chunk cycle: ${file}`);
        if (complete.has(file)) return;
        active.add(file);
        const chunk = bundle[file];
        if (chunk?.type === 'chunk') for (const imported of chunk.imports) visit(imported);
        active.delete(file);
        complete.add(file);
      };
      for (const chunk of chunks) visit(chunk.fileName);
    },
    writeBundle() {
      if (entry) writeFileSync('.svelte-kit/demo-prewarm.json', JSON.stringify(this.getFileName(entry)));
    }
  };
}

function writeEmittedClientAssets() {
  const write = (assets: string[]) => {
    mkdirSync('src/lib/pwa', { recursive: true });
    writeFileSync(
      GENERATED,
      `/* Written by the engender:emitted-client-assets plugin in\n` +
        `   vite.config.ts on every build. Not handwritten, not committed. */\n` +
        `export const emittedClientAssets = ${JSON.stringify(assets, null, 2)};\n`
    );
  };

  return {
    name: 'engender:emitted-client-assets',
    /* Only when there is nothing there at all, so that `npm run dev` and a
       fresh clone have a module to resolve - never over a real list, because
       three builds run through this config and the client one is not last. */
    buildStart() {
      if (!existsSync(GENERATED)) write([]);
    },
    writeBundle: {
      // After Vite's own manifest plugin, and before SvelteKit reads the
      // client build and goes on to build the service worker from it.
      order: 'post' as const,
      handler(options: { dir?: string }, bundle: Record<string, unknown>) {
        // SvelteKit runs three builds through this config - server, client,
        // service worker - and only the client one emits the app's assets.
        // Its output directory is the thing that says which is which.
        if (!options.dir?.endsWith('/client')) return;
        write(
          [...new Set([...previousAssets, ...Object.keys(bundle)
            .filter((file) => file.startsWith('_app/immutable/') && !file.endsWith('.map'))
            .map((file) => `/${file}`)])].sort()
        );
      }
    }
  };
}

/* One copy of each WASM file in the build.

   SvelteKit names an asset `assets/[name].[hash][ext]` in the client bundle
   and `workers/assets/[name]-[hash][ext]` in the worker bundle, so a file
   both import - sqlite3.wasm, once for SQLocal's client and once for its
   worker - was written, precached and stored twice under two names with the
   same bytes (0.4 MB brotli each). Giving the worker bundle the client's
   pattern makes the two emit the same path with the same content, which
   Rollup writes once.

   Only the `.wasm` extension is moved. Everything else a worker emits keeps
   SvelteKit's own directory, so this changes nothing but the duplicate. */
function sharedWasmAssets() {
  return {
    name: 'engender:shared-wasm-assets',
    // After sveltekit(), whose config hook sets the pattern this replaces.
    config() {
      return {
        worker: {
          rolldownOptions: {
            output: {
              assetFileNames: (asset: { names?: string[]; name?: string }) => {
                const name = asset.names?.[0] ?? asset.name ?? '';
                return name.endsWith('.wasm')
                  ? '_app/immutable/assets/[name].[hash][extname]'
                  : '_app/immutable/workers/assets/[name]-[hash][extname]';
              }
            }
          }
        }
      };
    }
  };
}

/* Paraglide's per-locale build puts this guard in every message function:
   it warns when a call passes options.locale, which a one-language bundle
   cannot honour. Nothing in the app passes options.locale, so the warning
   can never fire, but its 140-character string shipped 462 times in first
   load and cost about 2.5KB gzip, most of it in the small chunks that hold
   one or two messages each, where gzip has nothing to share it with.
   Dropping the statement before minification lets the whole condition go.
   If Paraglide changes the line this stops matching and the first-load
   budget says so. */
const PARAGLIDE_OVERRIDE_WARNING =
  'if (/** @type {any} */ (globalThis).__PARAGLIDE_STATIC_LOCALE__ !== undefined && options.locale !== undefined && options.locale !== /** @type {any} */ (globalThis).__PARAGLIDE_STATIC_LOCALE__) console.warn("Paraglide: options.locale cannot override a locale-specialized client bundle; use a full document navigation to switch locales.")';

function dropParaglideOverrideWarning(): Plugin {
  return {
    name: 'engender:drop-paraglide-override-warning',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/src/lib/paraglide/messages/') || !code.includes(PARAGLIDE_OVERRIDE_WARNING)) return;
      return { code: code.replaceAll(PARAGLIDE_OVERRIDE_WARNING, ''), map: null };
    }
  };
}

/* The licence notices screen's data,
   generated from what this build actually bundled.

   /settings/licences imports `virtual:licence-notices`. Which packages
   ship is only known once every module is in, and a module's own code
   cannot wait for that, so the module is a placeholder string while the
   graph builds, and the notices replace it as its chunk is rendered - by
   which point the client graph is complete and every worker bundle, built
   during the client's transform phase, has reported its modules through
   the worker half of this plugin. Rendering happens before hashing, so the
   chunk's name still follows its content.

   A bundled package that cannot be given a complete notice fails the
   client build: that is the check that every shipped package appears in
   the notices. Under `vite dev` there is no bundle to read, so the screen
   shows the lockfile's runtime dependencies instead. */
const NOTICES_ID = 'virtual:licence-notices';
const NOTICES_PLACEHOLDER = '__ENGENDER_LICENCE_NOTICES__';

function licenceNotices() {
  const workerModules = new Set<string>();
  let serving = false;
  let client = false;
  let server = false;
  let rendered: string | undefined;

  const worker: Plugin = {
    name: 'engender:licence-notices-worker',
    generateBundle() {
      for (const id of this.getModuleIds()) workerModules.add(id);
    }
  };

  const main: Plugin = {
    name: 'engender:licence-notices',
    configResolved(config) {
      serving = config.command === 'serve';
    },
    buildStart() {
      client = this.environment.name === 'client';
      server = this.environment.name === 'ssr';
      rendered = undefined;
      // The ssr environment builds the same workers first; only the client's count.
      if (client) workerModules.clear();
    },
    resolveId(id) {
      return id === NOTICES_ID ? `\0${NOTICES_ID}` : undefined;
    },
    load(id) {
      if (id !== `\0${NOTICES_ID}`) return;
      if (serving) {
        const runtime = lockfilePackages('.').filter((entry) => !entry.dev);
        const { notices } = noticesFromDisk('.', runtime.map((entry) => entry.path));
        return `export default ${JSON.stringify(notices)};`;
      }
      return `export default JSON.parse(${JSON.stringify(NOTICES_PLACEHOLDER)});`;
    },
    renderChunk(code) {
      if (!code.includes(NOTICES_PLACEHOLDER)) return;
      if (rendered === undefined) {
        if (client) {
          const shipped = [...this.getModuleIds(), ...workerModules].map(packagePathOf).filter((path) => path !== null);
          const { notices, problems } = noticesFromDisk('.', shipped);
          if (problems.length) this.error(`Licence notices are incomplete:\n${problems.join('\n')}`);
          rendered = JSON.stringify(notices);
        } else if (server) {
          // The prerender's copy, which no browser ever loads.
          rendered = JSON.stringify({ texts: [], sections: [] });
        } else {
          // A third kind of build would ship empty notices without a word.
          this.error('Licence notices: a build that is neither the client nor the server renders them');
        }
      }
      // Whatever quotes the minifier chose, the placeholder is one string
      // literal. A function, so a `$&` inside a licence text stays literal.
      const literal = new RegExp(`(["'\`])${NOTICES_PLACEHOLDER}\\1`, 'g');
      const out = code.replace(literal, () => JSON.stringify(rendered));
      if (out.includes(NOTICES_PLACEHOLDER)) this.error('Licence notices: the placeholder survived rendering');
      return out;
    }
  };

  return { main, worker };
}

/* One pair for the whole build. SvelteKit builds its environments from this one config, so
   the main half clears the worker set when the client environment starts. */
const notices = licenceNotices();

/* The syntax floor, taken from the number the Android shell refuses to run
   below rather than written down twice.

   87 was Vite's own default module target,
   inherited rather than chosen, so a Vite upgrade that moved it would have
   moved what the app runs on with nobody deciding to - and the number in
   capacitor.config.ts would have gone on claiming the old one. Deriving it
   from that number is what keeps the two from drifting apart at all.

   The other four are Vite's default list unchanged. This app ships to a
   browser as well as into a WebView, and dropping them would let esbuild
   emit something Safari 14 cannot read the moment Chrome is the only name
   here. */
const { minWebViewVersion } = capacitorConfig.android ?? {};
if (!minWebViewVersion) throw new Error('capacitor.config.ts names no minWebViewVersion to compile the bundle to');
const BUILD_TARGET = ['es2020', 'edge88', `chrome${minWebViewVersion}`, 'firefox78', 'safari14'];

function isolateServer(server: ViteDevServer | PreviewServer): void {
  server.middlewares.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    next();
  });
}

/* `npm run build` joins an English and a Polish build into build/ and gives
   build/index.html the selector that picks one (scripts/build-locales.mjs). SvelteKit's preview renders its own document
   from .svelte-kit/output, which holds only the last of the two builds, so
   every page it served was Polish whatever the saved language. When build/
   holds the joined shell, preview serves build/ itself, as serve-build.mjs
   and nginx do. A plain `vite build` leaves an ordinary shell and keeps
   SvelteKit's preview. */
function serveJoinedLocaleBuild(server: PreviewServer): void {
  const shell = resolve(server.config.root, 'build/index.html');
  const handle = buildRequestHandler(server.config.root);
  server.middlewares.use((req, res, next) => {
    if (existsSync(shell) && readFileSync(shell, 'utf8').includes('const engenderLocaleGraphs = ')) handle(req, res);
    else next();
  });
}

export default defineConfig(({ command }) => ({
  /* Maps for the release, never for the page: `hidden` leaves the sourceMappingURL comment
     out, and build-locales.mjs moves the files out of build/ (scripts/source-maps.mjs). */
  build: { target: BUILD_TARGET, sourcemap: 'hidden' },
  worker: { format: 'es', plugins: () => [notices.worker] },
  // A literal, not an exported const, so Rollup can fold `if (__DEMO__)`
  // and drop the Nina persona and the demo bar from a production bundle
  // rather than shipping them behind a runtime flag. True while developing,
  // and in a build only when VITE_DEMO=1 asks for it - which is what
  // `npm run test:walkthrough` does, since the walkthrough drives the
  // persona and the demo bar's jump control.
  //
  // __APP_VERSION__ is the same literal treatment, for the reason the release
  // contract needs rather than the one Rollup needs: the version
  // the build was given has to be inside the bundle it built, so the About
  // screen can only ever show what was actually shipped. Read once here, from
  // the signed tag or from ENGENDER_VERSION, and nowhere else.
  define: {
    ...(locale ? {
      'globalThis.__PARAGLIDE_STATIC_LOCALE__': JSON.stringify(locale),
      // Vite 6's fast filter must see the marker in the parenthesized compiler expression.
      __PARAGLIDE_STATIC_LOCALE__: 'undefined'
    } : {}),
    __DEMO__: JSON.stringify(command === 'serve' || process.env.VITE_DEMO === '1'),
    // The demo a stranger is sent to (`npm run build:demo-hosting`): the
    // public bar in place of the development one, its own database name, no
    // install offer and a no-index shell. Never true under `vite dev`, which
    // keeps every development control.
    __PUBLIC_DEMO__: JSON.stringify(
      command === 'build' && process.env.VITE_DEMO === '1' && process.env.ENGENDER_PUBLIC_DEMO === '1'
    ),
    __APP_VERSION__: JSON.stringify(appVersion()),
    // The languages, their own manifests and the disguised tab's name in each, for
    // app.html's pre-paint script (hooks.server.ts) and the layout's manifest link.
    __BOOT_LANGUAGES__: JSON.stringify(bootLanguages())
  },
  // Pre-bundling would inline the sqlite3mc wasm module in a way that
  // breaks its URL-relative sqlite3.wasm loading inside mc-worker.ts.
  // Build output is unaffected; this is dev-server only.
  optimizeDeps: {
    exclude: ['@evolu/sqlite-wasm']
  },
  plugins: [
    layoutStartupChunks(),
    paraglide({
      project: './project.inlang',
      outdir: './src/lib/paraglide',
      ...(locale ? { experimentalStaticLocale: '/** @type {any} */ (globalThis).__PARAGLIDE_STATIC_LOCALE__' } : {}),
      strategy: ['localStorage', 'preferredLanguage', 'baseLocale'],
    }),
    dropParaglideOverrideWarning(),
    // Before sveltekit(), so its document handler runs first. Returning the
    // hook makes it run after Vite's own host check, not before it.
    {
      name: 'engender:joined-locale-preview',
      configurePreviewServer: (server) => () => serveJoinedLocaleBuild(server)
    },
    sveltekit(kitConfig),
    sharedWasmAssets(),
    // /dev/kit/: the browser tier's gallery pages, dev server only.
    devKit(),
    notices.main,
    writeEmittedClientAssets(),
    // SQLite needs isolation in both Vite servers. Production hosting
    // supplies these headers in its own server configuration.
    {
      name: 'engender:cross-origin-isolate',
      configureServer: isolateServer,
      configurePreviewServer: isolateServer
    },
  ],
}));
