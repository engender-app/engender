import { arriveWithoutJournalText } from '#lib/navigation/journalTextParams.ts';
import { hashRowId } from '#lib/navigation/scroll-region.ts';
import { beginStart } from '#lib/support/lastCrash.svelte.ts';
import { installDevClock } from '#lib/data/demo/devClock.ts';

/* Runs once, before the router reads the address: an old link or bookmark naming a
   medication or a search (journalTextParams.ts) is rewritten in place, so the first history
   entry the app owns never holds it and the lock screen that follows a cold start shows a
   clean address. A fragment that is not a valid escape (`#%`) names no row and goes too,
   since the router's own scroll to it throws on the same decode. Plain history.replaceState
   rather than replaceRoute: the router has not started yet, so there is no navigation to go
   through. */
export const init = () => {
  /* First, so an error anywhere after this is recorded (support/lastCrash.svelte.ts). */
  beginStart(window, localStorage, __APP_VERSION__);
  /* The development bar's day offset, before anything reads the date. Folded away in a release
     and in the hosted demo, which takes the module with it. */
  if (__DEMO__ && !__PUBLIC_DEMO__) installDevClock();
  const url = arriveWithoutJournalText(new URL(location.href), { cold: true }) ?? new URL(location.href);
  const malformedHash = url.hash.length > 1 && hashRowId(url.hash) === null;
  if (malformedHash) url.hash = '';
  if (url.href !== location.href) history.replaceState(history.state, '', url.href);
};
