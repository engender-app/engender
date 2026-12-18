/* Empty Trash, Reset appearance and Check for updates, on the real Trash and Settings screens
   over an encrypted journal. settings-actions.mjs drives it. `?native=android` stands the
   installed app's shell up before anything mounts, which is what platform() reads. */
import { flushSync } from 'svelte';
import { fixture, today } from './screen-contracts/fixture';
import { mountScreen } from './mount-screen';
import { mountInto } from './mount';
import Trash from '../../src/routes/settings/trash/+page.svelte';
import { bootState } from '#lib/stores/boot.svelte.ts';
import { clearToasts, toasts } from '#lib/stores/toasts.svelte.ts';
import { prefs } from '#lib/data/prefs/store.svelte.ts';
import { PREFERENCE_DEFAULTS } from '#lib/data/prefs/catalogue.ts';
import { stillArriving } from '#lib/motion/screenArrival.ts';

if (new URLSearchParams(location.search).get('native') === 'android') {
  (window as unknown as { Capacitor: unknown }).Capacitor = { getPlatform: () => 'android' };
}

const f = await fixture('settings-actions', 1);
let mounted: { remove: () => Promise<void> } | undefined;
let writes: string[] = [];
const purgeEntries = f.journal.entries.purgeEntries.bind(f.journal.entries);
f.journal.entries.purgeEntries = async (ids: number[]) => {
  writes.push(`purgeEntries:${ids.length}`);
  return await purgeEntries(ids);
};

async function showTrash(count: number, motion: 'reduce' | 'full' = 'reduce') {
  await mounted?.remove();
  clearToasts();
  writes = [];
  for (const entry of await f.journal.entries.trashedEntries()) await f.journal.entries.restoreEntry(entry.id);
  const trashed: number[] = [];
  for (let i = 0; i < count; i++) {
    const id = await f.journal.entries.upsertEntry({ epochDay: today - 10 - i, mood: 3, note: `Trashed ${i + 1}` });
    await f.journal.entries.deleteEntry(id);
    trashed.push(id);
  }
  f.preferences!.a11yMotionReduce = motion === 'reduce';
  mounted = await mountScreen('/', f);
  await mounted.remove();
  bootState.accessMode = 'passphrase';
  mounted = mountInto(Trash, {}, document.querySelector('.app-main') as HTMLElement);
  flushSync();
  return trashed;
}

async function showSettings(overrides: Record<string, unknown> = {}) {
  await mounted?.remove();
  clearToasts();
  Object.assign(f.preferences!, { ...PREFERENCE_DEFAULTS, language: 'en', name: 'Reader', ...overrides });
  mounted = await mountScreen('/settings', f);
}

/* Every animation frame until stop(): the box, opacity and clip of each element the selectors
   name, by selector, so a frame in which something is in neither place or painted whole shows
   up as a number. */
let frames: unknown[] = [];
let sampling = false;
function sample(selectors: string[]) {
  frames = [];
  sampling = true;
  const start = performance.now();
  const read = () => {
    if (!sampling) return;
    const frame: Record<string, unknown> = { t: Math.round(performance.now() - start) };
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (!node) { frame[selector] = null; continue; }
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      frame[selector] = { top: rect.top, height: rect.height, opacity: Number(style.opacity), clip: style.clipPath, text: (node.textContent ?? '').trim().slice(0, 40), all: [...document.querySelectorAll(selector)].map((n) => ({ o: Number(getComputedStyle(n).opacity), t: (n.textContent ?? '').trim().slice(0, 30) })) };
    }
    frames.push(frame);
    requestAnimationFrame(read);
  };
  requestAnimationFrame(read);
}
function stop() {
  sampling = false;
  return frames;
}

Object.assign(window, {
  settingsActions: {
    showTrash,
    sample,
    stop,
    showSettings,
    /* Past the screen's arrival window. Settings runs a looping sun, so unlike Trash it never has
       nothing animating. */
    arrived: () => !stillArriving(),
    settled: () => !stillArriving() && document.getAnimations().length === 0,
    writes: () => writes,
    toasts: () => toasts.map((item) => ({ message: item.message, kind: item.kind, action: item.actionLabel })),
    pressToastAction: () => toasts.find((item) => item.actionLabel)?.onAction?.(),
    prefs: () => ({ palette: prefs.palette, theme: prefs.theme, moodPreset: prefs.moodPreset, a11yTextSizeBoost: prefs.a11yTextSizeBoost, a11yLegibilityBoost: prefs.a11yLegibilityBoost, a11yMotionReduce: prefs.a11yMotionReduce, language: prefs.language, name: prefs.name }),
    ids: async () => (await f.journal.entries.trashedEntries()).map((entry) => entry.id),
    liveCount: () => f.journal.entries.countAll()
  }
});
document.body.dataset.ready = 'true';
