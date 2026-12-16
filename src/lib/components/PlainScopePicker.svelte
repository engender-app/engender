<script lang="ts">
  /* The choice a plain export offers before it writes: all of it, as it always was, or a range
     of days and some of the journal book's own record types. The book's pickers are inline
     on its screen, so this reuses what they are made of (the date fields, the switch rows,
     the part list and its names, the default parts) and not their markup. The caller owns
     the values; this draws them and says what the file will hold.

     A Care screen saves one area and nothing else, so it passes `only`: the part list goes,
     the switch says "Only some dates", and the sentence counts that one area, with or
     without the range. */
  import { m } from '#lib/paraglide/messages.js';
  import { fmtDay, intlLocale } from '#lib/data/dates.ts';
  import { dayRangeEndMin, dayRangeStartMax, dateInputValueFromEpochDay } from '#lib/data/epochDay.ts';
  import { JOURNAL_BOOK_INCLUSION_KEYS } from '#lib/data/journal/journalBook.ts';
  import { journalBookPartName } from '#lib/data/vocabulary/journalBookLabels.ts';
  import type { BookArea, PlainArea } from '#lib/data/archive/plain.ts';
  import { crossfade, discloseOrFade, resize } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, isReducedMotion } from '#lib/motion/tokens.ts';
  import type { TransitionConfig } from 'svelte/transition';
  import DatePicker from './DatePicker.svelte';
  import Field from './kit/Field.svelte';
  import ListCard from './kit/ListCard.svelte';
  import ListRow from './kit/ListRow.svelte';
  import SectionHeading from './kit/SectionHeading.svelte';
  import Switch from './Switch.svelte';

  let {
    on = $bindable(false),
    start = $bindable(''),
    end = $bindable(''),
    areas = $bindable({}),
    available,
    today,
    counts,
    range,
    format,
    only
  }: {
    on?: boolean;
    start?: string;
    end?: string;
    areas?: Partial<Record<BookArea, boolean>>;
    /** The areas this file format can carry. */
    available: readonly PlainArea[];
    /** Epoch day, the latest a range may end. */
    today: number;
    /** What the chosen slice holds, or null while that is still being read. */
    counts: Record<PlainArea, number> | null;
    /** The chosen range, or null while either end is missing or they run backwards. */
    range: { start: number; end: number } | null;
    format: 'csv' | 'json';
    /** The one area a Care screen saves. Absent, the journal book's parts are listed. */
    only?: PlainArea;
  } = $props();

  /* The sentence swap is the app's crossfade; under reduced motion that helper cuts, and a
     sentence replaced in one frame is a yank, so it keeps a fade of its own length. */
  function sentence(node: Element, params?: unknown, options?: { direction?: 'in' | 'out' | 'both' }): TransitionConfig {
    const config = crossfade(node, params, options) as TransitionConfig;
    return isReducedMotion() ? { ...config, duration: crossfadeDuration() } : config;
  }

  const keys = $derived(only ? [] : JOURNAL_BOOK_INCLUSION_KEYS.filter((k): k is BookArea => (available as readonly string[]).includes(k)));
  const chosen = $derived<PlainArea[]>(only ? [only] : keys.filter((k) => areas[k]));

  const dayLong = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });
  const AMOUNT: Record<PlainArea, (n: number) => string> = {
    entries: (count) => m.n_entries({ count }),
    milestones: (count) => m.imp_log_n_milestones({ count }),
    sideEffects: (count) => m.plain_scope_n_changes({ count }),
    doses: (count) => m.n_doses({ count }),
    labs: (count) => m.results_count({ count })
  };
  const toggleLabel = $derived(only ? m.care_csv_range_toggle() : m.plain_scope_toggle());
  const NOTHING_YET: Partial<Record<PlainArea, () => string>> = {
    doses: m.care_csv_nothing_doses,
    labs: m.care_csv_nothing_labs
  };

  /* What the file will hold, said before it is written. Areas with nothing in the range are
     left out of the sentence rather than counted as zero; none at all says so instead. */
  const summary = $derived.by(() => {
    if (!on && only) {
      if (counts === null) return '';
      return counts[only] === 0 ? (NOTHING_YET[only]?.() ?? '') : m.care_csv_all({ what: AMOUNT[only](counts[only]) });
    }
    if (!on) return format === 'csv' ? m.plain_scope_all_csv() : m.plain_scope_all_json();
    if (range === null) return m.range_required();
    if (chosen.length === 0) return m.plain_scope_no_area();
    if (counts === null) return '';
    const parts = chosen.filter((k) => counts[k] > 0).map((k) => AMOUNT[k](counts[k]));
    if (parts.length === 0) return m.plain_scope_empty();
    const what = new Intl.ListFormat(intlLocale(), { style: 'long', type: 'conjunction' }).format(parts);
    const line = m.plain_scope_writes({ what, range: m.journal_book_range({ from: dayLong(range.start), to: dayLong(range.end) }) });
    return format === 'json' ? `${line} ${m.plain_scope_settings_out()}` : line;
  });
</script>

<div class="stack-3" data-plain-scope>
  <ListCard role="chrome">
    <ListRow static key="plain-scope" title={toggleLabel}>
      {#snippet trailing()}
        <Switch checked={on} label={toggleLabel} onChange={(v) => (on = v)} />
      {/snippet}
    </ListRow>
  </ListCard>

  {#if on}
    <div class="stack-3" transition:discloseOrFade>
      <div class="plain-endpoints">
        <Field label={m.start_date_label()} id="plain-scope-start">
          {#snippet children(id)}
            <DatePicker max={dayRangeStartMax(end) ?? dateInputValueFromEpochDay(today)} bind:value={start} {id} />
          {/snippet}
        </Field>
        <Field label={m.end_date_label()} id="plain-scope-end">
          {#snippet children(id)}
            <DatePicker min={dayRangeEndMin(start)} max={dateInputValueFromEpochDay(today)} bind:value={end} {id} />
          {/snippet}
        </Field>
      </div>
      {#if !only}
        <SectionHeading text={m.journal_book_include_title()} />
        <ListCard role="chrome">
          {#each keys as key (key)}
            <ListRow static {key} data-plain-area={key} title={journalBookPartName(key)}>
              {#snippet trailing()}
                <Switch checked={!!areas[key]} label={journalBookPartName(key)} onChange={(v) => (areas = { ...areas, [key]: v })} />
              {/snippet}
            </ListRow>
          {/each}
        </ListCard>
      {/if}
    </div>
  {/if}

  <!-- A sentence replaces another by crossfade, and one arriving after the count is read
       fades in rather than appearing: |global because the key block, not the if, is what
       comes and goes. -->
  <div use:resize role="status" class="plain-summary">
    {#key summary}
      {#if summary}
        <p class="small" data-plain-summary in:sentence|global out:sentence|global>{summary}</p>
      {/if}
    {/key}
  </div>
</div>

<style>
  .plain-summary {
    position: relative;
  }

  .plain-endpoints {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    gap: var(--space-3);
  }
</style>
