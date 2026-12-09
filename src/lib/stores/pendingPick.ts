/* A photo or file that came back from the system while the app was locked
   (Android, Lock immediately, a handler that is not a system component).

   A lock unmounts the screen that asked, so nothing is left to receive the
   result, and the lock also forbids keeping journal content in the page. The
   native side holds the picked file behind a token (PickedFiles.java), so only
   that token is kept here: no bytes, no name, nothing readable. After the
   person unlocks, the screen that asked mounts again at the same address and
   claims it by kind and place. A result nobody claims within ten minutes, or
   at another address, is forgotten, and the native side drops the file when the
   next pick replaces it or the device is reset.

   A video note from the system camera waits here the same way, for the
   entry editor that asked ('entry-video', stores/videoRecording.ts).

   Photos shared from another app wait here the same way, held for Photos by
   platform-sync.ts once the journal is open, and marked as shared so Photos
   does not tell the person a lock was involved. */

export type ClaimBy = 'entry' | 'entry-video' | 'document' | 'photos';

const HOLD_MS = 10 * 60_000;

let held: { claimBy: ClaimBy; path: string; tokens: string[]; at: number; shared: boolean } | null = null;
const listeners = new Set<() => void>();

export function holdPending(claimBy: ClaimBy, path: string, tokens: string[], now = Date.now(), shared = false): void {
  held = { claimBy, path, tokens, at: now, shared };
  // Nobody claimed it: forget the token (the native side drops the file at the next pick or a reset).
  const mine = held;
  setTimeout(() => {
    if (held === mine) held = null;
  }, HOLD_MS + 1000);
  for (const listener of listeners) listener();
}

/** Calls `listener` whenever something is held, for a screen that is already
    open where the held result belongs: no navigation remounts it. */
export function whenHeld(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The tokens for this kind of screen at this address, once; null otherwise. */
export function claimPending(claimBy: ClaimBy, path: string, now = Date.now()): { tokens: string[]; shared: boolean } | null {
  const current = held;
  if (!current) return null;
  if (now - current.at > HOLD_MS) {
    held = null;
    return null;
  }
  if (current.claimBy !== claimBy || current.path !== path) return null;
  held = null;
  return { tokens: current.tokens, shared: current.shared };
}

export function dropPending(): void {
  held = null;
}
