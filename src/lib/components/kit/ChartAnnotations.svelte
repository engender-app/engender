<script lang="ts">
  /* Annotations use the chart's plot coordinates, clip and reveal. A stretch
     uses a neutral ink wash behind the data fill. Draw its 1px start edge only
     when the actual start falls inside the range. A clipped band edge does not
     mark an event.

     Stretch starts draw from the top and moments rise one fifth of the plot
     from the baseline. Short ticks preserve the full-height dotted line for
     scrubbing. Two ticks indicate several moments on the same day.

     Both registers report pointer targets to AreaChart for HTML labels. The
     invisible hit area is wider than the ink. Touch uses the chart scrubber,
     so hover targets are absent there. The annotation layer is aria-hidden
     and unfocusable. AreaChart reads the same annotations as a separate list. */
  import { MARK_HEIGHT } from '#lib/charts/annotations.ts';
  import type {
    AnnotationEdge,
    AnnotationMark,
    ChartAnnotation,
    PlacedAnnotations
  } from '#lib/charts/annotations.ts';

  /** Where a hovered mark sits and what it stands for. `above` is which side
      of `y` the label belongs on, and it is the register the mark is in: a
      moment is written above its own mark, a stretch's start below its own. */
  export interface HoveredAnnotations {
    x: number;
    y: number;
    above: boolean;
    annotations: ChartAnnotation[];
  }

  let {
    placed,
    height,
    onHover,
    active = null,
    pointer = true
  }: {
    /** Already laid out against the plot's own positions. */
    placed: PlacedAnnotations;
    /** The plot's height in pixels, inside its padding. */
    height: number;
    /** What the pointer is on, or null when it is on none of them. */
    onHover?: (hovered: HoveredAnnotations | null) => void;
    /** A mark the chart is lighting from outside this layer: the one chosen
        or focused through the buttons that stand over a selectable chart. */
    active?: string | null;
    /** Whether this layer draws its own pointer targets. A selectable chart
        turns them off, since its buttons are the targets there. */
    pointer?: boolean;
  } = $props();

  /** How far the second line of a doubled mark sits from the first. */
  const DOUBLE_GAP = 3;
  /** How wide a pointer target is. Two adjacent targets cannot fight over the
      same pixels however wide this is, because two marks closer than
      MIN_MARK_GAP are already one mark - so it is chosen for the hand rather
      than against its neighbours. */
  const HIT_WIDTH = 18;

  /* Where each register's marks end, once for the layer rather than once per
     mark. They are also the line a label stands off, which is why the hover
     target carries them upward rather than the chart recomputing them. */
  let foot = $derived(height * MARK_HEIGHT);
  let head = $derived(height - foot);

  /* Built here rather than in an `{@const}`: kit-surfaces.test.ts reads a
     component's copy with a regex that cannot see past a nested brace, so an
     object literal in the markup reads as inline text. Same trap the chart's
     own scrub handlers are named for. */
  const edgeTarget = (edge: AnnotationEdge): HoveredAnnotations => ({
    x: edge.x,
    y: foot,
    above: false,
    annotations: [edge.annotation]
  });
  const markTarget = (mark: AnnotationMark): HoveredAnnotations => ({
    x: mark.x,
    y: head,
    above: true,
    annotations: mark.annotations
  });

  let hovered = $state<string | null>(null);

  function enter(key: string, target: HoveredAnnotations) {
    hovered = key;
    onHover?.(target);
  }

  /* Keyed, because a pointer crossing from one mark straight into the next
     fires the new mark's enter before the old one's leave, and an unkeyed
     leave would then clear the label that had just arrived. */
  function leave(key: string) {
    if (hovered !== key) return;
    hovered = null;
    onHover?.(null);
  }
</script>

<g class="kit-annotations" aria-hidden="true">
  {#each placed.bands as band (band.key)}
    <rect class="kit-annotation-band" data-annotation-band={band.key} x={band.x1} y="0" width={Math.max(band.x2 - band.x1, 1)} {height} opacity={band.opacity} />
    {#each band.edges as edge (edge.annotation.id)}
      <line
        class="kit-annotation-edge"
        class:is-hovered={hovered === edge.annotation.id}
        class:is-active={active === edge.annotation.id}
        x1={edge.x}
        x2={edge.x}
        y1="0"
        y2={foot}
        opacity={edge.opacity}
      />
      {#if pointer}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <!-- No role, and no keyboard equivalent either: the whole layer is
             aria-hidden decoration, the pointer target draws nothing and holds
             nothing, and every word it reveals is already in the list beside
             the chart. A role here would put a shape into the tree that has
             nothing to say to anyone who is not pointing at it. -->
        <rect
          class="kit-annotation-hit"
          x={edge.x - HIT_WIDTH / 2}
          y="0"
          width={HIT_WIDTH}
          height={foot}
          onpointerenter={() => enter(edge.annotation.id, edgeTarget(edge))}
          onpointerleave={() => leave(edge.annotation.id)}
        />
      {/if}
    {/each}
  {/each}

  {#each placed.marks as mark (mark.key)}
    <line
      class="kit-annotation-mark"
      data-annotation-mark={mark.key}
      class:is-hovered={hovered === mark.key}
      class:is-active={active === mark.key}
      x1={mark.x}
      x2={mark.x}
      y1={height}
      y2={head}
      opacity={mark.opacity}
    />
    {#if mark.annotations.length > 1}
      <line
        class="kit-annotation-mark"
        class:is-hovered={hovered === mark.key}
        class:is-active={active === mark.key}
        x1={mark.x + DOUBLE_GAP}
        x2={mark.x + DOUBLE_GAP}
        y1={height}
        y2={head + DOUBLE_GAP}
        opacity={mark.opacity}
      />
    {/if}
    {#if pointer}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <rect
        class="kit-annotation-hit"
        x={mark.x - HIT_WIDTH / 2}
        y={head}
        width={HIT_WIDTH}
        height={height - head}
        onpointerenter={() => enter(mark.key, markTarget(mark))}
        onpointerleave={() => leave(mark.key)}
      />
    {/if}
  {/each}
</g>
