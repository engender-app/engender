<script lang="ts">
  /* The common stretches in one tap, for a rail that is coarse at year scale and a reading
     that has no rail. Choosing one hands its span to the same handler a drag, a band or a
     list row uses, so the rail's ends and every figure travel the way they do for those.
     A stretch that is none of the four (two ends dragged to their own days) leaves nothing
     chosen rather than naming the nearest. */
  import { m } from '#lib/paraglide/messages.js';
  import { stretchPresets, type Span, type StretchPresetKey } from '#lib/data/lookBackSpan.ts';
  import Segmented from './Segmented.svelte';

  let {
    railStart,
    today,
    span,
    onPick
  }: {
    railStart: number;
    today: number;
    /** The span as the screen has it. */
    span: Span;
    onPick: (span: Span) => void;
  } = $props();

  const LABEL: Record<StretchPresetKey, () => { label: string; aria?: string }> = {
    d30: () => ({ label: m.lookback_preset_d30(), aria: m.lookback_preset_d30_aria() }),
    d90: () => ({ label: m.lookback_preset_d90(), aria: m.lookback_preset_d90_aria() }),
    year: () => ({ label: m.lookback_preset_year() }),
    all: () => ({ label: m.lookback_preset_all() })
  };

  let presets = $derived(stretchPresets(railStart, today));
  let chosen = $derived(presets.find((p) => p.span.start === span.start && p.span.end === span.end)?.key ?? '');
</script>

{#if presets.length}
  <div class="span-presets" data-span-presets>
    <Segmented
      compact
      key="span-presets"
      name={m.lookback_presets_name()}
      options={presets.map((p) => ({ value: p.key, ...LABEL[p.key]() }))}
      value={chosen}
      onChange={(key) => {
        const next = presets.find((p) => p.key === key);
        if (next) onPick(next.span);
      }}
    />
  </div>
{/if}
