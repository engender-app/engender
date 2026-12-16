<script lang="ts">
  /* The rail that opens Milestones: past and future on one line, at true time.

     Each era is a ribbon on the line in its own stripe, and right of the line a river of
     thin bars swells with how much was written each week, so the record shows without a
     mark per entry. Milestones, eras and today are type on the page beside the line, with no card:
     a milestone is its date, its name, its note and its photo; an era is its name, its
     dates and its entry count. Ahead of today each date counts up to how many days are
     left.

     milestoneRail.ts places everything. This component measures its blocks, since where
     each one sits depends on how tall the ones around it are, and draws. On a visit the
     line draws down the part of the rail on screen and each thing opens as the line
     reaches it; after that a change moves what is already drawn rather than redrawing it. */
  import { m } from '#lib/paraglide/messages.js';
  import { untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { milestoneStatus } from '#lib/data/milestoneStatus.ts';
  import { resolveMilestoneOrigin } from '#lib/data/provenance.ts';
  import { railAnchors, railRiver, railScale, riverBars, type RailAnchor } from '#lib/data/milestoneRail.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import type { Era, Milestone } from '#lib/data/types.ts';
  import { EASE_OUT_CSS, NIL_OPACITY, crossfadeDuration, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import { resize } from '#lib/motion/reveal.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { eraBandRoles, roleAt } from '#lib/theme/roles.ts';
  import { roleAttrs } from './kit/role';
  import PhotoThumb from './PhotoThumb.svelte';

  let {
    milestones,
    eras,
    entryCounts,
    onOpen,
    onOpenEra
  }: {
    milestones: Milestone[];
    eras: readonly Era[];
    /** Entries per day, oldest first (eras area's getEntryCounts): the river. */
    entryCounts: readonly { epochDay: number; count: number }[];
    onOpen: (milestone: Milestone) => void;
    onOpenEra: (eraId: string) => void;
  } = $props();

  /* Where the line runs and where the words start, from the rail's left edge. The river's
     bars come one every PITCH px, BAR px thick, and reach BAR_MAX px past the ribbon's
     edge where the river is widest. In an era a bar starts BAR_GAP px off the ribbon; out
     of one it grows from the line itself, so both reach the same outline. */
  const LINE_X = 24;
  const TEXT_X = 64;
  const RIBBON = 12;
  const BAR = 2;
  const PITCH = 4;
  const BAR_GAP = 1;
  const BAR_MAX = 22;
  const SCALE = { pxDay: 1.5, foldAt: 45, foldPx: 46, gap: 40 };

  let today = $derived(currentDay());
  let firstDay = $derived(Math.min(entryCounts[0]?.epochDay ?? today, milestones[0]?.epochDay ?? today, today));
  let anchors = $derived(railAnchors(milestones, eras, today, firstDay));
  let bandRoles = $derived(eraBandRoles(activeFlag.roles));
  const eraColour = (index: number) => roleAt(bandRoles, index)?.stripe ?? 'var(--text-2)';

  const statusOf = (milestone: Milestone) => {
    const s = milestoneStatus(milestone, today);
    if (s.type === 'countdown') return m.ms_status_in_days({ days: m.n_days({ count: s.days ?? 0 }) });
    if (s.type === 'today') return m.today_status();
    return m.ms_status_years_ago({ years: m.n_years({ count: s.years ?? 0 }) });
  };
  const monthYear = (day: number) => fmtDay(day, { month: 'short', year: 'numeric' });
  const entriesIn = (start: number, end: number) =>
    entryCounts.reduce((sum, c) => (c.epochDay >= start && c.epochDay <= end ? sum + c.count : sum), 0);

  /* Each block's height, and how far below its top the line it hangs from sits: the first
     line of whichever element carries `data-line`, which is what its disc lines up with. */
  let sizes = $state<Record<string, { lead: number; height: number }>>({});

  /* One function for every block, reading the block's id off the block, so a change to the
     anchors never tears a block's observer down and measures it again. */
  function measure(node: HTMLElement) {
    const id = node.dataset.anchor!;
    const read = () => {
      const line = node.querySelector<HTMLElement>('[data-line]');
      const lineHeight = line ? parseFloat(getComputedStyle(line).lineHeight) || line.offsetHeight : 0;
      const next = { lead: line ? line.offsetTop + lineHeight / 2 : 0, height: node.offsetHeight };
      const was = sizes[id];
      if (!was || was.lead !== next.lead || was.height !== next.height) sizes[id] = next;
    };
    untrack(read);
    const observer = new ResizeObserver(() => untrack(read));
    observer.observe(node);
    return () => {
      observer.disconnect();
      delete sizes[id];
      delete landed[id];
    };
  }

  /* Laid out from the blocks measured so far: one just added is placed in the flush after
     its first measure, and the rest stay where they are meanwhile. */
  let placedAnchors = $derived(anchors.filter((a) => sizes[a.id]));
  let allMeasured = $derived(anchors.length > 0 && placedAnchors.length === anchors.length);

  let layout = $derived.by(() => {
    const anchors = placedAnchors;
    if (!anchors.length || !anchors.some((a) => a.kind === 'today')) return null;
    const sized = anchors.map((a) => ({ id: a.id, day: a.day, lead: sizes[a.id].lead, below: sizes[a.id].height - sizes[a.id].lead }));
    const start = Math.min(firstDay, anchors[0].day) - 4;
    const end = Math.max(anchors[anchors.length - 1].day, today) + 6;
    const scale = railScale(sized, entryCounts.map((c) => c.epochDay), start, end, today, SCALE);
    /* Room for the first block above its own line, and a little air over it. */
    const top = Math.max(0, ...sized.map((s) => s.lead - scale.y.get(s.id)!)) + 8;
    const y = (day: number) => scale.yOf(day) + top;
    const line = new Map([...scale.y].map(([id, v]) => [id, v + top]));
    const height = Math.max(...sized.map((s) => line.get(s.id)! + s.below));
    const bands = anchors.flatMap((a) =>
      a.kind === 'era' ? [{ id: a.era.id, index: a.era.index, y0: y(a.era.start), y1: Math.max(y(a.era.start) + RIBBON, y(a.era.end)) }] : []
    );
    /* A bar takes the colour of the era its week falls in. */
    const river = railRiver(entryCounts, start, today).map((p) => ({ y: y(p.day), value: p.value }));
    const bars = riverBars(river, PITCH)
      .filter((b) => b.value * BAR_MAX >= 1)
      .map((b) => {
        const era = bands.find((band) => b.y >= band.y0 && b.y <= band.y1)?.index;
        const x = era === undefined ? LINE_X : LINE_X + RIBBON / 2 + BAR_GAP;
        return { y: b.y, x, length: Math.max(BAR, LINE_X + RIBBON / 2 + BAR_GAP + b.value * BAR_MAX - x), era };
      });
    const futureEnd = Math.max(line.get('today')!, ...anchors.filter((a) => a.kind === 'milestone' && a.future).map((a) => line.get(a.id)!));
    return { line, height, bars, bands, guideTop: y(start), today: line.get('today')!, futureEnd };
  });

  /* ---- arrival ---- */

  let rail = $state<HTMLElement | undefined>();
  /** Not reactive: whether the visit's arrival has played, so whatever is added after it
      opens on its own rather than waiting for a line that has already been drawn. */
  let arrived = false;
  /** Whether things on the rail travel when it is laid out again. Off until the first
      layout has been painted, or every block would slide down from the top on arrival. */
  let settled = $state(false);

  /** Opens one element as the line reaches it, `at` ms into the arrival. */
  function open(node: HTMLElement | SVGElement, at: number) {
    const timing = (extra = 0, duration = motionDuration('--dur-slow')) => ({ duration, delay: at + extra, easing: EASE_OUT_CSS, fill: 'backwards' as const });
    switch (node.dataset.arrive) {
      case 'pop':
        node.animate([{ scale: 0.2, opacity: 0 }, { scale: 1.18, opacity: 1, offset: 0.6 }, { scale: 1, opacity: 1 }], timing());
        break;
      case 'wipe':
        node.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], timing(Number(node.dataset.after ?? 0)));
        break;
      case 'grow':
        node.animate([{ scale: '0 1' }, { scale: '1 1' }], timing(0, motionDuration('--dur-med')));
        break;
      case 'drop':
        node.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }], timing(260, motionDuration('--dur-authored')));
        break;
      case 'count':
        countUp(node, at);
        break;
    }
  }

  /** A count of days left climbs from 0 to its value. Writes to the text node Svelte
      already owns, so a later change of the number still lands. */
  function countUp(node: HTMLElement | SVGElement, at: number) {
    const text = node.firstChild;
    const to = Number(node.dataset.count);
    if (!text || !Number.isFinite(to)) return;
    const duration = motionDuration('--dur-slow');
    text.nodeValue = '0';
    setTimeout(() => {
      const t0 = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / duration);
        text.nodeValue = String(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) requestAnimationFrame(step);
        else text.nodeValue = node.dataset.count ?? '';
      };
      requestAnimationFrame(step);
    }, at);
  }

  /* The line reaches a point `seen` px down at ease-out: fast at the top, settling as it
     comes to the bottom of the screen. Anything below the screen is opened when the line
     finishes, out of sight. */
  const POWER = 2.4;

  function arrive(root: HTMLElement, height: number) {
    if (isReducedMotion()) {
      root.animate([{ opacity: NIL_OPACITY }, { opacity: 1 }], { duration: crossfadeDuration(), easing: EASE_OUT_CSS });
      return;
    }
    const duration = motionDuration('--dur-rail-draw');
    const seen = Math.max(1, Math.min(height, window.innerHeight - root.getBoundingClientRect().top));
    const reach = (y: number) => (y >= seen ? duration : duration * (1 - Math.pow(1 - Math.max(0, y) / seen, 1 / POWER)));
    const steps = Array.from({ length: 17 }, (_, k) => ({
      offset: k / 16,
      clipPath: `inset(0 0 ${height - seen * (1 - Math.pow(1 - k / 16, POWER))}px 0)`
    }));
    for (const spine of root.querySelectorAll<HTMLElement>('[data-spine]')) spine.animate(steps, { duration, fill: 'backwards' });
    for (const node of root.querySelectorAll<HTMLElement | SVGElement>('[data-arrive]')) open(node, reach(Number(node.dataset.y) - 6));
  }

  $effect(() => {
    if (!layout || !allMeasured || !rail || arrived) return;
    arrived = true;
    const root = rail;
    const height = layout.height;
    untrack(() => arrive(root, height));
    /* Style is computed with every block already in place before travel is switched on. */
    void root.offsetHeight;
    settled = true;
  });

  /* A block is laid out at the top of the rail to be measured, so it must not travel from
     there to its place: it takes its first place without travel, and only from the frame
     after does it travel when the rail is laid out again. One added after the arrival
     opens in that same flush, where it lands. Its disc or stub is only drawn once it has a
     place, so they need nothing more than to open as they mount. */
  let landed = $state<Record<string, true>>({});

  $effect(() => {
    const line = layout?.line;
    if (!line || !rail) return;
    const fresh = [...line.keys()].filter((id) => !untrack(() => landed[id]));
    if (!fresh.length) return;
    const root = rail;
    untrack(() => {
      if (arrived && !isReducedMotion()) {
        for (const id of fresh) {
          const block = root.querySelector(`.tl-block[data-anchor="${CSS.escape(id)}"]`);
          for (const node of block?.querySelectorAll<HTMLElement>('[data-arrive]') ?? []) open(node, 0);
        }
      }
    });
    requestAnimationFrame(() => {
      for (const id of fresh) if (sizes[id]) landed[id] = true;
    });
  });

  function entering(node: HTMLElement) {
    if (arrived && !isReducedMotion()) open(node, 0);
  }

  const leave = () => ({ duration: motionDuration('--dur-fast') });
  const spineFade = () => ({ duration: arrived ? motionDuration('--dur-med') : 0 });
