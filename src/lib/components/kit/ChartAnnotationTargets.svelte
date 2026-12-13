<script lang="ts">
  /* Makes a chart's marks things to choose. One button stands over each mark
     the annotation layer draws, so a finger, a click and Tab all reach it,
     and choosing one opens a small card at the mark: what it is, the day it
     began or happened, what the record itself says and, where the screen
     knows one, a link to the record behind it. Enter, Space or a tap opens
     it, Escape, another tap or leaving the chart puts it away.

     Only a chart that is handed a way to link opts in (AreaChart's
     `annotationHref`). A chart without one keeps the hover label and stays
     out of the tab order, which is right where a mark has nothing to open.

     The buttons are transparent and carry the whole name as their own label,
     so the list beside the chart and these say the same thing. */
  import type { TransitionConfig } from 'svelte/transition';
  import { m } from '$lib/paraglide/messages';
  import { MARK_HEIGHT, MIN_MARK_GAP, type ChartAnnotation, type PlacedAnnotations } from '$lib/charts/annotations';
  import { EASE_OUT, NIL_OPACITY, crossfadeDuration, isReducedMotion, motionDuration } from '$lib/motion/tokens';
  import { annotationCard, annotationCardName } from './chartAnnotation';

  let {
    placed,
    height,
    pad,
    plotWidth,
    href,
    active = $bindable(null)
  }: {
    /** The same layout the annotation layer draws. */
    placed: PlacedAnnotations;
    /** The plot's height inside its padding. */
    height: number;
    pad: number;
    plotWidth: number;
    /** Where a mark's record lives, or null where it has no page of its own. */
    href: (annotation: ChartAnnotation) => string | null;
    /** The mark in hand, chosen or focused or under a mouse, for the layer
        that draws it to light. */
    active?: string | null;
  } = $props();

  /** The widest a button gets and the least it may be, in pixels. Two marks
      closer than this share the room between them rather than overlap. */
  const WIDE = 24;
  const NARROW = 12;
  /** Tall enough to hit with a thumb, where the drawn mark is a fifth of the plot. */
  const TALL = 32;
  const GAP = 6;
  /** Half the card's widest, to keep it inside the plot as the hover label is. */
  const CARD_HALF = 84;

  interface Target {
    key: string;
    x: number;
    edge: boolean;
    annotations: ChartAnnotation[];
  }

  /* Starts that fall on one spot (a dose change on a single day) share a button, the way
     the layer gathers marks that close; the card then names both. */
  let edges = $derived.by(() => {
    const out: Target[] = [];
    const all = placed.bands.flatMap((band) => band.edges).sort((a, b) => a.x - b.x);
    for (const edge of all) {
      const last = out[out.length - 1];
      if (last && edge.x - last.x < MIN_MARK_GAP) last.annotations.push(edge.annotation);
      else out.push({ key: edge.annotation.id, x: edge.x, edge: true, annotations: [edge.annotation] });
    }
    return out;
  });
  let targets = $derived<Target[]>([
    ...edges,
    ...placed.marks.map((mark) => ({ key: mark.key, x: mark.x, edge: false, annotations: mark.annotations }))
  ]);

  /* Where each button stands. Each register has its own neighbours: an edge
     hangs from the top and a mark rises from the baseline, so one of each can
     share a column. Sorted by position for the tab order, which then runs
     across the chart the way it reads. */
  let laid = $derived.by(() => {
    const sized = new Map<string, number>();
    for (const edge of [true, false]) {
      const row = targets.filter((t) => t.edge === edge).sort((a, b) => a.x - b.x);
      row.forEach((t, i) => {
        const near = Math.min(i > 0 ? t.x - row[i - 1].x : WIDE, i < row.length - 1 ? row[i + 1].x - t.x : WIDE);
        sized.set(t.key, Math.min(Math.max(near, NARROW), WIDE));
      });
    }
    const box = Math.max(height * MARK_HEIGHT, TALL);
    return [...targets]
      .sort((a, b) => a.x - b.x || Number(b.edge) - Number(a.edge))
      .map((t) => {
        const width = sized.get(t.key) ?? WIDE;
        return {
          ...t,
          name: annotationCardName(t.annotations),
          left: pad + t.x - width / 2,
          width,
          top: t.edge ? pad : pad + height - box,
          box
        };
      });
  });

  let chosen = $state<string | null>(null);
  let focused = $state<string | null>(null);
  let pointed = $state<string | null>(null);
  $effect.pre(() => {
    active = chosen ?? focused ?? pointed;
  });

  /* Kept only while the mark is still on the chart: a new reading can move
     the range under an open card. */
  let open = $derived(laid.find((t) => t.key === chosen) ?? null);
  let cards = $derived(open ? open.annotations.map((a) => ({ ...annotationCard(a), href: href(a) })) : []);
  let openLeft = $derived(
    open ? Math.min(Math.max(pad + open.x, CARD_HALF), Math.max(plotWidth - CARD_HALF, CARD_HALF)) : 0
  );
  let openRegimen = $derived(m.chart_annotation_open_regimen());

  let root: HTMLElement | undefined = $state();

  function toggle(key: string) {
    chosen = chosen === key ? null : key;
  }

  function putAway(event: KeyboardEvent) {
    if (event.key !== 'Escape' || chosen === null) return;
    event.stopPropagation();
    const key = chosen;
    chosen = null;
    const button = [...(root?.querySelectorAll<HTMLElement>('[data-annotation-key]') ?? [])].find(
      (b) => b.dataset.annotationKey === key
    );
    button?.focus();
  }

  function leaving(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (next && root?.contains(next)) return;
    chosen = null;
  }

  function outside(event: PointerEvent) {
    if (chosen !== null && !root?.contains(event.target as Node)) chosen = null;
  }

  const point = (key: string) => (event: PointerEvent) => {
    if (event.pointerType === 'mouse') pointed = key;
  };
  const unpoint = () => (pointed = null);

  /* Arrives and goes by opacity, with the short rise the hover label has;
     reduced motion keeps the fade and drops the rise. Starts just above
     nothing, never at one frame of full opacity, and carries the card's own
     centring so the rise does not undo it. */
  function card(_node: Element, params: { rise: number }): TransitionConfig {
    const reduced = isReducedMotion();
    return {
      duration: reduced ? crossfadeDuration() : motionDuration('--dur-fast'),
      easing: EASE_OUT,
      css: (t) =>
        `opacity: ${NIL_OPACITY + (1 - NIL_OPACITY) * t}; transform: translate(-50%, ${reduced ? 0 : (1 - t) * params.rise}px)`
    };
  }
