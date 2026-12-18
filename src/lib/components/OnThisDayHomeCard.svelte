<script lang="ts">
  /* Home mounts this card only when on-this-day is enabled. Show one tile
     when any eligible good-day lookback exists. The card covers all qualifying
     lookbacks for today. */
  import { m } from '#lib/paraglide/messages.js';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { liveList } from '#lib/data/live/journal.svelte.ts';
  import { tablesReadBy } from '#lib/data/live/writes.ts';
  import { onThisDayCandidates, onThisDayQualifies } from '#lib/data/on-this-day.ts';
  import { onThisDayLetters, LETTER_RETROSPECTIVE_LIMIT } from '#lib/data/letterRetrospective.ts';
  import { resurfacing } from '#lib/unprompted/resurfacing.ts';
  import Tile from './kit/Tile.svelte';
  import { joinReadGroup } from './kit/readGroup.svelte';

  /* On the Look back door the tile opens the day in place under the pair:
the door hands in `onOpen` and prevents the
     navigation, and `open` marks the tile as the disclosure's control.
     The href stays, since the route stays for the notification deep link
     and a middle-click or a reader following the link still lands there. */
  let {
    open = false,
    onOpen
  }: {
    open?: boolean;
    onOpen?: (event: MouseEvent) => void;
  } = $props();

  const today = $derived(currentDay());

  /* Invalidated on entry or tag writes (the good-day rule's own two
     dependencies), and on either half of the mute layer: eras and era mutes.

     Seeded with the good-day read's tables. It is called after the first
     await, so without the seed the first run discovered them late and the
     query started again from the top before it answered: one more round
     trip, and the last read Look back's tile group was waiting on. */
  let goodDaysQuery = liveList(async (j) => {
    // Read before the first await, so the query re-runs when the day changes.
    const asOf = today;
    const [letters, consent, bounds] = await Promise.all([
      j.letters.getLetters(LETTER_RETROSPECTIVE_LIMIT),
      resurfacing('on-this-day-home-card', j),
      j.eras.getJournalBounds()
    ]);
    const earliest = Math.min(bounds?.firstEpochDay ?? asOf, ...letters.map((letter) => letter.epochDay));
    const lookbacks = onThisDayCandidates(asOf, earliest);
    const allowed = consent.allowedDays(lookbacks);
    const goodDays = await Promise.all(allowed.map((c) => j.stats.isGoodDay(c.epochDay)));
    /* The block this card opens also shows a day that only has a letter, so
       the card must not say there is nothing to see on such a day. */
    return allowed.filter((c, i) => onThisDayQualifies(goodDays[i], onThisDayLetters(letters, c.epochDay, asOf)));
  }, tablesReadBy('stats', 'isGoodDay'));
  /* Whether there is a card is settled once this answers (ReadGroup). */
  joinReadGroup(() => !goodDaysQuery.loading);
  let qualifying = $derived(goodDaysQuery.rows);

  /* The tile's reading: how far back the furthest qualifying day is.
     `qualifying` keeps onThisDayCandidates' order, which is longest first, so
     the head of it supplies the tile distance. Written from the plural messages the rest
     of the app counts time with rather than a string of its own. */
  let distance = $derived.by(() => {
    const furthest = qualifying[0];
    if (!furthest) return undefined;
    if (furthest.years) return m.n_years({ count: furthest.years });
    if (furthest.key === 'year') return m.n_years({ count: 1 });
    return m.n_months({ count: furthest.key === 'sixMonths' ? 6 : 1 });
  });
</script>

<!-- No skeleton while the check is on its way, for the same reason
     wrapped's card has none: an offer that flickers into place is worse
     than one that arrives a moment late. -->
{#if !goodDaysQuery.loading && qualifying.length}
  <Tile
    title={m.on_this_day()}
    value={distance}
    note={m.on_this_day_home_sub()}
    href="/on-this-day"
    key="on-this-day"
    data-on-this-day-card=""
    aria-expanded={onOpen ? open : undefined}
    aria-controls={onOpen ? 'lookback-day' : undefined}
    onclick={onOpen}
  />
{/if}
