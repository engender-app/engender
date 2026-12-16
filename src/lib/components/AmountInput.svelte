<script lang="ts">
  /* A decimal amount the person types, bound as number | null.

     Not a number input: that decides from the device language which
     decimal mark it accepts, so "1,5" on an English phone with the app in
     Polish reads as 15 (and a Polish phone refuses "1.5"). This one takes
     both marks. Blank is null; text that is not one plain number inside the
     safe range is NaN, so the editors' existing Number.isFinite checks
     refuse it. The text is kept as typed while the value is the field's own;
     it is only rewritten when the bound value changes from outside. */
  import { fmtAmountText } from '#lib/data/dates.ts';
  import { parseDecimal } from '#lib/data/numbers.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import type { HTMLInputAttributes } from 'svelte/elements';

  type Props = { value: number | null } & Omit<HTMLInputAttributes, 'value' | 'type'>;
  let { value = $bindable(null), ...rest }: Props = $props();

  const read = (text: string): number | null => (text.trim() === '' ? null : parseDecimal(text));
  const same = (a: number | null, b: number | null) => Object.is(a, b);

  let text = $state(value === null || Number.isNaN(value) ? '' : fmtAmountText(value));
  $effect(() => {
    const outside = value;
    if (!same(read(text), outside)) text = outside === null || Number.isNaN(outside) ? '' : fmtAmountText(outside);
  });
</script>

<input
  {...rest}
  type="text"
  inputmode="decimal"
  autocomplete={journalTextAutocomplete()}
  value={text}
  oninput={(event) => {
    text = event.currentTarget.value;
    value = read(text);
  }}
/>