</script>

<svelte:window onpointerdown={outside} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="kit-annotation-targets" bind:this={root} onkeydown={putAway} onfocusout={leaving}>
  {#each laid as t (t.key)}
    <button
      type="button"
      class="kit-annotation-target"
      data-annotation-target
      data-annotation-key={t.key}
      aria-label={t.name}
      aria-expanded={chosen === t.key}
      style:left="{t.left}px"
      style:top="{t.top}px"
      style:width="{t.width}px"
      style:height="{t.box}px"
      onclick={() => toggle(t.key)}
      onfocus={() => (focused = t.key)}
      onblur={() => (focused = null)}
      onpointerenter={point(t.key)}
      onpointerleave={unpoint}
    ></button>
    {#if open && open.key === t.key}
      <div
        class="kit-area-annotation-label is-chosen"
        data-annotation-pinned
        style:left="{openLeft}px"
        style:top={t.edge ? `${pad + height * MARK_HEIGHT + GAP}px` : 'auto'}
        style:bottom={t.edge ? 'auto' : `${pad + height * MARK_HEIGHT + GAP}px`}
        in:card={{ rise: t.edge ? -4 : 4 }}
        out:card={{ rise: t.edge ? -4 : 4 }}
      >
        {#each cards as c (c.id)}
          <div class="kit-area-annotation-card">
            <span class="kit-area-annotation-name">{c.label}</span>
            <span>{c.day}</span>
            {#if c.note}<span class="kit-area-annotation-note">{c.note}</span>{/if}
            {#if c.href}
              <a class="kit-area-annotation-link" data-annotation-link href={c.href}>{openRegimen}</a>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/each}
</div>
