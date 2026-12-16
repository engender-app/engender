/* The demo bar's three state jumps. Here rather than beside the journal
   because both exist only to drive a review build, and the whole demo module
   has to be droppable from a production bundle - which it can
   only be if nothing outside `__DEMO__` imports it. DemoBar.svelte is the
   only caller, and it is itself behind the same flag.

   Both jumps clear the journal and rebuild it (journal-seed.ts) rather than
   swapping an object, because the journal is SQLite now. They go through the
   same handle the screens write through, so the mirror and every open query
   are invalidated by the writes themselves - a jump does not need to tell the
   UI it happened. */

import { batchWrites, journal, onTablesWritten } from '../live/journal.svelte';
import { chooseLanguage, flushPreferences, prefs, setPreferenceDurably, type AppLanguage } from '../prefs/store.svelte';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue';
import { withHasEntries } from '../acknowledgements';
import { clearJournal, demoPhoto, seedPersonaJournal } from './journal-seed';
import { demoPreferences, type PersonaLocale } from './persona';
import { getLocale } from '#lib/paraglide/runtime.js';
import { bootState, prepareAccessModeChange } from '../../stores/boot.svelte';
import { todayEpochDay } from '../epochDay';

/* The device sweep records which demo profile it prepared. Any journal
   write outside that preparation makes the record stale. The sweep stamps
   it again only after its own seed has finished. */
onTablesWritten((tables) => {
  if (!document.querySelector('[data-app-root][data-boot="ready"]')) return;
  /* Boot auto-logs due doses after it marks the journal ready. Those
     expected rows do not turn the seeded persona into another profile. */
  if (tables.every((table) => table === 'dose')) return;
  try { localStorage.removeItem('yank-sweep-profile'); } catch {}
});

/* Restore defaults before seeding so reviewer overrides clear on reset.
   Clear any partial seed and propagate the error. An incomplete persona
   can look valid in a sweep, while an empty journal signals failure.

   `batchWrites` defers table-version bumps until the seed completes.
   Thousands of writes then trigger one round of live queries, avoiding
   repeated reads against a growing journal. */
async function reseed(seed: () => Promise<void>): Promise<void> {
  /* A new journal, not a new installation: which notes this installation has opened
     stays, so "After an update" then "Five weeks away" leaves them unread, and the new
     journal's first arrival owes both the return and the toast. */
  const whatChangedSeenVersion = prefs.whatChangedSeenVersion ?? __APP_VERSION__;
  Object.assign(prefs, PREFERENCE_DEFAULTS, demoPreferences(), { whatChangedSeenVersion });
  prefs.acknowledgements = withHasEntries(prefs.acknowledgements, true);
  await batchWrites(async () => {
    await clearJournal(journal);
    try {
      await seed();
    } catch (err) {
      await clearJournal(journal);
      throw err;
    }
  });
}

/** The journal a visitor opens on. The hosted demo fills every area, so
    someone vetting the app sees each screen in use; a development build keeps
    the persona alone, whose empty areas the walkthrough reviews. Boot seeds
    the same journal (boot.svelte.ts), in one transaction; this goes through
    the observed journal so open screens follow, and takes about three
    seconds behind the bar's busy state. */
async function seedDemoJournal(locale: PersonaLocale): Promise<void> {
  await seedPersonaJournal(journal, undefined, locale);
  if (__PUBLIC_DEMO__) {
    const { seedFullFixture } = await import('./fullFixture');
    await seedFullFixture(journal, undefined, locale);
  }
}

export async function resetDemo(): Promise<void> {
  await reseed(() => seedDemoJournal(getLocale()));
}

/** The public bar's language switch. The persona writes in the app's
    language, so the journal is rebuilt in the new one before the switch
    reloads the page. The theme a visitor picked survives it. */
export async function switchDemoLanguage(language: AppLanguage): Promise<void> {
  const theme = prefs.theme;
  await reseed(() => seedDemoJournal(language));
  prefs.theme = theme;
  // The switch reloads the page, which would drop writes still in flight.
  await flushPreferences();
  await chooseLanguage(language);
}

/** The persona plus every other More-hub area - a
    second jump rather than a change to `resetDemo` above, so "Reset demo
    state" still leaves every one of those areas in its designed empty
    state for a reviewer who wants to see that instead. */
