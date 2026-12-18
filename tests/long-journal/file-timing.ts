import type { PhotoFileStore } from '../../src/lib/data/photos/photo-file-store.ts';

/** Wraps a file store so each method's total time and call count are kept,
    which is how a slow phase of a restore gets pinned on the disk or not. */
export function timedFileStore(inner: PhotoFileStore) {
  const totals = new Map<string, { ms: number; calls: number }>();
  const store = new Proxy(inner, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== 'function' || typeof key !== 'string') return value;
      return async (...args: unknown[]) => {
        const startedAt = performance.now();
        try {
          return await value.apply(target, args);
        } finally {
          const entry = totals.get(key) ?? { ms: 0, calls: 0 };
          entry.ms += performance.now() - startedAt;
          entry.calls++;
          totals.set(key, entry);
        }
      };
    }
  });
  return {
    store,
    /** Clears the totals, so a measurement reads only its own window. */
    reset: () => totals.clear(),
    describe: () =>
      [...totals]
        .sort((a, b) => b[1].ms - a[1].ms)
        .map(([name, { ms, calls }]) => `${name} ${Math.round(ms)}ms over ${calls} calls`)
        .join(', ')
  };
}
