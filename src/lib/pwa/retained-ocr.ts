import { OCR_ROOT, SHELL_CACHE_PREFIX } from './shell-assets';

/** A URL inside one OCR generation folder, the only OCR an old shell keeps. */
function inGeneration(path: string, base: string): boolean {
  return path.startsWith(base + OCR_ROOT) && /^[a-f0-9]{64}\//.test(path.slice((base + OCR_ROOT).length));
}

/** Keep OCR bytes after a shell has no retained documents. Live shells
    remain intact. */
export async function retainPreviousOcr(cacheStore: CacheStorage, current: string, base: string, keepShells: ReadonlySet<string> = new Set()): Promise<void> {
  const names = await cacheStore.keys();
  const currentCache = names.includes(current) ? await cacheStore.open(current) : undefined;
  for (const name of names) {
    if (!name.startsWith(SHELL_CACHE_PREFIX) || name === current || keepShells.has(name)) continue;
    const cache = await cacheStore.open(name);
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (inGeneration(path, base)) {
        // Identical generation URLs already in the current shell need no second copy.
        if (await currentCache?.match(request)) await cache.delete(request);
        continue;
      }
      await cache.delete(request);
    }
    if (!(await cache.keys()).length) await cacheStore.delete(name);
  }
}

/** Read a retained generation by its exact URL, never by a model filename. */
export async function retainedOcr(cacheStore: CacheStorage, current: string, request: Request, base: string): Promise<Response | undefined> {
  const path = new URL(request.url).pathname;
  if (!inGeneration(path, base)) return;
  for (const name of await cacheStore.keys()) {
    if (!name.startsWith(SHELL_CACHE_PREFIX) || name === current) continue;
    const response = await (await cacheStore.open(name)).match(request);
    if (response) return response;
  }
}