export async function resetDemoFull(): Promise<void> {
  const { seedFullFixture } = await import('./fullFixture');
  await reseed(async () => {
    await seedPersonaJournal(journal, undefined, getLocale());
    await seedFullFixture(journal, undefined, getLocale());
  });
}

/** The persona and every area, five weeks stale - the state the return
    surface exists for. A third jump rather than
    a variant of the two above, because a journal that stops five weeks ago
    is the wrong state for reviewing anything else: every screen's "recent"
    is empty in it. returnGap.ts says what it adds and why. */
export async function resetDemoComingBack(): Promise<void> {
  const { seedReturnGap } = await import('./returnGap');
  await reseed(() => seedReturnGap(journal, undefined, getLocale()));
}

/** True first-run state, for the demo bar's "Onboarding (first run)". Only
    the preferences onboarding itself decides are reset, so a reviewer who
    picked a theme or palette keeps it across the jump. */
export async function markFirstRun(): Promise<void> {
  prefs.onboarded = PREFERENCE_DEFAULTS.onboarded;
  prefs.name = PREFERENCE_DEFAULTS.name;
  prefs.lastBackupAt = PREFERENCE_DEFAULTS.lastBackupAt;
  prefs.backupNoticeDismissedAt = PREFERENCE_DEFAULTS.backupNoticeDismissedAt;
  prefs.activeScales = [...PREFERENCE_DEFAULTS.activeScales];
  prefs.acknowledgements = withHasEntries(prefs.acknowledgements, false);
  await clearJournal(journal);
}

/* The journal-state presets of the development bar. Never reached from the hosted
   demo: DemoBar offers them only behind `!__PUBLIC_DEMO__`. */

/** The passphrase the demo build gives its journal (boot-platform.ts) and the PIN the
    walkthrough sets on it. A preset moves the journal between the two, so a locked one
    is never a dead end. */
const DEMO_PASSPHRASE = 'demo';
const DEMO_PIN = '1234';

/** Ten years, the long-journal benchmark's own fixture (tests/long-journal), ending today. */
async function seedLongJournal(): Promise<void> {
  const { generateLongJournal, TEN_YEARS_IN_DAYS } = await import('../../../../tests/long-journal/generate');
  await generateLongJournal(journal, { days: TEN_YEARS_IN_DAYS, lastEpochDay: todayEpochDay(), makePhoto: demoPhoto });
}

/** The real access-mode change, driven with the two demo secrets. */
async function moveAccessMode(target: 'pin' | 'passphrase'): Promise<void> {
  const from = bootState.accessMode;
  if (from === target) return;
  if (from !== 'pin' && from !== 'passphrase') throw new Error(`the presets cannot leave ${from} mode`);
  const prompt = { title: 'Demo', subtitle: '', cancel: 'Cancel' };
  const change = prepareAccessModeChange(target, target === 'pin' ? DEMO_PIN : DEMO_PASSPHRASE, prompt, () => {});
  await change(from === 'pin' ? DEMO_PIN : DEMO_PASSPHRASE, () => {});
}

export type DemoPresetId = 'empty' | 'persona' | 'full' | 'long' | 'locked' | 'disguised';

/** `reload` presets need a boot to show their state: the lock gate and the disguise are
    both decided before the app draws. */
/** Every preset but the locked one leaves the journal on the demo passphrase. */
const onPassphrase = (run: () => Promise<void>) => async () => { await moveAccessMode('passphrase'); await run(); };

export const DEMO_PRESETS: { id: DemoPresetId; label: string; reload: boolean; run: () => Promise<void> }[] = [
  { id: 'empty', label: 'Empty', reload: false, run: onPassphrase(() => reseed(async () => {})) },
  { id: 'persona', label: 'Persona', reload: false, run: onPassphrase(resetDemo) },
  { id: 'full', label: 'Full fixture', reload: false, run: onPassphrase(resetDemoFull) },
  { id: 'long', label: 'Long journal', reload: false, run: onPassphrase(() => reseed(seedLongJournal)) },
  { id: 'locked', label: 'Locked (PIN 1234)', reload: true, run: async () => { await resetDemo(); await moveAccessMode('pin'); } },
  { id: 'disguised', label: 'Disguised', reload: true, run: onPassphrase(async () => {
    await resetDemo();
    await setPreferenceDurably('disguise', true);
  }) }
];
