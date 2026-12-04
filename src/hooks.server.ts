import type { Handle } from '@sveltejs/kit';
import { holdModulePreloads } from '$lib/document/holdModulePreloads';
import { publicDemoShell } from '$lib/document/publicDemoShell';

/* Runs at build time only: this is a static SPA with no server, and the
   document SvelteKit writes as the fallback page passes through here once.
   The one thing it does is hold the module hints until the first frame has
   painted (holdModulePreloads says why); app.html's pre-paint script
   releases them. The hosted demo's document is also kept out of search
   results and out of install offers (publicDemoShell). */
export const handle: Handle = ({ event, resolve }) =>
  resolve(event, {
    transformPageChunk: ({ html }) => {
      const held = holdModulePreloads(html);
      return __PUBLIC_DEMO__ ? publicDemoShell(held) : held;
    }
  });