</script>

<!-- `resize` lets whatever is under the rail travel when it grows or shrinks. -->
<div class="ms-rail" data-milestone-rail bind:this={rail} use:resize {...roleAttrs(roleAt(activeFlag.roles, 0))}>
  <div
    class="ms-rail-canvas"
    class:is-placed={layout !== null && (settled || allMeasured)}
    class:is-settled={settled}
    style:height="{layout?.height ?? 0}px"
    style:--line-x="{LINE_X}px"
    style:--text-x="{TEXT_X}px"
    style:--ribbon="{RIBBON}px"
  >
    {#if layout}
      <!-- One drawing per layout: when the rail changes under the person's hands the old
           drawing fades out where it was while the new one fades in, and the blocks travel
           between the two. -->
      {#key [...layout.bars.map((b) => `${b.y},${b.length},${b.era}`), ...layout.bands.map((b) => `${b.y0},${b.y1}`)].join()}
        <svg class="ms-rail-spine" data-spine aria-hidden="true" width="100%" height={layout.height} in:fade={spineFade()} out:fade={spineFade()}>
          <rect class="guide" x={LINE_X - 1} width="2" y={layout.guideTop} height={layout.today - layout.guideTop} />
          <line class="ahead" x1={LINE_X} x2={LINE_X} y1={layout.today} y2={layout.futureEnd} />
          <g data-bars>
            {#each layout.bars as bar (bar.y)}
              <rect
                class="bar"
                data-arrive="grow"
                data-y={bar.y}
                x={bar.x}
                y={bar.y - BAR / 2}
                width={bar.length}
                height={BAR}
                rx={BAR / 2}
                style:fill={bar.era === undefined ? null : eraColour(bar.era)}
              />
            {/each}
          </g>
          {#each layout.bands as band (band.id)}
            <rect x={LINE_X - RIBBON / 2} width={RIBBON} y={band.y0} height={band.y1 - band.y0} rx={RIBBON / 2} style:fill={eraColour(band.index)} />
          {/each}
        </svg>
      {/key}
    {/if}

    {#each anchors as anchor (anchor.id)}
      {@const lineY = layout?.line.get(anchor.id) ?? 0}
      {@const blockTop = lineY - (sizes[anchor.id]?.lead ?? 0)}
      {#if !layout?.line.has(anchor.id)}
        <!-- Not placed yet: no mark on the line until there is somewhere to put it. -->
      {:else if anchor.kind === 'era'}
        <span
          class="tl-stub"
          aria-hidden="true"
          data-arrive="wipe"
          data-y={lineY}
          style:translate="0 {lineY}px"
          style:background={eraColour(anchor.era.index)}
          {@attach entering}
          out:fade|global={leave()}
        ></span>
      {:else}
        <span
          class="tl-disc is-{anchor.kind === 'milestone' ? (anchor.future ? 'ahead' : 'past') : 'today'}"
          aria-hidden="true"
          data-arrive="pop"
          data-y={lineY}
          style:translate="{LINE_X}px {lineY}px"
          {@attach entering}
          out:fade|global={leave()}
        ></span>
      {/if}
      <div
        class="tl-block"
        class:is-unplaced={!layout?.line.has(anchor.id)}
        data-anchor={anchor.id}
        data-landed={landed[anchor.id]}
        style:translate="0 {blockTop}px"
        {@attach measure}
        out:fade={leave()}
      >
        {@render block(anchor, lineY)}
      </div>
    {/each}
  </div>
</div>

{#snippet block(anchor: RailAnchor, lineY: number)}
  <div class="tl-words" data-arrive="wipe" data-after="60" data-y={lineY}>
    {#if anchor.kind === 'era'}
      <button type="button" class="tl-open" data-tl-era={anchor.era.id} onclick={() => onOpenEra(anchor.era.id)}>
        <span class="tl-era" data-line><span class="tl-era-kicker">{m.tl_era_kicker()}</span> {anchor.era.name}</span>
        <span class="tl-era-range">
          {anchor.era.end >= today
            ? m.tl_era_range_open({ from: monthYear(anchor.era.start) })
            : m.tl_era_range({ from: monthYear(anchor.era.start), to: monthYear(anchor.era.end) })}{#if entriesIn(anchor.era.start, anchor.era.end)}{` · ${m.n_entries({ count: entriesIn(anchor.era.start, anchor.era.end) })}`}{/if}
        </span>
      </button>
    {:else if anchor.kind === 'today'}
      <div data-tl-today>
        <p class="tl-here" data-line>{m.tl_you_are_here()}</p>
        <p class="tl-here-day">{fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>
    {:else}
      {@const milestone = anchor.milestone}
      {@const origin = resolveMilestoneOrigin(milestone)}
      <div data-tl-item={milestone.id}>
        <button type="button" class="tl-open" data-tl-open onclick={() => onOpen(milestone)}>
          {#if anchor.future}
            {@const days = milestone.epochDay - today}
            <span class="tl-count" data-line aria-hidden="true"><span data-arrive="count" data-count={days} data-y={lineY}>{days}</span><small>{m.tl_days_unit({ count: days })}</small></span>
            <span class="visually-hidden">{m.n_days({ count: days })}</span>
            <span class="tl-ahead-name" data-tl-name>{milestone.name}</span>
            <span class="tl-ahead-day">{fmtDay(milestone.epochDay, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
          {:else}
            <span class="tl-kicker">{fmtDay(milestone.epochDay, { day: 'numeric', month: 'short', year: 'numeric' })} · {statusOf(milestone)}</span>
            <span class="tl-name" data-line data-tl-name>{milestone.name}</span>
            {#if milestone.description}<span class="tl-note">{milestone.description}</span>{/if}
            {#if milestone.photo}
              <span class="tl-photo" data-arrive="drop" data-y={lineY}><PhotoThumb photo={milestone.photo} full /></span>
            {/if}
          {/if}
        </button>
        {#if origin}
          <p class="tl-provenance muted small">
            {origin.text}
            {#if origin.href}<a href={origin.href}>{m.prov_open_source()}</a>{/if}
          </p>
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

<style>
  .ms-rail {
    position: relative;
  }

  /* Its height is the rail's own, set once the blocks are measured; until then the blocks
     are laid out where they can be measured and nothing is shown. */
  /* Nothing here transitions unless it says so: under reduced motion base.css gives every
     element a 1ms transition of `all`, which eased the canvas from 0 to its height and
     painted one frame with everything under the rail 1600px too high. */
  .ms-rail-canvas {
    position: relative;
    visibility: hidden;
    transition-property: none;
  }
  .ms-rail-canvas.is-placed {
    visibility: visible;
  }

  .ms-rail-spine {
    position: absolute;
    inset: 0;
    overflow: visible;
    pointer-events: none;
  }

  .guide {
    fill: color-mix(in oklab, var(--text-2) 45%, var(--bg));
  }

  .ahead {
    stroke: var(--text-2);
    stroke-width: 2;
    stroke-dasharray: 4 6;
  }

  /* Outside an era a bar is the line's own grey, so it reads as growing out of the line;
     inside one it is that era's colour, set on the bar. It grows out from the line, so it
     scales from its left end. */
  .bar {
    fill: color-mix(in oklab, var(--text-2) 45%, var(--bg));
    transform-box: fill-box;
    transform-origin: left center;
  }

  .tl-disc,
  .tl-stub,
  .tl-block {
    position: absolute;
    top: 0;
    transition-property: none;
  }

  /* Everything placed on the line travels when the rail is laid out again, so a milestone
     added or removed moves the others to their new places rather than cutting them there. */
  .is-settled .tl-disc,
  .is-settled .tl-stub,
  .is-settled .tl-block[data-landed] {
    transition: translate var(--dur-med) var(--ease-out);
  }

  /* Laid out only to be measured. */
  .tl-block.is-unplaced {
    visibility: hidden;
  }

  /* A disc is centred on its point; `translate` places the point and `scale` is the pop.
     The ring in the page colour cuts it out of the ribbon and the river behind it. */
  .tl-disc {
    left: 0;
    box-sizing: border-box;
    border-radius: 50%;
    outline: 5px solid var(--bg);
    pointer-events: none;
  }
  .tl-disc.is-past {
    width: 22px;
    height: 22px;
    margin: -11px 0 0 -11px;
    background: var(--text);
  }
  .tl-disc.is-today {
    width: 28px;
    height: 28px;
    margin: -14px 0 0 -14px;
    background: var(--bg);
    border: 6px solid var(--text);
  }
  .tl-disc.is-ahead {
    width: 18px;
    height: 18px;
    margin: -9px 0 0 -9px;
    background: var(--bg);
    border: 3px solid var(--text-2);
  }

  /* An era's name hangs off a short rule in its own colour, out from the ribbon. */
  .tl-stub {
    left: calc(var(--line-x) + var(--ribbon) / 2);
    width: calc(var(--text-x) - var(--line-x) - var(--ribbon) / 2 - 8px);
    height: 2px;
    margin-top: -1px;
  }

  .tl-block {
    left: var(--text-x);
    right: 0;
  }

  .tl-open {
    display: block;
    width: 100%;
    padding: 0;
    margin: 0;
    border: none;
    background: none;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .tl-kicker,
  .tl-era {
    display: block;
    font-family: var(--font-display);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    line-height: 1.2;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--text-2);
  }

  .tl-era {
    font-weight: var(--weight-bold);
    letter-spacing: 0.08em;
    color: var(--text);
  }
  .tl-era-kicker {
    color: var(--text-2);
  }

  .tl-era-range {
    display: block;
    margin-top: 3px;
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .tl-name {
    display: block;
    margin-top: 6px;
    font-family: var(--font-display);
    font-size: var(--text-2xl);
    font-weight: var(--weight-bold);
    line-height: 1.06;
    letter-spacing: -0.02em;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .tl-note {
    display: block;
    margin-top: var(--space-2);
    font-size: var(--text-sm);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }

  .tl-photo {
    display: block;
    max-width: 420px;
    margin-top: var(--space-3);
  }
  .tl-photo :global(.photo-thumb) {
    width: 100% !important;
    height: auto !important;
    aspect-ratio: 4 / 3;
    border-radius: var(--r-block);
  }

  .tl-here {
    margin: 0;
    font-family: var(--font-display);
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    line-height: 1;
    letter-spacing: -0.02em;
    color: var(--text);
  }
  .tl-here-day {
    margin: 6px 0 0;
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .tl-count {
    display: block;
    font-family: var(--font-display);
    font-size: var(--text-4xl);
    font-weight: var(--weight-display);
    line-height: 0.9;
    letter-spacing: var(--display-track);
    font-variant-numeric: tabular-nums;
    color: var(--role-ink);
  }
  .tl-count small {
    margin-left: 4px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    letter-spacing: 0;
  }

  .tl-ahead-name {
    display: block;
    margin-top: var(--space-2);
    font-family: var(--font-display);
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    line-height: 1.1;
    color: var(--text);
    overflow-wrap: anywhere;
  }
  .tl-ahead-day {
    display: block;
    margin-top: var(--space-1);
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .tl-provenance {
    margin: var(--space-1) 0 0;
  }
  .tl-provenance a {
    color: inherit;
    text-decoration: underline;
  }
</style>
