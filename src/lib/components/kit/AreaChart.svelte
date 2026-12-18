<script lang="ts">
  /* Fit the whole date range in the card. The caller uses grain to bucket
     the data to the available positions and supplies their meanings.
     Scrubbing follows the nearest reading and shows its date and value.
     The axis gutter shows the scale endpoints.

     For range or metric changes, resample the outgoing path to the
     incoming point count so the paths can interpolate. First draw wipes
     from oldest to newest with the authored duration and --ease-out.
     Both updates apply immediately under reduced motion. */
  import { untrack } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { crossfade, disclose } from '#lib/motion/reveal.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { areaPath } from '#lib/charts/areaPath.ts';
  import {
    PLOT_HEIGHT,
    bridgeGaps,
    gutterLabels,
    lerpSamples,
    readoutCorner,
    resample,
    type Point,
    type Sample,
    type SeriesPoint
  } from '#lib/charts/geometry.ts';
  import type { Role } from '#lib/theme/roles.ts';
  import {
    MIN_PLOT_POSITIONS,
    annotationsAtPoint,
    blendPlaced,
    placeAnnotations,
    positionDays,
    type ChartAnnotation,
    type PlacedAnnotations
  } from '#lib/charts/annotations.ts';
  /* Unlocked chart annotations retain their written detail. */
  import ChartAnnotations, { type HoveredAnnotations } from './ChartAnnotations.svelte';
  import ChartAnnotationTargets from './ChartAnnotationTargets.svelte';
  import ChartEmpty from './ChartEmpty.svelte';
  import { annotationLine, annotationReadout } from './chartAnnotation';
  import { wipe } from '#lib/motion/reveal.ts';
  import { EASE_OUT, crossfadeDuration, fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';

  let {
    points,
    min = 0,
    max = 100,
    ariaLabel,
    from,
    to,
    formatValue = (v: number) => String(Math.round(v)),
    scrubLabel,
    annotations = [],
    annotationHref,
    name,
    overlay,
    highlight,
    onOpen,
    openLabel
  }: {
    /** Already bucketed to the grain the caller chose. */
    points: SeriesPoint[];
    min?: number;
    max?: number;
    /** What the whole chart is, for a screen reader. The marks are
        decoration to it unless `annotationHref` makes them buttons. */
    ariaLabel: string;
    /** The two ends of the range, formatted by the caller - dates are
        written against the active locale in #lib/data/dates, and a chart is
        not a second place that decides how this app writes a date. */
    from?: string;
    to?: string;
    /** How the value gutter and the scrub readout write a number. A
        percentage, a dose and a mood step are not written the same way, and
        the chart knows none of them. */
    formatValue?: (value: number) => string;
    /** What the scrubbed position is called - the day, the week, the
        position on a cycle. Same division of labour as `from` and `to`:
        the caller formats, the chart places. Without it the readout shows
        the value alone. */
    scrubLabel?: (point: SeriesPoint, index: number) => string;
    /** What was happening around these readings, in the same units `points`
        counts in - epoch days (charts/annotations.ts). Empty by default: a
        chart opts into annotations, and a chart that would be worse for them
        passes none. */
    annotations?: ChartAnnotation[];
    /** Turns the marks into things to choose: each is a button, reached by Tab
        or a tap, that opens a card naming it and dating it. This says where a
        mark's record lives, or null for a mark with no page of its own. Left
        out, the marks stay hover-only decoration beside the list under the chart. */
    annotationHref?: (annotation: ChartAnnotation) => string | null;
    /** What this series is. Only read when a second metric shares the plot,
        where the heading no longer answers it on its own. */
    name?: string;
    /** A second metric aligned to points by charts/grain.ts. A null marks a missing
        reading. Scale each line to its own range and format labels in native units.
        Hide the value gutter when two metrics share the plot. */
    overlay?: {
      values: Sample[];
      min: number;
      max: number;
      name: string;
      formatValue: (value: number) => string;
      /** Whether this line is placed against the first one's scale rather
          than its own. False for two metrics, which is what the two ranges
          above are for; true where the pair is one range with two ends -
          the lower and upper ends of a pitch span (charts/ownSeries.ts).

          What it changes is the value gutter. The gutter goes when two
          lines are placed against two ranges, because printing one of the
          two beside both lines would have the other read against numbers
          that are not its own; with one range there is no such problem and
          the ends of the scale are the ends of both lines. */
      sharedScale?: boolean;
      /** A second stripe of the active flag, so a palette switch recolours
          both lines. Colour is never the only thing telling them apart: the
          second line is dashed and the legend under the plot repeats the
          dash beside the name.

          Drawn in the role's `paired` rather than its raw stripe: the flag's
          own colour wherever the stripe is one, and a visible version of it
          where the stripe is one of the flag's shades. A lone mark on a card
          owes no contrast ratio and takes the stripe exactly; two lines on
          one plot are the case that rule was not written for, and agender is
          where it shows - its flag's second band is #1A1A1A, which on a dark
          card is the card. See Role.paired in #lib/theme/roles. */
      role?: Role;
    };
    /**
      * The caller aligns at with points, including on re-keyed axes.
      * Ring existing points for selected presentations or voice takes
      * (ADR-0048). Keep rings visible beyond sixty points,
      * when ordinary dots give way to the line.
      */
    highlight?: {
      at: boolean[];
      role: Role;
    };
    /** Where a position leads. A tap or click on the plot, and Enter on a focused one, call
        this with the position's index. Without it the plot is only read, as before. */
    onOpen?: (index: number) => void;
    /** What opening a position does, in words: the line the readout ends on and what a screen
        reader hears with the value. Null for a position that leads nowhere, which a tap then
        leaves alone. */
    openLabel?: (index: number) => string | null;
  } = $props();

  /* An overlay whose values do not line up with the positions they are
     supposed to share is not drawn. There is no honest way to place it, and
     a second line spread across the wrong dates is worse than one line. */
  let overlaid = $derived(overlay !== undefined && overlay.values.length === points.length);
  /* Whether the plot has one scale on it, whatever the number of lines -
     which is the question the value gutter is really asking. */
  let oneScale = $derived(!overlaid || overlay!.sharedScale === true);

  const HEIGHT = PLOT_HEIGHT;
  /* Room for the ring on the latest reading and for the stroke at the top
     and bottom of the scale. */
  const PAD = 7;
  /* How far a hover label stands off the mark it names. Enough that the two
     read as a label and a mark rather than as one taller mark. */
  const LABEL_GAP = 6;

  /* Both series tween on one clock rather than one each. They are drawn on
     one plot and switched by one control, so two timelines would show up as
     the pair arriving out of step - and `moving`, which decides whether the
     geometry is smoothed yet, is one answer for the whole chart. */
  let target = $derived<Sample[][]>(
    overlaid ? [points.map((p) => p.y), overlay!.values] : [points.map((p) => p.y)]
  );
  let shown = $state<Sample[][]>([]);
  /* Straight segments while the line is moving, smoothed once it settles -
     see the note in #lib/charts/geometry. */
  let moving = $state(false);

  $effect(() => {
    const next = target;
    const previous = untrack(() => shown);
    const duration = motionDuration('--dur-slow');

    // Nothing to travel from on a first draw, and nothing to travel with
    // under reduced motion: arrive at the dataset instead. The first draw's
    // own arrival is the wipe below, not this.
    if (duration === 0 || previous.length === 0) {
      shown = next;
      return;
    }

    // The outgoing shape, counted the way the incoming one is counted.
    // Positions the outgoing dataset had no reading at are dropped before it
    // is resampled: a gap is an absence of shape, not a shape at zero.
    //
    // Per series, so a second scale arriving does not cut the line that was
    // already there. The two share their positions, so adding one re-counts
    // the other, and the first line moving to its new positions is a journey
    // it can take. The new line has no outgoing shape of its own and starts
    // where it ends; what marks its arrival is the fade in the markup.
    const start = next.map((series, i) =>
      previous[i]
        ? resample(
            previous[i]
              .map((y, j) => ({ x: j / Math.max(1, previous[i].length - 1), y }))
              .filter((point): point is Point => point.y !== null),
            series.length
          )
        : series
    );
    let frame = 0;
    const began = performance.now();
    moving = true;
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / duration);
      shown = next.map((series, i) => lerpSamples(start[i], series, EASE_OUT(t)));
      if (t < 1) frame = requestAnimationFrame(step);
      else moving = false;
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      moving = false;
    };
  });

  /* Measured in real pixels rather than stretched to fit: the ring on the
     latest reading has to stay a circle, and an SVG scaled non-uniformly
     turns every circle in it into an ellipse. */
  let width = $state(0);
  let plotWidth = $derived(Math.max(width, 1));
  let plotBox = $derived({ width: Math.max(plotWidth - PAD * 2, 1), height: HEIGHT - PAD * 2 });
  /* Drawn off the bridged shape and never read off it: a position one metric
     has no reading at is still somewhere its line passes through, and
     breaking there would draw a sparse metric as marks nobody can see. The
     numbers the readout shows come from the props, which carry only what was
     logged. */
  let path = $derived(areaPath(bridgeGaps(shown[0] ?? []), { ...plotBox, min, max }, !moving));
  /* Placed against its own bounds, which is what puts two metrics with
     different ranges on one plot at all. Read off `shown` rather than off
     `overlaid` so a frame where the two disagree - the props have changed
     and the tween has not run yet - draws nothing rather than drawing the
     second series against the first one's scale. */
  let overlayPath = $derived(
    shown.length > 1 && overlay
      ? areaPath(bridgeGaps(shown[1]), { ...plotBox, min: overlay.min, max: overlay.max }, !moving)
      : null
  );

  /* The settle crossfade. Swapping straight segments for the monotone curve is a real
     corner-rounding, not a redraw of the same shape, and doing it in the single frame
     `moving` goes false read as the line jumping into its resting state rather than
     arriving there. `dots`/`last` do not change between the two - only the curve
     interpolation between them does - so this only ever needs to fade the line and fill
     layers, and `path` above is already the settled, smooth geometry underneath by the time
     this plays: what fades is a snapshot of the last straight-segment frame, laid on top of
     it and faded to nothing, never a second live copy recomputed on every frame -
     rebuilding the smoothed curve that often is the cost geometry.ts's own note measured
     and ruled out. */
  let lastMovingPath = $state<{ line: string; fill: string; overlay: string } | null>(null);
  let wasMoving = false;

  $effect(() => {
    if (moving) lastMovingPath = { line: path.line, fill: path.fill, overlay: overlayPath?.line ?? '' };
    else if (wasMoving) lastMovingPath = null; // out:fade below plays it out
    wasMoving = moving;
  });

  /* The scrub. Held as an index rather than as a pixel, so it survives a
     resize and a re-tween without pointing at a position that has moved. */
  let scrub = $state<number | null>(null);
  /* What the finger is on: a position, and whichever of the two series has
     a reading there. Either may be missing - a position one metric was not
     being logged over is a real position on the plot, and the readout says
     the other metric's number and nothing where there is nothing. */
  let at = $derived.by(() => {
    if (scrub === null || !points[scrub]) return null;
    const dot = path.dots[scrub] ?? null;
    const overlayDot = overlayPath?.dots[scrub] ?? null;
    if (!dot && !overlayDot) return null;
    return {
      x: (dot ?? overlayDot)!.x,
      dot,
      overlayDot,
      point: points[scrub],
      /* Off the props rather than off `shown`. `shown` is the tween buffer:
         mid-flight it holds a number on its way between two datasets, and
         between the props changing and the effect running it holds the last
         dataset or nothing. Neither is a reading anybody logged. */
      value: points[scrub].y,
      overlayValue: overlaid ? (overlay?.values[scrub] ?? null) : null
    };
  });
  /* The dotted rule stops at the higher of the two marks: it exists to say
     where along the plot the finger is, and running it past the readings it
     is pointing at would draw the axis this chart does not have. */
  let scrubTop = $derived(
    at ? Math.min(...[at.dot?.y, at.overlayDot?.y].filter((y) => y !== undefined)) : 0
  );
  /* Which corner the readout takes - see geometry.ts's readoutCorner and
     kit.css's note above .kit-area-readout for why it is a corner and not
     the finger itself. */
  let readoutAt = $derived(at ? readoutCorner(at.x, scrubTop, plotBox.width, plotBox.height) : null);

  /* The gutter's own three labels: the midpoint goes when it rounds to the same text as
     either end, which is every count chart whose domain is 0 to 1. */
  let gutter = $derived(gutterLabels(min, max, formatValue));

  /* Laid out against the plot's own positions rather than against the
     calendar: the chart draws its buckets evenly spaced whatever the days
     behind them are, so an annotation has to be placed the same way or it
     lands beside the reading it belongs to. */
  /* Nothing is annotated on a chart with one reading on it: there is no
     distance for a band to have and no position for a mark to be at, so the
     caption would name things the plot never drew. The threshold is the
     placement's own, rather than a second copy of it here. */
  let plottable = $derived(points.length >= MIN_PLOT_POSITIONS);
  let shownAnnotations = $derived(plottable ? annotations : []);
  let placedTarget = $derived(placeAnnotations(shownAnnotations, points, Math.max(plotWidth - PAD * 2, 1)));
  /* The marks and bands travel with the line. They are laid out against the plot's positions,
     so a new stretch puts each at a new x; drawn straight from `placedTarget` they moved in
     one frame while the line beside them eased. Same clock and curve as the line's tween
     (--dur-slow, EASE_OUT). Under reduced motion they crossfade over --dur-crossfade. A
     change of the plot's own width (first measure, a resize) is not a change of stretch and
     is drawn as it is. */
  let placed = $state<PlacedAnnotations>({ bands: [], marks: [] });
  let placedWidth = 0;
  $effect(() => {
    const next = placedTarget;
    const widthNow = plotWidth;
    const previous = untrack(() => placed);
    const travel = !isReducedMotion();
    const duration = travel ? motionDuration('--dur-slow') : crossfadeDuration();
    const sameWidth = placedWidth === widthNow;
    placedWidth = widthNow;
    if (duration === 0 || !sameWidth) {
      placed = next;
      return;
    }
    const began = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / duration);
      placed = blendPlaced(previous, next, travel ? EASE_OUT(t) : t, travel);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  });
  /* The range's two dates swap on the marks' clock: --dur-slow, or --dur-crossfade when motion
     is reduced. The leaving one is taken out of flow by crossfade(), so the new one never waits
     for it to finish. */
  const endDuration = () => (isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-slow'));
  const endIn = (_node: Element) => fadeOnly(endDuration());
  const endOut = (node: Element) => ({
    ...crossfade(node, undefined, { direction: 'out' }),
    duration: endDuration()
  });
  /* What the pointer is on, and what to write beside it. A hover names one
     mark where the scrub names a whole bucket, which is the difference
     between pointing at a thing and reading a position - so this is its own
     label rather than a second way of filling the readout. */
  let hovered = $state<HoveredAnnotations | null>(null);
  /* The mark a selectable chart has chosen, focused or under a mouse. */
  let lit = $state<string | null>(null);

  /* The readout's own annotations go quiet while a mark is hovered. A mouse
     moving across the plot scrubs it as well as hovering, so both would
     otherwise write the same names twice on one card - and the two answer
     different questions anyway: the pill says what is at this position, the
     label says what this mark is. The value stays either way. */
  /* And with two metrics up they go quiet altogether. The readout carries a
     number per line then, and the pill would be six rows laid over a 132px
     plot - covering the marks it is answering about. What was happening is
     still named under the plot, where it was already named. */
  /* Whether a tick's own line has to carry its date. The readout names the
     position it is at, which at the day grain is the day - and at the week
     and month grains, or across a gap in the readings, is a bucket that
     several days fall into. */
  let scrubSpansDays = $derived(scrub !== null && positionDays(points, scrub) > 1);
  let atAnnotations = $derived(
    annotationReadout(
      scrub === null || hovered || overlaid
        ? []
        : annotationsAtPoint(shownAnnotations, points, scrub),
      { dated: scrubSpansDays }
    )
  );
  /* Named here rather than called in the markup, for the reason the scrub
     handlers above are: kit-surfaces.test.ts reads a component's copy with a
     regex, and a message call carrying an object argument is a nested brace
     it cannot see past - so the key itself reads as inline copy. */
  let restLabel = $derived(m.and_count_more({ count: String(atAnnotations.rest) }));

  /* Always dated, whatever the grain: this label stands at the mark and
     names no position at all, and the pill that does is quiet while a mark
     is hovered. */
  let hoveredLabels = $derived(
    annotationReadout(hovered?.annotations ?? [], { dated: true })
  );
  let hoveredRest = $derived(m.and_count_more({ count: String(hoveredLabels.rest) }));
  /* Centred on the mark, then held inside the plot: a mark near either end
     would otherwise carry its label off the card. Half the label's own
     maximum, which is the width the stylesheet caps it at. */
  const LABEL_HALF = 84;
  let hoveredLeft = $derived(
    Math.min(Math.max((hovered?.x ?? 0) + PAD, LABEL_HALF), Math.max(plotWidth - LABEL_HALF, LABEL_HALF))
  );

  /* Named rather than written inline. An arrow in an attribute is also an
     arrow to anything reading this markup with a regex, and
     tests/node/ui/kit-surfaces.test.ts strips tags with one. */
  /* A press that ends where it began is a tap, and a tap on a position that leads somewhere
     goes there. A drag across the plot reads it and goes nowhere. */
  const TAP_SLOP = 10;
  let pressedAt: { x: number; y: number } | null = null;
  const scrubTo = (event: PointerEvent) => {
    pressedAt = { x: event.clientX, y: event.clientY };
    scrub = nearest(event);
  };
  const scrubIfHeld = (event: PointerEvent) => {
    if (scrub !== null || event.pointerType === 'mouse') scrub = nearest(event);
  };
  const releaseScrub = (event: PointerEvent) => {
    const start = pressedAt;
    pressedAt = null;
    const index = scrub;
    scrub = null;
    if (!start || index === null || !onOpen || openLabel?.(index) == null) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= TAP_SLOP) onOpen(index);
  };
  const clearScrub = () => {
    pressedAt = null;
    scrub = null;
  };

  /* Without a pointer: the plot is one stop, a slider along its positions. Left and right step
     to the next position that has a reading, Home and End go to the ends, Enter opens. */
  const hasReading = (index: number) => points[index]?.y != null;
  function stepTo(from: number, direction: 1 | -1) {
    for (let i = from + direction; i >= 0 && i < points.length; i += direction) if (hasReading(i)) return i;
    return from;
  }
  const lastReading = () => stepTo(points.length, -1);
  function keyScrub(event: KeyboardEvent) {
    if (!onOpen) return;
    const at = scrub ?? lastReading();
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = stepTo(at, 1);
    else if (event.key === 'ArrowLeft') next = stepTo(at, -1);
    else if (event.key === 'Home') next = stepTo(-1, 1);
    else if (event.key === 'End') next = lastReading();
    else if (event.key === 'Enter' && scrub !== null && openLabel?.(scrub) != null) {
      event.preventDefault();
      onOpen(scrub);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    scrub = next;
  }
  const focusScrub = () => {
    if (onOpen && scrub === null) scrub = lastReading();
  };
  const blurScrub = () => {
    if (pressedAt === null) scrub = null;
  };
  /* What a screen reader is told at the position: the value, which position, and where opening goes. */
  let spoken = $derived(
    scrub !== null && points[scrub]?.y != null
      ? [
          formatValue(points[scrub].y as number),
          scrubLabel?.(points[scrub], scrub),
          openLabel?.(scrub)
        ]
          .filter(Boolean)
          .join(', ')
      : undefined
  );

  function nearest(event: PointerEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = event.clientX - box.left - PAD;
    const span = Math.max(box.width - PAD * 2, 1);
    const index = Math.round((x / span) * Math.max(path.dots.length - 1, 1));
    return Math.min(Math.max(index, 0), path.dots.length - 1);
  }
</script>

{#if path.last || overlayPath?.last}
  <!-- pan-y, not none: a drag across the plot scrubs it and a drag down the
       screen still scrolls the screen, which is the gesture a chart in the
       middle of a long page owes. -->
  <!-- role="img" with the chart's own name on it: the scrub is a way of
       reading the picture rather than a control with a value of its own, and
       the <svg> inside carries the same name for the tree that ignores the
       wrapper. There is nothing here to tab to, which is why the exact
       numbers also live in a list the screen offers separately. -->
  <!-- A plot that opens somewhere is a slider along its positions, which is the interactive role
       the tab stop needs. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="kit-area"
    class:has-overlay={overlaid}
    class:is-opening={onOpen !== undefined}
    data-chart="area"
    role={onOpen ? 'slider' : annotationHref ? 'group' : 'img'}
    tabindex={onOpen ? 0 : undefined}
    aria-label={ariaLabel}
    aria-valuemin={onOpen ? 0 : undefined}
    aria-valuemax={onOpen ? Math.max(points.length - 1, 0) : undefined}
    aria-valuenow={onOpen ? (scrub ?? lastReading()) : undefined}
    aria-valuetext={onOpen ? (spoken ?? ariaLabel) : undefined}
    style:--role-2={overlay?.role?.paired}
    style:--role-2-edge-in={overlay?.role?.pairedEdge}
    style:--highlight={highlight?.role.mark}
    in:wipe={{ authored: true }}
    onpointerdown={scrubTo}
    onpointermove={scrubIfHeld}
    onpointerup={releaseScrub}
    onpointercancel={clearScrub}
    onpointerleave={clearScrub}
    onkeydown={keyScrub}
    onfocus={focusScrub}
    onblur={blurScrub}
  >
    <!-- The value gutter. No gridlines, no legend, no tick marks: the ends
         of the scale and its middle, and the marks carry the rest.

         Gone once a second metric shares the plot, because there is no
         longer one scale for it to be the ends of. Two metrics are placed by
         where each sits inside its own range, so a gutter here would be one
         of the two ranges printed beside both lines, and the other line
         would be read against numbers that are not its own. The scrub
         readout says both values in their own units instead.

         It stays for a pair placed against one range, though - the two ends
         of one band are the case that rule was not written for, and the
         ends of the scale are the ends of both lines. -->
    <!-- Hide the axis labels with visibility when a second scale is
         shown. The scales have independent ranges. Keep the column's
         measured width so the first line stays still while the second
         fades in. Unmounting the column shifted the plot by 29px. -->
    <div
      class="kit-area-scale"
      class:is-hidden={!oneScale}
      data-chart-scale
      aria-hidden="true"
    >
      <span>{gutter.max}</span>
      <span>{gutter.mid ?? ''}</span>
      <span>{gutter.min}</span>
    </div>

    <div class="kit-area-plot-wrap" bind:clientWidth={width}>
      <svg
        class="kit-area-plot"
        width={plotWidth}
        height={HEIGHT}
        viewBox="0 0 {plotWidth} {HEIGHT}"
        aria-hidden="true"
      >
        <!-- Keyed on whether the plot has a line to draw at all. Across that line the
             drawing is a different kind of thing - a filled line with its marks, or one
             reading on its own in the middle - and the tween cannot travel between them:
             from two readings to one, the area, the annotation marks and the ring all went
             in one frame and the ring jumped to the centre. So the two drawings crossfade,
             the old one held as it was while it fades. -->
        {#key plottable}
        <g
          transform="translate({PAD}, {PAD})"
          in:fade={{ duration: motionDuration('--dur-med') }}
          out:fade={{ duration: motionDuration('--dur-med') }}
        >
          <!-- Under the fill and the line, never over them: context sits
               behind the readings it is context for. -->
          <ChartAnnotations
            {placed}
            height={HEIGHT - PAD * 2}
            onHover={(next) => (hovered = next)}
            active={lit}
            pointer={!annotationHref}
          />
          <!-- The fill goes when a second metric arrives. A filled line
               beside an unfilled one reads as the reading and its footnote,
               and neither of these two is the other's footnote - so both are
               plain strokes of equal weight, and the second is dashed. -->
          {#if !overlaid}<path class="kit-area-fill" d={path.fill} />{/if}
          <!-- Each line sits on its casing: the line's edge where the stripe alone is under
               3:1 against the plot, transparent where it is not (kit.css's --role-edge). -->
          <path class="kit-area-casing" d={path.line} />
          <path class="kit-area-line" d={path.line} />
          {#if overlayPath}
            <!-- Faded in and out rather than cut. It has no outgoing shape to
                 travel from - it was not on the plot a moment ago - so what
                 says it arrived is the arrival itself. Tier 3's substitute
                 under reduced motion is an instant cut, which motionDuration
                 gives it for free. -->
            <path
              class="kit-area-casing is-overlay"
              d={overlayPath.line}
              in:fade={{ duration: motionDuration('--dur-med') }}
              out:fade={{ duration: motionDuration('--dur-fast') }}
            />
            <path
              class="kit-area-line is-overlay"
              d={overlayPath.line}
              in:fade={{ duration: motionDuration('--dur-med') }}
              out:fade={{ duration: motionDuration('--dur-fast') }}
            />
          {/if}
          {#if lastMovingPath}
            <!-- The settling frame, laid over the smoothed geometry
                 underneath and faded out rather than swapped in an instant -
                 see the note above `lastMovingPath`. -->
            {#if !overlaid}
              <path class="kit-area-fill" d={lastMovingPath.fill} out:fade={{ duration: motionDuration('--dur-med') }} />
            {/if}
            <path class="kit-area-casing" d={lastMovingPath.line} out:fade={{ duration: motionDuration('--dur-med') }} />
            <path class="kit-area-line" d={lastMovingPath.line} out:fade={{ duration: motionDuration('--dur-med') }} />
            {#if lastMovingPath.overlay}
              <path
                class="kit-area-casing is-overlay"
                d={lastMovingPath.overlay}
                out:fade={{ duration: motionDuration('--dur-med') }}
              />
              <path
                class="kit-area-line is-overlay"
                d={lastMovingPath.overlay}
                out:fade={{ duration: motionDuration('--dur-med') }}
              />
            {/if}
          {/if}
          {#if path.dots.length <= 60 && !overlaid}
            <!-- A mark per reading, once there is room for one to be looked
                 at. Past that they are a dotted smear and the line says it
                 better on its own.

                 None at all with two series up: a mark per reading on one of
                 them and not the other would weight the pair, and on both it
                 is two dotted smears crossing each other. The two lines, the
                 dash and the scrub carry it. -->
            {#each path.dots.slice(0, -1) as dot, i (i)}
              {#if dot}<circle class="kit-area-dot" cx={dot.x} cy={dot.y} r="2.5" />{/if}
            {/each}
          {/if}
          {#if highlight && !overlaid}
            <!-- An outer ring around the existing mark, drawn whatever the point count -
                 own warning that this has to still read when most of the range is
                 highlighted is what keeps this out of the <=60 gate above. Wider than both
                 the plain dot (r=2.5) and the latest-reading ring (r=5) it can land on, so
                 a highlighted last reading draws two visibly concentric rings rather than
                 one ring on top of another the same size - and dashed, so the highlight
                 still reads when a presentation's role happens to be the chart's own role. -->
            {#each path.dots as dot, i (i)}
              {#if dot && highlight.at[i]}
                <circle class="kit-area-highlight" cx={dot.x} cy={dot.y} r="7.5" />
              {/if}
            {/each}
          {/if}
          {#if at}
            <!-- What a scroll used to be for: the exact reading under the
                 finger. Dotted, so it reads as a measurement laid over the
                 chart rather than as another mark drawn on it. -->
            <!-- From the baseline up to the reading and no further: a line that carries on
                 past the value is a gridline, and it made the chart look like it had an
                 axis it does not have. With two series that is the higher of the two marks,
                 for the same reason. -->
            <line
              class="kit-area-scrub"
              x1={at.x}
              x2={at.x}
              y1={HEIGHT - PAD * 2}
              y2={scrubTop}
            />
            {#if at.dot}<circle class="kit-area-scrub-dot" cx={at.dot.x} cy={at.dot.y} r="4.5" />{/if}
            {#if at.overlayDot}
              <circle class="kit-area-scrub-dot is-overlay" cx={at.overlayDot.x} cy={at.overlayDot.y} r="4.5" />
            {/if}
          {/if}
          <!-- The latest reading, ringed on the line rather than annotated
               beside it: the mark is the label. One per series, because each
               line ends where its own metric was last logged and those are
               not the same day. -->
          {#if path.last}
            <circle class="kit-area-ring-casing" cx={path.last.x} cy={path.last.y} r="5" />
            <circle class="kit-area-ring" cx={path.last.x} cy={path.last.y} r="5" />
          {/if}
          {#if overlayPath?.last}
            <circle
              class="kit-area-ring-casing is-overlay"
              cx={overlayPath.last.x}
              cy={overlayPath.last.y}
              r="5"
              in:fade={{ duration: motionDuration('--dur-med') }}
            />
            <circle
              class="kit-area-ring is-overlay"
              cx={overlayPath.last.x}
              cy={overlayPath.last.y}
              r="5"
              in:fade={{ duration: motionDuration('--dur-med') }}
            />
          {/if}
        </g>
        {/key}
      </svg>

      {#if annotationHref}
        <ChartAnnotationTargets {placed} height={HEIGHT - PAD * 2} pad={PAD} {plotWidth} href={annotationHref} bind:active={lit} />
      {/if}

      {#if hovered}
        <!-- Beside the mark rather than in the corner: a hover is somebody
             pointing at one thing, and an answer that appeared somewhere else
             on the card would not be an answer to that. Rises the short way
             it is written, which is toward the mark it belongs to. -->
        <div
          class="kit-area-annotation-label"
          data-annotation-label
          style:left="{hoveredLeft}px"
          style:top={hovered.above ? 'auto' : `${PAD + hovered.y + LABEL_GAP}px`}
          style:bottom={hovered.above ? `${HEIGHT - PAD - hovered.y + LABEL_GAP}px` : 'auto'}
          in:fly={{ y: hovered.above ? 4 : -4, duration: motionDuration('--dur-fast'), easing: EASE_OUT }}
        >
          {#each hoveredLabels.entries as entry (entry.id)}
            {#if entry.label}<span>{entry.label}</span>{/if}
            {#if entry.note}<span class="kit-area-annotation-note">{entry.note}</span>{/if}
          {/each}
          {#if hoveredLabels.rest}<span>{hoveredRest}</span>{/if}
        </div>
      {/if}

      {#if at}
        <output
          class="kit-area-readout"
          class:is-left={readoutAt?.left}
          class:is-below={readoutAt?.below}
          data-chart-readout
        >
          {#if overlaid}
            <!-- Each series' own number, in its own units, named. This is
                 where the value gutter went: the two lines are placed
                 against their own ranges, so nothing on the plot can be read
                 off a shared scale, and the only honest place for a figure
                 is beside the name of the metric it belongs to. The position
                 is written once underneath, because it is one position. -->
            <span class="kit-area-readout-pair">
              {#if at.value !== null}
                <b>{formatValue(at.value)}</b>
                <span class="kit-area-readout-text">{name ?? ''}</span>
              {/if}
              {#if at.overlayValue !== null && overlay}
                <b>{overlay.formatValue(at.overlayValue)}</b>
                <span class="kit-area-readout-text">{overlay.name}</span>
              {/if}
              {#if scrubLabel && scrub !== null}
                <span class="kit-area-readout-at kit-area-readout-text">{scrubLabel(at.point, scrub)}</span>
              {/if}
            </span>
          {:else if at.value !== null}
            <span class="kit-area-readout-value">
              <b>{formatValue(at.value)}</b>
              {#if scrubLabel && scrub !== null}<span class="kit-area-readout-text">{scrubLabel(at.point, scrub)}</span>{/if}
            </span>
          {/if}
          <!-- What was going on at the position under the finger, stated
               beside the reading and never joined to it: the readout says
               both, and says nothing about the two being related. -->
          {#each atAnnotations.entries as entry (entry.id)}
            {#if entry.label}
              <span class="kit-area-readout-annotation">{entry.label}</span>
            {/if}
            {#if entry.note}
              <span class="kit-area-annotation-note">{entry.note}</span>
            {/if}
          {/each}
          {#if atAnnotations.rest}
            <span class="kit-area-readout-annotation">{restLabel}</span>
          {/if}
          {#if scrub !== null && openLabel?.(scrub)}
            <span class="kit-area-readout-open" data-chart-open>{openLabel(scrub)}</span>
          {/if}
        </output>
      {/if}
    </div>
  </div>

  {#if overlaid && overlay}
    <!-- An overlaid chart needs a key because it puts two metrics against
         one axis. Match the plot with a solid swatch and a dashed one so
         readers can identify both lines by stroke as well as colour. -->
    <!-- The stripe is set here as well as on the plot: the two are siblings
         rather than one inside the other, so a custom property declared on
         the plot does not reach the swatch that names its line. -->
    <p
      class="kit-area-legend"
      data-chart-legend
      aria-hidden="true"
      style:--role-2={overlay.role?.paired}
      transition:disclose
    >
      <span class="kit-area-legend-item"><span class="kit-area-legend-mark"></span>{name ?? ''}</span>
      <span class="kit-area-legend-item"
        ><span class="kit-area-legend-mark is-overlay"></span>{overlay.name}</span
      >
    </p>
  {/if}

  {#if from || to}
    <!-- The two dates change when the stretch does, and they change with the marks: the old one
         fades out where it stood as the new one fades in over it, on the marks' own clock
         (a crossfade over --dur-crossfade under reduced motion). -->
    <div class="kit-area-range" aria-hidden="true">
      <span class="kit-area-end">{#key from}<span in:endIn out:endOut>{from ?? ''}</span>{/key}</span>
      <span class="kit-area-end is-last">{#key to}<span in:endIn out:endOut>{to ?? ''}</span>{/key}</span>
    </div>
  {/if}

  {#if shownAnnotations.length}
    <!-- No caption under the plot: the marks are named where they are, on hover and on the
         scrub. This is the same thing for somebody who cannot see where a mark sits. A
         scrub is a way of reading a picture, so it is no use here, and the chart's own
         numbers are already offered as a list by the screens that draw one. -->
    <!-- Named after the chart it belongs to: a screen drawing two charts off
         one range draws this list twice, and an unlabelled second copy is a
         list of dates with nothing saying what they are a list of. -->
    <ul class="visually-hidden" aria-label={ariaLabel}>
      {#each shownAnnotations as annotation (annotation.id)}
        <li>{annotationLine(annotation)}</li>
      {/each}
    </ul>
  {/if}
{:else}
  <!-- Out only, and the same asymmetry the skeleton's crossfade keeps:
       a chart that gains its data while mounted takes the empty words off
       with a fade rather than a cut, and the plot itself is simply there. -->
  <div out:crossfade><ChartEmpty>{m.not_enough_data()}</ChartEmpty></div>
{/if}

<style>
  /* One end of the range. The date leaving and the date arriving share its one cell, so the
     swap is a crossfade in place and the row never changes height or shifts the other end. */
  .kit-area-end {
    display: grid;
    justify-items: start;
  }

  .kit-area-end.is-last {
    justify-items: end;
  }

  .kit-area-end > :global(*) {
    grid-area: 1 / 1;
  }

  /* What a tap or Enter does at the position, the readout's last line. */
  .kit-area-readout-open {
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }

  /* The casing under each line: the same path a pixel wider each side, in the line's edge.
     It is transparent wherever the stripe clears 3:1 against the plot by itself, so only
     the lines that could not be found get a boundary, and the line on top stays the flag's
     own colour. The second series' casing is dashed with it: the line's 7px dashes paint
     9px with their square caps, so the casing paints exactly those 9px (butt caps, shifted
     back the 1px a cap reaches) and leaves the 3px gaps empty, which keeps the dash that
     tells the two series apart. */
  .kit-area-casing {
    fill: none;
    stroke: var(--role-edge);
    stroke-width: 4;
    stroke-linejoin: miter;
    stroke-linecap: square;
  }

  /* The ring's ground and edge, under the ring: the card colour inside it,
     and the line's edge a pixel either side of the 2px ring. */
  .kit-area-ring-casing {
    fill: var(--surface);
    stroke: var(--role-edge);
    stroke-width: 4;
  }

  .kit-area-ring-casing.is-overlay {
    stroke: var(--role-2-edge);
  }

  .kit-area-casing.is-overlay {
    stroke: var(--role-2-edge);
    stroke-linecap: butt;
    stroke-dasharray: 9 3;
    stroke-dashoffset: 1;
  }

  /* Whether the plot leaves a column for the value gutter, which is a
     question about the gutter and not about how many lines are up: a pair
     of lines placed against one range keeps its numbers (see `oneScale`),
     and a pair against two ranges has none to print. `.kit-area`'s own
     two-column grid is in kit.css with the rest of this chart; only the
     collapsed state is here, because a new single-consumer class in a
     shared sheet fails scripts/check-screens-classes.mjs and every class
     of this one's kind has exactly one consumer by construction. */
  /* The gutter's numbers go for a second scale; the column they sit in
     does not (see the markup's own note). */
  .kit-area-scale.is-hidden {
    visibility: hidden;
  }

  .kit-area-readout.is-left {
    right: auto;
    left: 0;
    align-items: flex-start;
  }

  .kit-area-readout.is-below {
    top: auto;
    bottom: 0;
  }

  .kit-area-readout-text {
    min-width: 0;
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Wrap the annotation to two lines inside half the 132px plot. Left-align
     both fields so Blink shows the ellipsis when the description is clamped. */
  .kit-area-annotation-note {
    max-width: 100%;
    white-space: normal;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }

  /* Use --highlight for a hollow ring around the existing
     reading (ADR-0048). When unset, omit the ring. Chart and
     presentation can share the same role stripe, so the dash
     keeps the ring distinguishable without another colour. */
  .kit-area-highlight {
    fill: none;
    stroke: var(--highlight);
    stroke-width: 2;
    stroke-dasharray: 2 2;
  }
</style>
