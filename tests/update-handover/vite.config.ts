import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { listenForSkipWaiting, SKIP_WAITING } from '../../src/lib/pwa/sw-messages';

let generation = 1;
let recoveryGeneration = 1;
let installationReleased = true;
let releaseInstallation: (() => void) | undefined;

export default defineConfig({
  root: import.meta.dirname,
  publicDir: resolve(import.meta.dirname, '../../static'),
  server: {
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    fs: { strict: false }
  },
  resolve: { alias: {
    $lib: resolve(import.meta.dirname, '../../src/lib'),
    /* overlayLock.ts asks $app/state whether the router is moving; there is no router here. */
    '$app/state': resolve(import.meta.dirname, '../browser-tier/app-state-stub.ts'),
    '$app/environment': resolve(import.meta.dirname, 'environment.ts'),
    '$app/paths': resolve(import.meta.dirname, 'paths.ts')
  } },
  worker: { format: 'es' },
  define: { __DEMO__: 'false', __PUBLIC_DEMO__: 'false', __APP_VERSION__: JSON.stringify('0.0.0-update-handover') },
  optimizeDeps: { exclude: ['@evolu/sqlite-wasm'] },
  plugins: [svelte(), {
    name: 'held-update-worker',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/recovery-bump' || req.url === '/recovery-bump-held') {
          recoveryGeneration++;
          installationReleased = req.url === '/recovery-bump';
          res.end('ok');
        } else if (req.url === '/recovery-install-wait') {
          if (installationReleased) res.end('ok');
          else releaseInstallation = () => res.end('ok');
        } else if (req.url === '/recovery-install-release') {
          installationReleased = true;
          releaseInstallation?.();
          releaseInstallation = undefined;
          res.end('ok');
        } else if (req.url === '/service-worker.js') {
          res.setHeader('Content-Type', 'text/javascript');
          res.setHeader('Cache-Control', 'no-store');
          res.end([
            `const GENERATION = ${recoveryGeneration};`,
            `const SKIP_WAITING = ${JSON.stringify(SKIP_WAITING)};`,
            `(${listenForSkipWaiting.toString()})(self);`,
            "self.addEventListener('install', event => event.waitUntil(fetch('/recovery-install-wait')));",
            "self.addEventListener('fetch', event => event.respondWith(fetch(event.request)));",
            "self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));"
          ].join('\n'));
        } else if (req.url === '/bump') {
          generation++;
          res.end('ok');
        } else if (req.url === '/handover-sw.js') {
          res.setHeader('Content-Type', 'text/javascript');
          res.setHeader('Cache-Control', 'no-store');
          res.end([
            `const SKIP_WAITING = ${JSON.stringify(SKIP_WAITING)};`,
            `const listenForSkipWaiting = ${listenForSkipWaiting.toString()};`,
            `const GENERATION = ${generation};`,
            `let releaseActivation;
            const activationReady = new Promise(resolve => { releaseActivation = resolve; });`,
            `listenForSkipWaiting({
              addEventListener(type, listener) {
                self.addEventListener(type, event => {
                  if (event.data === 'fixture:release-activation') { releaseActivation(); return; }
                  if (event.data !== SKIP_WAITING) { listener(event); return; }
                  event.waitUntil(activationReady.then(() => listener(event)));
                });
              },
              skipWaiting: () => self.skipWaiting()
            });`,
            "self.addEventListener('fetch', event => event.respondWith(fetch(event.request)));"
          ].join('\n'));
        } else next();
      });
    }
  }]
});
