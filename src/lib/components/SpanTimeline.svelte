<script lang="ts">
  /* The Look back rail runs from historyStart to today and clips its full-height
     copy to the selected span. Flag colours mark eras, solid secondary ink
     marks regimen episodes, and full ink marks the span and the days that
     happened: a milestone filled, a surgery day hollow.
     During a drag, onLive updates the label. Settle to a grain or magnet and
     commit on release so readings requery once. Taps and keys animate too.
     The handle, frame and clip share --dur-med, clamped to 1ms for reduced
     motion. Save dismissal of the first-drag hint. */
  import { untrack } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { useDoorActivity } from '#lib/navigation/doorActivity.svelte.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import { localDateFromEpochDay } from '#lib/data/epochDay.ts';
  import {
    dayAtPosition,
    eraBands,
    historyKindsPresent,
    moveHandle,
    nearestHandle,
    railLegendKinds,
    railPosition,
    snapDay,
    grainAt,
    yearTicks,
    type RailBand,
    type RailDay,
    type RailDayKind,
    type RailHistoryKind,
    type RailLegendKind,
    type Span,
    type SpanHandle
  } from '#lib/data/lookBackSpan.ts';
  import { countUp } from '#lib/motion/countUp.ts';
  import { crossfadeDuration, EASE_OUT, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import type { Action } from 'svelte/action';
  import type { TransitionConfig } from 'svelte/transition';
  import type { Era } from '#lib/data/types.ts';
  import { eraBandRoles, roleAt, type Role } from '#lib/theme/roles.ts';
  import { roleAttrs } from './kit/role';
  import { clusterMarks, visibleSegment } from './spanTimelineGeometry';

  let {
    railStart,
    today,
    span,
    eras,
    /** The regimen episodes, already clamped to the rail (lookBackSpan.ts's
        `historyBands`). */
    history = [],
    /** The milestones and surgery days on the rail (lookBackSpan.ts's
        `railDays`), drawn as marks. */
    days = [],
    /** The first day the journal holds an entry for, if any: a magnet the
        handles snap to, drawn as nothing. */
    firstEntryDay = null,
    /** Whether the drag hint has already been answered on this journal. */
    hintSeen = true,
    /** The whole flag as one gradient, for the eras' legend key - the one
        kind here whose colour is plural. Without a flag, the key falls
        back to an outline with no fill. */
    flagFill = null,
    roles,
    onChange,
    onLive,
    onHintSeen
  }: {
    railStart: number;
    today: number;
    /** The settled span. The component follows it and reports back through
        `onChange`; it never owns the truth. */
    span: Span;
    eras: readonly Era[];
    history?: readonly RailBand[];
    days?: readonly RailDay[];
    firstEntryDay?: number | null;
    hintSeen?: boolean;
    flagFill?: string | null;
    roles: Role[];
    onChange: (span: Span) => void;
    onLive?: (span: Span) => void;
    onHintSeen?: () => void;
  } = $props();
  const doorActive = useDoorActivity();

  /* How close a finger has to be to an era's edge for the handle to land
     on it rather than on the grain. */
  const MAGNET_PX = 10;
  /* A name is drawn only where it fits whole, or where at least its first two
     words fit with room for the ellipsis after them: a single word cut from a
     longer name ("First…") names nothing. The lead's width is read from the
     drawn name itself, so it follows the face and the text size. */
  const ELLIPSIS_PX = 10;
  let leadWidth = $state<Record<string, number>>({});
  const splitName = (name: string) => {
    const words = name.split(/(\s+)/);
    /* The first two words and the gap between them. */
    const at = words.slice(0, 3).join('').length;
    return [name.slice(0, at), name.slice(at)];
  };
  const nameFits = (id: string, name: string, room: number) => {
    const lead = leadWidth[id];
    return lead !== undefined && room >= lead + (splitName(name)[1] ? ELLIPSIS_PX : 0);
  };

  let rail = $state<HTMLElement | undefined>();
  let railWidth = $state(0);
  $effect(() => {
    if (!rail) return;
    const el = rail;
    const measure = () => {
      if (!doorActive()) return;
      const width = el.getBoundingClientRect().width;
      if (width > 0) railWidth = width;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  /* The rail is two linear pieces (lookBackSpan.ts, `railPosition`), so a
     day in the last twelve months is worth more pixels than one before
     them, and the grain a handle moves by and the reach of a magnet are
     both asked where the finger is rather than once for the rail. Measured
     over the day before. */
  const pxPerDayAt = (day: number): number => {
    const here = Math.min(today, Math.max(railStart + 1, day));
    return Math.max(0.01, (railPosition(here, railStart, today) - railPosition(here - 1, railStart, today)) * railWidth);
  };
  const grainFor = (day: number) => grainAt(pxPerDayAt(day));
  const toleranceAt = (day: number) => MAGNET_PX / pxPerDayAt(day);

  let bands = $derived(eraBands(eras, railStart, today));
  let ticks = $derived(yearTicks(railStart, today));
  /* The years before the last twelve months share the first third of the
     rail, so a label is drawn only where it clears the one before it; the
     tick is drawn regardless, since a tick has no width to collide with. */
  const LABEL_MIN_PX = 36;
  let labelled = $derived.by(() => {
    const out = new Set<number>();
    let lastX = Infinity;
    for (const tick of [...ticks].reverse()) {
      const at = railPosition(tick.epochDay, railStart, today) * railWidth;
      if (lastX - at < LABEL_MIN_PX) continue;
      out.add(tick.year);
      lastX = at;
    }
    return out;
  });
  let magnets = $derived([
    ...bands.flatMap((band) => [band.start, band.end]),
    ...days.map((day) => day.day),
    ...(firstEntryDay === null ? [] : [firstEntryDay]),
    railStart,
    today
  ]);

  /* Which history rows this journal earns. A kind with nothing in it takes
     no row and no height. */
  let rows = $derived(historyKindsPresent(history));
  let legend = $derived(railLegendKinds(history, bands.length > 0, days));
  const hasRow = (kind: RailHistoryKind) => (rows.includes(kind) ? 1 : 0);

  /* Which stripe each era takes (theme/roles.ts's `eraBandRoles`, shared
     with MilestoneRail's own bands so the two rails agree). A black or
     white block is a block here because every band wears the 1px edge rule
     4 gives it; a flag with two or more colours never needs one. Nothing
     is skipped, since a history lane takes no band. */
  let markRole = $derived(roleAt(roles, 0));
  let bandRoles = $derived(eraBandRoles(roles));
  const bandRole = (index: number): Role | undefined =>
    bandRoles.length ? bandRoles[index % bandRoles.length] : undefined;

  const LEGEND_WORD: Record<RailLegendKind, () => string> = {
    era: () => m.eras_title(),
    regimen: () => m.regimen(),
    milestone: () => m.milestones(),
    surgery: () => m.lookback_legend_surgeries()
  };
  /* The query types a band's name nullable because some kinds have none,
     and an episode is not one - so the fallback is the kind's own word
     rather than a band with no label at all. */
  const bandName = (band: RailBand) => band.name ?? LEGEND_WORD[band.kind]();

  /* The span as the finger has it, which is the settled span whenever no
     finger holds a handle. */
  const initialSpan = () => span;
  let live = $state<Span>({ ...initialSpan() });
  let dragging = $state<SpanHandle | null>(null);
  /* Set on the first move after a handle is taken, not on the take: a tap
     on a grip is a take and a release with no move between, and it has to
     raise the rail with the transition on - the first recording showed the
     span cut to full height while the grips grew, because the take alone
     had switched the transition off. */
  let moving = $state(false);

  /* At rest the rail is low: the span is a band a little taller than the history under it
     and the handles are two short grips on the axis, suggested rather than offered. The
     first touch or focus anywhere on the rail raises it - the lifted bands, the frame, the
     era names and the full grips clip open upwards on --dur-med - and a touch or focus that
     leaves the rail lowers it again. The rail's box never changes height, so nothing under
     it moves either way. A touch on a day's notch does not raise it: the notch only names
     its day, and a rail rising under it would cover the strip the notch sits on. */
  let root = $state<HTMLElement | undefined>();
  let active = $state(false);
  const raise = (event?: Event) => {
    if (event?.target instanceof Element && event.target.closest('[data-span-mark]')) return;
    answering = false;
    if (doorActive()) active = true;
  };
  function onFocusOut(event: FocusEvent) {
    if (root && event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    active = false;
  }
  $effect(() => {
    if (!doorActive() || !active) return;
    const lower = (event: PointerEvent) => {
      if (root && event.target instanceof Node && root.contains(event.target)) return;
      /* A control that leaves the screen with the span - the way into its
         retrospective - keeps the rail raised, so the stretch the person
         chose is the last thing standing while the door goes rather than
         a thing folding away under a finger that just used it. The host marks it; the rail knows nothing about
         routes. */
      if (event.target instanceof Element && event.target.closest('[data-span-keep]')) return;
      active = false;
    };
    document.addEventListener('pointerdown', lower);
    return () => document.removeEventListener('pointerdown', lower);
  });
  /* Whether the last change to the span came from outside the rail, which
     puts the rail on the answering clock (the styles say why). A touch on
     the rail takes it back to its own. */
  let answering = $state(false);
  $effect(() => {
    const settled = span;
    if (dragging !== null) return;
    const shown = untrack(() => live);
    if (settled.start !== shown.start || settled.end !== shown.end) answering = true;
    live = { ...settled };
  });

  /* The hint goes on the first move of a handle, by finger or by key, and
     never comes back. Local as well as preferred: the preference write is a
     round trip to SQLite and the line has to leave on the frame the drag
     starts, not when the write lands. */
  let hintGone = $state(false);
  let showHint = $derived(!hintSeen && !hintGone);
  /* Latched like a reserve: once the hint's line is drawn it keeps its
     place for the visit, so the preference write that answers it (which
     flips `hintSeen`) fades the words without taking the line away. */
  let hintDrawn = $state(false);
  $effect.pre(() => {
    if (!doorActive()) { hintDrawn = false; return; }
    if (!hintSeen) hintDrawn = true;
  });
  function answerHint() {
    if (!doorActive() || hintGone || hintSeen) return;
    hintGone = true;
    onHintSeen?.();
  }

  const x = (day: number) => railPosition(day, railStart, today) * railWidth;

  let startX = $derived(x(live.start));
  let endX = $derived(x(live.end));
  /* Equal-day events still need a visible mark on the scale. Grow only the
     drawing; date values and selection ranges remain exact. */
  const segment = (from: number, to: number) =>
    visibleSegment(x(from), x(to), railWidth);
  /* The clip that lifts the span out of the history: the far edge of the
     end handle's day, so a one-day span is still a visible stretch. */
  let clipRight = $derived(Math.max(0, railWidth - Math.min(railWidth, endX + Math.max(2, pxPerDayAt(live.end)))));
  /* The grips bracket the span from outside: the start grip ends on the span's first
     pixel and the end grip starts on its last, so the selection is never under its own
     handles, and two grips can never cover each other however short the span. */
  let spanRight = $derived(railWidth - clipRight);

  /* The day under a point on the rail, to the day: what a held handle
     follows. */
  const rawDayAtClientX = (clientX: number): number => {
    const box = rail?.getBoundingClientRect();
    if (!box || box.width === 0) return today;
    return dayAtPosition((clientX - box.left) / box.width, railStart, today);
  };
  /* Where a pointed-at day lands once the finger is off it: the grain where
     it stands, or a magnet within reach. */
  const snapTo = (raw: number): number =>
    snapDay(raw, { start: railStart, today, grain: grainFor(raw), magnets, toleranceDays: toleranceAt(raw) });
  const dayAtClientX = (clientX: number): number => snapTo(rawDayAtClientX(clientX));

  const settle = (next: Span) => {
    answering = false;
    live = next;
    onLive?.(next);
  };
  /* A tap moves the span without dragging a handle. Dismiss the hint here
     too, before the handles move. */
  const commit = (next: Span) => {
    if (!doorActive()) return;
    answerHint();
    settle(next);
    onChange(next);
  };

  /* Handles: pointer capture so the drag survives leaving the rail, the
     raw day while held, and the snap plus the commit on release - in the
     same tick the drag class comes off, so the settle is the first move the
     transitions see. `touch-action: none` on the rail is what keeps the
     page from scrolling under a finger that is dragging sideways. */
  function onHandleDown(event: PointerEvent, handle: SpanHandle) {
    if (!doorActive()) return;
    const node = event.currentTarget as HTMLElement;
    node.setPointerCapture(event.pointerId);
    capture = { node, id: event.pointerId };
    /* The grips stand outside the span, so a finger on one is several pixels
       off the day it holds. Keep that distance for the whole drag, or the
       first move would jump the edge to the finger. Measured from the held
       day's own position, which reads back as that day. */
    const day = handle === 'start' ? live.start : live.end;
    const box = rail?.getBoundingClientRect();
    grab = box ? event.clientX - (box.left + x(day)) : 0;
    dragging = handle;
  }
  function onHandleMove(event: PointerEvent, handle: SpanHandle) {
    if (!doorActive() || dragging !== handle) return;
    moving = true;
    answerHint();
    settle(moveHandle(live, handle, rawDayAtClientX(event.clientX - grab)));
  }
  function onHandleUp(handle: SpanHandle) {
    if (!doorActive() || dragging !== handle) return;
    capture = undefined;
    dragging = null;
    moving = false;
    commit(moveHandle(live, handle, snapTo(handle === 'start' ? live.start : live.end)));
  }

  /* A key moves a handle by one step of the grain, ten with Shift, to the
     rail's ends with Home and End. The charts re-read a beat after the
     last key rather than on every press. */
  let keyTimer: ReturnType<typeof setTimeout> | undefined;
  let keyPending = false;
  const commitKeys = () => {
    keyPending = false;
    onChange(live);
  };
  let capture: { node: HTMLElement; id: number } | undefined;
  let grab = 0;
  /* A hidden retained door holds still: a drag or a raised rail ends and
     the rail goes back to the committed span. A key move still waiting for
     its beat is committed first, not dropped, the same as when a door that
     unmounts lets the timer fire behind it. */
  $effect.pre(() => {
    if (doorActive()) return;
    if (keyPending) {
      clearTimeout(keyTimer);
      commitKeys();
    }
    active = false;
    dragging = null;
    moving = false;
    tip = null;
    live = { ...untrack(() => span) };
    hintGone = false;
    if (capture?.node.hasPointerCapture(capture.id)) capture.node.releasePointerCapture(capture.id);
    capture = undefined;
  });
  function onHandleKey(event: KeyboardEvent, handle: SpanHandle) {
    if (!doorActive()) return;
    const current = handle === 'start' ? live.start : live.end;
    const step = grainFor(current) * (event.shiftKey ? 10 : 1);
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current - step;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current + step;
    if (event.key === 'Home') next = railStart;
    if (event.key === 'End') next = today;
    if (next === null) return;
    event.preventDefault();
    answerHint();
    settle(moveHandle(live, handle, Math.min(today, Math.max(railStart, next))));
    clearTimeout(keyTimer);
    keyPending = true;
    keyTimer = setTimeout(commitKeys, 300);
  }

  /* A tap on the rail itself brings the nearer handle to the day under
     the finger; a tap on an era or an episode selects it whole. Every one
     of these is a move the finger did not make, so every one of them
     travels. */
  function onRailClick(event: MouseEvent) {
    if (event.target !== event.currentTarget) return;
    const day = dayAtClientX(event.clientX);
    commit(moveHandle(live, nearestHandle(live, day), day));
  }
  /* A stretch on the rail - an era or an episode - sets the span to its own
     two days. One helper for both, since what a band is made of stops
     mattering the moment somebody points at it. */
  const pickStretch = (band: { start: number; end: number }) => commit({ start: band.start, end: band.end });
  const valueText = (day: number) => fmtDay(day, { day: 'numeric', month: 'long', year: 'numeric' });

  /* The days that happened, as marks. Two marks closer than MARK_GAP are one
     mark (`clusterMarks`): drawn as one block across the days it holds, and
     named together, so no mark hides another. A cluster of surgery days
     alone is hollow; any milestone in it fills it. */
  const MARK_GAP = 14;
  const MARK_SIZE = 8;
  const TARGET_REACH = 12;
  let marks = $derived.by(() => {
    if (railWidth <= 0) return [];
    const size = MARK_SIZE;
    const clusters = clusterMarks(days, (day) => x(day.day), MARK_GAP);
    return clusters.map((cluster, i) => {
      /* The target reaches half the free room to the next mark each side,
         capped, so two targets never overlap. */
      const before = i > 0 ? cluster.from - clusters[i - 1].to - size : Infinity;
      const after = i < clusters.length - 1 ? clusters[i + 1].from - cluster.to - size : Infinity;
      return {
        key: cluster.items.map((day) => day.id).join(' '),
        items: cluster.items,
        left: cluster.from - size / 2,
        width: cluster.to - cluster.from + size,
        centre: (cluster.from + cluster.to) / 2,
        reachBefore: Math.min(TARGET_REACH, Math.max(0, before / 2)),
        reachAfter: Math.min(TARGET_REACH, Math.max(0, after / 2)),
        hollow: cluster.items.every((day) => day.kind === 'surgery')
      };
    });
  });
  const DAY_WORD: Record<RailDayKind, () => string> = {
    milestone: () => m.chart_annotation_milestone(),
    surgery: () => m.chart_annotation_surgery()
  };

  /* Pointing at a mark names it; it never moves the span (a day is chosen
     from the list under the rail instead). A mouse over a mark shows the
     label while it stays; a tap holds it until the next tap anywhere else,
     or Escape. The marks are hidden from the reader because the list holds
     the same days as rows, so the label is for the eye only. */
  let tip = $state<{ key: string; held: boolean } | null>(null);
  let tipMark = $derived(tip ? (marks.find((mark) => mark.key === tip?.key) ?? null) : null);
  function hoverMark(event: PointerEvent, key: string) {
    if (event.pointerType !== 'mouse' || tip?.held) return;
    tip = { key, held: false };
  }
  function leaveMark(key: string) {
    if (tip && !tip.held && tip.key === key) tip = null;
  }
  function tapMark(key: string) {
    if (!doorActive()) return;
    tip = { key, held: true };
  }
  $effect(() => {
    if (!tip?.held) return;
    const drop = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-span-mark]')) return;
      tip = null;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') tip = null;
    };
    document.addEventListener('pointerdown', drop);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', drop);
      document.removeEventListener('keydown', escape);
    };
  });
  /* The label hangs under the rail, centred on its mark but held inside the
     column by its own measured width, with a stem that keeps pointing at the
     mark. Above the rail it had no room on a phone: two lines are about 60px
     and the field ends 38px over the rail, so it ran over the field's corner
     and, near the ends, off the column and the screen. */
  const STEM_INSET = 10;
  let tipWidth = $state(0);
  let tipLeft = $derived(tipMark ? Math.max(0, Math.min(railWidth - tipWidth, tipMark.centre - tipWidth / 2)) : 0);
  let tipStem = $derived(tipMark ? Math.max(STEM_INSET, Math.min(tipWidth - STEM_INSET, tipMark.centre - tipLeft)) : 0);
  /* The first placement is not a move: the width is read as the label mounts
     and the label is put in place before its first frame, and only after
     that frame does it take the transition that slides it from one mark to
     the next. */
  let tipPlaced = $state(false);
  const placeTip: Action<HTMLElement> = (node) => {
    tipWidth = node.offsetWidth;
    const frame = requestAnimationFrame(() => (tipPlaced = true));
    return { destroy: () => { cancelAnimationFrame(frame); tipPlaced = false; } };
  };
  /* Opens from its stem's side, as a wipe down from the rail, and closes back
     up into it. Reduced motion takes a crossfade instead, and a new mark's
     label is a new label that crossfades with the last rather than sliding. */
  function tipOpen(node: Element): TransitionConfig {
    /* By tick, not css: base.css clamps every CSS animation to 1ms under
       reduced motion, which would make this fade a cut. */
    if (isReducedMotion()) return { duration: crossfadeDuration(), tick: (t) => ((node as HTMLElement).style.opacity = String(t)) };
    return {
      duration: motionDuration('--dur-fast'),
      easing: EASE_OUT,
      css: (_t, u) => `clip-path: inset(-${STEM_INSET}px -1px calc(${u} * (100% + ${STEM_INSET}px)) -1px);`
    };
  }
  /* Reduced motion keeps a crossfade, never a cut. Every rail change - a
     rise, a lower, a span that moves - is otherwise a 1ms translate under the
     clamp, so it is drawn as a dissolve instead: a still copy of the rail as
     it was is laid over it and fades out over --dur-crossfade while the new
     state stands underneath. Taken before the DOM updates, faded by the Web
     Animations API (the clamp reaches CSS animations only), and stripped of
     everything a test or a reader could take for the real rail. A held
     finger is followed, not dissolved. */
  const COPY_DROPS = ['data-span-timeline', 'data-span-state', 'data-span-start', 'data-span-end', 'data-rail-start', 'data-span-handle', 'data-span-mark', 'data-span-tip', 'data-span-era', 'role', 'tabindex', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext', 'aria-orientation'];
  function dissolve(node: HTMLElement) {
    const copy = node.cloneNode(true) as HTMLElement;
    for (const child of [...copy.children]) if (!child.matches('.span-tl-years, .span-tl-rail')) child.remove();
    for (const el of [copy, ...copy.querySelectorAll('*')]) for (const name of COPY_DROPS) el.removeAttribute(name);
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
      position: 'absolute',
      left: `${node.offsetLeft}px`,
      top: `${node.offsetTop}px`,
      width: `${node.offsetWidth}px`,
      margin: '0',
      pointerEvents: 'none',
      zIndex: '5'
    });
    node.after(copy);
    copy
      .animate([{ opacity: 1 }, { opacity: 0 }], { duration: crossfadeDuration(), easing: 'linear', fill: 'forwards' })
      .finished.then(() => copy.remove(), () => copy.remove());
  }
  let drawn: { active: boolean; start: number; end: number } | null = null;
  $effect.pre(() => {
    const now = { active, start: live.start, end: live.end };
    const held = dragging !== null;
    const was = drawn;
    drawn = now;
    if (!was || held || !root || !isReducedMotion() || !doorActive()) return;
    if (was.active === now.active && was.start === now.start && was.end === now.end) return;
    dissolve(root);
  });

  /* The span written under the rail, in the words the range picker uses.
     Years only where they carry information: the start's when it is not
     this year, the end's when it is not this year either. */
  const dayWithYear = (day: number, year: number) =>
    fmtDay(
      day,
      localDateFromEpochDay(day).getFullYear() === year
        ? { day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' }
    );
  let spanDates = $derived(
    m.range_from_to({
      from: dayWithYear(live.start, localDateFromEpochDay(today).getFullYear()),
      to: dayWithYear(live.end, localDateFromEpochDay(today).getFullYear())
    })
  );

  /* The length counts rather than cutting, on the same rule the rest of
     this component follows: while a finger holds a handle the number is
     the day under it exactly, and every other change - a tap on a band, a
     mark, a key, the settle after a release - travels. `lastShown` mirrors
     the drawn number in a plain variable so the effect that writes it never
     reads its own state and re-runs itself, and so a count interrupted
     halfway carries on from the number on screen rather than from the one
     it was heading for. */
  const initialDays = initialSpan().end - initialSpan().start + 1;
  let shownDays = $state(initialDays);
  let lastShown = initialDays;
  $effect(() => {
    const days = live.end - live.start + 1;
    const held = dragging !== null;
    const show = (n: number) => {
      lastShown = n;
      shownDays = n;
    };
    if (!doorActive() || held) {
      show(days);
      return;
    }
    return countUp(lastShown, days, show, untrack(() => answering) ? { after: '--stagger-step' } : {});
  });
</script>

<div
  bind:this={root}
  class="span-tl"
  class:is-dragging={moving}
  class:is-active={active}
  class:is-answering={answering}
  data-span-timeline
  data-span-state={active ? 'raised' : 'rest'}
  data-rail-start={railStart}
  data-span-start={live.start}
  data-span-end={live.end}
  style:--tl-start="{startX}px"
  style:--tl-end="{spanRight}px"
  style:--tl-span-start="{startX}px"
  style:--tl-clip-right="{clipRight}px"
  style:--tl-has-regimen={hasRow('regimen')}
  style:--tl-flag={flagFill && flagFill !== 'none' ? flagFill : null}
>
  <!-- The years, as a ruler above the rail: the one label a rail of years
       is read by. On the page, small type, so they are legal anywhere. -->
  <div class="span-tl-years" aria-hidden="true">
    {#each ticks as tick (tick.year)}
      {#if labelled.has(tick.year)}
        <span class="span-tl-year" style:left="{railPosition(tick.epochDay, railStart, today) * 100}%">{tick.year}</span>
      {/if}
    {/each}
  </div>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="span-tl-rail"
    bind:this={rail}
    onclick={onRailClick}
    onpointerdowncapture={raise}
    onfocusin={raise}
    onfocusout={onFocusOut}
    {...roleAttrs(markRole)}
  >
    {#each ticks as tick (tick.year)}
      <span class="span-tl-tick" style:left="{railPosition(tick.epochDay, railStart, today) * 100}%" aria-hidden="true"></span>
    {/each}

    <!-- The whole history, low. The journal's own stretch first - from the
         first entry to today, in the page's second surface - so a rail with
         no eras still has a body, and the eras lie over it. -->
    <div class="span-tl-low" aria-hidden="true">
      {#if firstEntryDay !== null}
        {@const journal = segment(firstEntryDay, today)}
        <span class="span-tl-band span-tl-journal" style:left="{journal.left}%" style:width="{journal.width}%"></span>
      {/if}
      {#each bands as band, i (band.id)}
        {@const shape = segment(band.start, band.end)}
        <span
          class="span-tl-band"
          style:left="{shape.left}%"
          style:width="{shape.width}%"
          style:--band-edge={bandRole(i)?.edge ?? null}
          {...roleAttrs(bandRole(i))}
        ></span>
      {/each}
    </div>

    <!-- The same history at full height, clipped to the span, with the
         frame as this layer's own two edges. Drawing only: the clip would
         hide a control that stood outside the span, so the controls are
         the layer under this one. The clip is two windows moved by
         translate, each with its drawing moved back by the same amount
         (the styles say why), so the five wrappers stand at one indent. -->
    <div class="span-tl-window" aria-hidden="true">
    <div class="span-tl-window-start">
    <div class="span-tl-window-in">
    <div class="span-tl-window-end">
    <div class="span-tl-full">
      {#if firstEntryDay !== null}
        {@const journal = segment(firstEntryDay, today)}
        <span class="span-tl-band span-tl-journal" style:left="{journal.left}%" style:width="{journal.width}%"></span>
      {/if}
      {#each bands as band, i (band.id)}
        {@const shape = segment(band.start, band.end)}
        {@const left = shape.leftPx}
        {@const right = left + shape.widthPx}
        {@const shownFrom = Math.max(left, startX)}
        {@const shownTo = Math.min(right, railWidth - clipRight)}
        {@const room = shownTo - shownFrom - 16}
        {@const [lead, restOfName] = splitName(band.name)}
        <!-- The name sits at the left edge of the part of the band the clip
             shows, not of the band: a band that runs on under the start
             handle would otherwise show only the tail of its name. It
             rides the clip's edge as the span moves, on the clip's own
             transition, stopping where its lead (`nameFits`) still fits in the
             band, so a start edge sweeping past wipes band and name
             together rather than the name sliding out ahead of it. Where
             the shown part has no room for its lead it closes with the
             same wipe it opens with rather than leaving in one frame, and
             keeps at least the lead's width
             while it closes, so the words go with the wipe and not before
             it. -->
        <span
          class="span-tl-band span-tl-era"
          class:is-open-start={band.openStart}
          class:is-open-end={band.openEnd}
          style:left="{left}px"
          style:width="{right - left}px"
          style:--band-edge={bandRole(i)?.edge ?? null}
          {...roleAttrs(bandRole(i))}
        >
          <span
            class="span-tl-era-place"
            style:--name-x="min(max(0px, calc(var(--tl-span-start) - {left}px)), {Math.max(0, right - left - 16 - (leadWidth[band.id] ?? 0))}px)"
          >
            <span
              class="span-tl-era-name"
              class:is-closed={!nameFits(band.id, band.name, room)}
              style:max-width="{Math.max(0, room, leadWidth[band.id] ?? 0)}px"
            ><span class="span-tl-era-text"><span class="span-tl-era-lead" bind:offsetWidth={leadWidth[band.id]}>{lead}</span>{restOfName}</span></span>
          </span>
        </span>
      {/each}
    </div>
    </div>
    </div>
    </div>
    </div>

    <!-- The eras as targets: one transparent button per era, the rail's full height across
         the era's stretch, inside the span or out of it. Pointing anywhere in an era's
         column selects the era whole.

         This one and every other target drawn on the rail below - the regimen bands - is
         for a finger or a pointer only: out of the tab order and hidden from assistive
         tech. They cannot be 48px, and most cannot be 24: a band is 8px high. The list
         under the rail (SpanFacts) holds every one of these facts as a row at the target
         floor, with its dates written out, and sets the same span; that is the way in for
         Tab and TalkBack. The rail's own controls for them are the two handles, which are
         48px. -->
    <div class="span-tl-targets">
      {#each bands as band (band.id)}
        {@const shape = segment(band.start, band.end)}
        <button
          type="button"
          class="span-tl-era-target"
          style:left="{shape.left}%"
          style:width="{shape.width}%"
          data-span-era={band.id}
          data-no-press
          tabindex="-1"
          aria-hidden="true"
          aria-label={m.lookback_era_aria({ name: band.name })}
          onclick={() => pickStretch(band)}
        ></button>
      {/each}
    </div>

    <!-- The rest of the history, low: one lane per kind, each band its own
         control. Drawn and tapped by the same element, unlike the eras -
         nothing clips these, so the drawing can carry the target. -->
    {#each history as band (band.id)}
      {@const shape = segment(band.start, band.end)}
      <button
        type="button"
        class="span-tl-hband"
        class:is-open-start={band.openStart}
        class:is-open-end={band.openEnd}
        style:left="{shape.left}%"
        style:width="{shape.width}%"
        data-span-band={band.kind}
        data-no-press
        tabindex="-1"
        aria-hidden="true"
        aria-label={m.lookback_band_aria({
          name: bandName(band),
          from: valueText(band.start),
          to: valueText(band.end)
        })}
        onclick={() => pickStretch(band)}
      ></button>
    {/each}

    {#if marks.length}
      <!-- The days that happened, as notches on the top edge of the resting era strip. Out
           of the tab order and hidden from the reader like the bands: the list under the
           rail holds each day as a row. A tap names the mark and moves nothing. -->
      <div class="span-tl-notches">
        {#each marks as mark (mark.key)}
          <button
            type="button"
            class="span-tl-mark"
            class:is-hollow={mark.hollow}
            class:is-in={mark.centre >= startX && mark.centre <= spanRight}
            class:is-shown={tipMark?.key === mark.key}
            style:left="{mark.left - mark.reachBefore}px"
            style:width="{mark.width + mark.reachBefore + mark.reachAfter}px"
            style:--mark-in="{mark.reachBefore}px"
            style:--mark-w="{mark.width}px"
            data-span-mark={mark.key}
            data-no-press
            tabindex="-1"
            aria-hidden="true"
            onpointerenter={(event) => hoverMark(event, mark.key)}
            onpointerleave={() => leaveMark(mark.key)}
            onclick={() => tapMark(mark.key)}
          ><span class="span-tl-mark-ink"></span></button>
        {/each}
        {#key isReducedMotion() ? tipMark?.key : null}
          {#if tipMark}
            <span
              class="span-tl-tip"
              class:is-placed={tipPlaced}
              style:translate="{tipLeft}px 0"
              style:--stem-x="{tipStem}px"
              data-span-tip={tipMark.key}
              aria-hidden="true"
              bind:offsetWidth={tipWidth}
              use:placeTip
              transition:tipOpen|global
            >
              {#each tipMark.items as day (day.id)}
                <span class="span-tl-tip-row">
                  {#if day.name}<span class="span-tl-tip-name">{day.name}</span>{/if}
                  <span class="span-tl-tip-day">{DAY_WORD[day.kind]()} · {valueText(day.day)}</span>
                </span>
              {/each}
            </span>
          {/if}
        {/key}
      </div>
    {/if}

    <!-- Today, in ink, when the span stops short of it. While the end grip stands on today
         the grip is the mark, and the tick beside it read as a stray stub. -->
    <span class="span-tl-today" class:is-covered={live.end === today} aria-label={m.tl_you_are_here()} role="img"></span>

    {#each ['start', 'end'] as const as handle (handle)}
      <!-- A div with the slider role rather than a button: slider is not a role a button
           may take, and a button's own role wins in some readers. -->
      <div
        tabindex="0"
        class="span-tl-handle"
        class:is-start={handle === 'start'}
        class:is-end={handle === 'end'}
        class:is-held={dragging === handle}
        role="slider"
        data-span-handle={handle}
        data-no-press
        aria-label={handle === 'start' ? m.lookback_handle_start() : m.lookback_handle_end()}
        aria-valuemin={railStart}
        aria-valuemax={today}
        aria-valuenow={handle === 'start' ? live.start : live.end}
        aria-valuetext={valueText(handle === 'start' ? live.start : live.end)}
        aria-orientation="horizontal"
        onpointerdown={(e) => onHandleDown(e, handle)}
        onpointermove={(e) => onHandleMove(e, handle)}
        onpointerup={() => onHandleUp(handle)}
        onpointercancel={() => onHandleUp(handle)}
        onkeydown={(e) => onHandleKey(e, handle)}
      >
        <span class="span-tl-grip" aria-hidden="true"><span class="span-tl-grip-ink"><span class="span-tl-grip-seam"></span></span></span>
      </div>
    {/each}
  </div>

  <!-- Keep the reading next to the rail handles. Its dates cut in the frame the span
       changes, held or not (DIRECTION: a date cuts); the day count beside them counts. -->
  <p class="span-tl-state" data-span-state-line>
    <span class="span-tl-reading">{spanDates}{`, ${m.n_days({ count: shownDays })}`}</span>
  </p>

  <!-- The one-time hint, gone on the first move of either handle. Under the rail's own
       reading rather than on the rail (release: at rest it sat over the lanes it is about).
       In flow, and it fades where it stands rather than leaving: its line stays for the
       rest of this visit, so nothing under it moves, and the next visit never draws it. Not
       a control and not announced: the handles already carry their own names, and a slider
       that read out "drag the ends" every time it took focus would be worse than silent. -->
  {#if hintDrawn}
    <p class="span-tl-hint" class:is-hidden={!showHint} data-span-hint aria-hidden="true">
      {m.lookback_drag_hint()}
    </p>
  {/if}

  {#if legend.length}
    <ul class="span-tl-legend" data-span-legend aria-label={m.lookback_legend_group()}>
      {#each legend as kind (kind)}
        <li class="span-tl-key" data-span-key={kind}>
          <span class="span-tl-chip" data-span-chip={kind} aria-hidden="true"></span>
          {LEGEND_WORD[kind]()}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .span-tl {
    position: relative;
    /* No room kept for the handles at the rail's ends: the rail runs the
       column's full width, as the stretch switcher under it does, and a
       grip at either end stands outside it, over the screen's own margin. */
    --handle: 48px;
    --grip: 14px;
    --rail-h: 52px;
    --low-h: 8px;
    /* The regimen lane, when the journal has one: a gutter over the axis and
       the era strip kept apart by a rule. The presence flag reserves zero
       height when there is no regimen. */
    --row-regimen: 8px;
    --lane-gutter: 7px;
    --row-rule: 2px;
    --hist-h: calc(var(--tl-has-regimen, 0) * (var(--lane-gutter) + var(--row-rule) + var(--row-regimen)));
    /* What is left for the span to stand up in. */
    --span-h: calc(var(--rail-h) - var(--hist-h));
    /* How much of the lifted layer and of a grip shows at rest. A share of
       the span's own height rather than a fixed 18px, so a rail carrying
       three lanes still has a rise worth watching: 2.9 is what puts a rail
       with no history back at the 18px this shipped with. The floor is the
       history strip plus five, because the resting span is meant to read as
       "a band a little taller than the history under it" and a share of a
       27px layer is not taller than an 8px strip. */
    --rest-h: max(calc(var(--low-h) + 5px), calc(var(--span-h) / 2.9));
    /* A grip stands on the axis and reaches up to the span's top edge, so at
       rest it shows the resting span plus the lanes under it, and its top
       rises the same distance as the span's on the same curve: the two tops
       stay level through the whole rise. */
    --axis: 1px;
    --rest-grip: calc(var(--rest-h) + var(--hist-h));
    /* One clock for everything on the rail that moves. A change made on the
       rail answers at once on --dur-med. A span set from outside it - a
       preset, a row of the list - lands with the control that set it: the
       preset pill's trailing edge waits --stagger-step and runs --dur-slow
       (indicator.ts, TRAIL), and so do the rail and the day count, so the
       pill, the rail and the count finish on one frame. */
    --rail-dur: var(--dur-med);
    --rail-delay: 0ms;
    /* Where the resting era strip's top edge stands, from the rail's top: the
       line the notches sit astride. */
    --strip-top: calc(var(--rail-h) - var(--axis) - var(--hist-h) - var(--low-h));
  }

  .span-tl.is-answering {
    --rail-dur: var(--dur-slow);
    --rail-delay: var(--stagger-step);
  }

  .span-tl-years {
    position: relative;
    height: 18px;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-2);
  }

  .span-tl-year {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    font-variant-numeric: tabular-nums;
  }

  .span-tl-rail {
    position: relative;
    height: var(--rail-h);
    /* The axis: a guide in the page's second ink, not a filled track (Rule 9). */
    border-bottom: var(--axis) solid var(--text-2);
    touch-action: none;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .span-tl-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--hairline);
    pointer-events: none;
  }

  /* Both layers stop above the history lanes: a band drawn behind the span
     would be covered by it exactly where somebody is looking. */
  .span-tl-low,
  .span-tl-window {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: var(--hist-h);
    pointer-events: none;
  }

  .span-tl-low .span-tl-band {
    position: absolute;
    bottom: 0;
    height: var(--low-h);
  }

  .span-tl-band {
    display: block;
    box-sizing: border-box;
    padding: 0;
    margin: 0;
    background: var(--role-draw);
    color: var(--role-fill-ink);
    /* Every block wears an edge, so eras with similar stripes still read
       as separate bands: the stripe's own casing where its role hands one
       in (the stripe alone fell under 3:1 on a light page), the page's
       outline where the stripe already reads. Set per band rather than
       read from --role-edge, which a band whose role has no casing would
       inherit from the rail's own role. */
    border: 1px solid var(--band-edge, var(--outline));
    border-radius: 0;
    font: inherit;
  }

  /* Two translated clipping boxes reveal the lifted bands. The outer box
     moves the start and top edges, and the inner moves the end. Counter-
     translate each box's contents by the same amount on the same timing
     to keep the drawing still through reversal or retargeting. A fixed
     parent clips the result so it cannot widen the page.

     Composited translate keeps the edges moving during readings updates.
     The old clip-path stalled for 80–110ms at 6x CPU slowdown and
     caught up by 125px in one frame. */
  .span-tl-window {
    overflow: clip;
  }
  .span-tl-window-start {
    position: absolute;
    inset: 0;
    overflow: clip;
    translate: var(--tl-span-start) calc(100% - var(--rest-h));
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .span-tl-window-in {
    position: absolute;
    inset: 0;
    translate: calc(-1 * var(--tl-span-start)) calc(var(--rest-h) - 100%);
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .is-active .span-tl-window-start {
    translate: var(--tl-span-start) 0;
  }
  .is-active .span-tl-window-in {
    translate: calc(-1 * var(--tl-span-start)) 0;
  }
  .span-tl-window-end {
    position: absolute;
    inset: 0;
    overflow: clip;
    translate: calc(-1 * var(--tl-clip-right)) 0;
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .span-tl-full {
    position: absolute;
    inset: 0;
    border-top: 3px solid var(--text);
    border-bottom: 3px solid var(--text);
    translate: var(--tl-clip-right) 0;
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }

  .span-tl-full .span-tl-band {
    position: absolute;
    top: 0;
    bottom: 0;
    overflow: hidden;
    text-align: left;
  }

  /* The journal's own stretch: no stripe, since it is not one of the
     person's eras but the fact that the journal was being written; the
     page's second surface, edged like every block. */
  .span-tl-journal {
    background: var(--surface-2);
    color: var(--text);
    border-right: 0;
  }
  .span-tl-full .span-tl-journal {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  /* An open bound reaches past the rail: no edge on that side, so the band
     reads as running off rather than as ending here. */
  .span-tl-era.is-open-start { border-left: 0; }
  .span-tl-era.is-open-end { border-right: 0; }

  /* The name opens with the band rather than being revealed by it. The
     layer's own clip used to hide the names at rest, and it cannot once the
     history lanes have taken part of the rail's height: what is left for
     the span is shorter than a name is tall, so a resting rail showed the
     bottom five pixels of every era's name. So the name carries a clip of
     its own, opening upward on the same duration and curve the band's does
     - a wipe rather than a fade, which is rule 10's own answer. Drawn the
     way the window is, so it opens on the compositor with the band: the
     name's box slides up from a whole height below and its words slide
     down by the same, so only the box's top edge travels. A name with no
     room for its lead (`nameFits`) keeps that closed state, raised or not.

     Its place along the band is a wrapper of its own, so the name follows
     the clip's start edge on the clip's own transition - the window's
     translate and this one are the same value of --tl-span-start - and
     drops the transition with it under a held finger, while the wipe keeps
     its own. */
  .span-tl-era-place {
    position: absolute;
    top: 6px;
    left: 8px;
    translate: var(--name-x) 0;
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .span-tl-era-name {
    display: block;
    font-size: 0.8125rem;
    font-weight: var(--weight-bold);
    letter-spacing: 0.02em;
    line-height: 1.2;
    overflow: clip;
    translate: 0 100%;
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .span-tl-era-text {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    translate: 0 -100%;
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .span-tl-era-lead {
    display: inline-block;
  }
  .is-active .span-tl-era-name:not(.is-closed),
  .is-active .span-tl-era-name:not(.is-closed) .span-tl-era-text {
    translate: 0 0;
  }
  /* A name drawn while its band is already open - a band that mounts into a raised rail -
     had no closed state to travel from, so it was painted
     whole in one frame (span-offer-appear, 0 to 0.9 between 51 and 68ms). It opens from
     closed like one that opens with its band. */
  @starting-style {
    .is-active .span-tl-era-name {
      translate: 0 100%;
    }
    .is-active .span-tl-era-text {
      translate: 0 -100%;
    }
  }

  .span-tl-targets {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: var(--hist-h);
    pointer-events: none;
  }
  .span-tl-era-target {
    position: absolute;
    top: 0;
    bottom: 0;
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    pointer-events: auto;
    cursor: pointer;
    z-index: 1;
  }

  /* Use a 1px page-coloured edge to distinguish adjacent ink
     bands. The band itself is the pointer target. Extending it
     would overlap consecutive episodes or neighbouring lanes.
     Keep bands out of the tab order because the dated list
     provides each fact at the full target size. */
  .span-tl-hband {
    position: absolute;
    box-sizing: border-box;
    min-width: 6px;
    padding: 0;
    margin: 0;
    border: 1px solid var(--bg);
    border-radius: 0;
    cursor: pointer;
    z-index: 1;
  }
  /* The lane is the secondary ink, not the primary. Three weights on the
     rail and each says what it is: the flag is an era, full ink is the
     span's own frame, and this grey is the context under them. Drawn in
     full ink, it put the heaviest object on the rail under the one the
     rail exists to set. `--text-2` measures 4.90:1 on the page, well past
     the 3:1 a graphic owes.

     The regimen sits on the gutter and is solid: it is the stretch that
     runs, usually under everything else here, and a filled bar is what
     "this was true the whole time" looks like. */
  .span-tl-hband[data-span-band='regimen'] {
    bottom: var(--lane-gutter);
    height: var(--row-regimen);
    background: var(--text-2);
  }
  .span-tl-hband.is-open-start { border-left: 0; }
  .span-tl-hband.is-open-end { border-right: 0; }

  /* The days that happened, astride the top edge of the resting strip. Ink,
     since colour on this rail means an era: a milestone filled, a surgery
     day hollow. A bar end's 2px radius, since discs are faces. Raised, a
     notch inside the span rides up with the window, on its duration and
     curve, to sit astride the raised frame's top edge, so it never prints
     over an era's name. The button is the target: from the rail's top down
     to 12px under the strip, so a thumb that lands above a notch names it
     rather than selecting the whole era, reaching sideways as far as
     `marks` allows. The layer has no z-index of its own, which would make it
     a stacking context; the marks take 2, over the era targets, and the
     label 4, over the handles too. */
  .span-tl-notches {
    position: absolute;
    left: 0;
    right: 0;
    bottom: var(--hist-h);
    height: var(--low-h);
    pointer-events: none;
  }
  .span-tl-mark {
    position: absolute;
    top: calc(-1 * var(--strip-top));
    height: calc(var(--strip-top) + 12px);
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
    pointer-events: auto;
    z-index: 2;
  }
  .span-tl-mark-ink {
    position: absolute;
    top: calc(var(--strip-top) - 4px);
    left: var(--mark-in);
    width: var(--mark-w);
    height: 8px;
    box-sizing: border-box;
    background: var(--text);
    border: 1px solid var(--bg);
    border-radius: 2px;
    transition:
      translate var(--rail-dur) var(--ease-out) var(--rail-delay),
      scale var(--dur-fast) var(--ease-out),
      opacity var(--dur-fast) var(--ease-out);
  }
  .is-active .span-tl-mark.is-in .span-tl-mark-ink {
    translate: 0 calc(1.5px - var(--strip-top));
  }
  /* The surgery days arrive with the annotations query, which can answer
     after the rail has faded in: a notch drawn then fades in rather than
     being painted whole in one frame. */
  @starting-style {
    .span-tl-mark-ink {
      opacity: 0;
    }
  }
  .span-tl-mark.is-hollow .span-tl-mark-ink {
    background: var(--bg);
    border: 2px solid var(--text);
  }
  .span-tl-mark.is-shown .span-tl-mark-ink {
    scale: 1.3;
  }

  /* A mark's name, kind and day, under the rail. Opaque on the page's
     second surface inside a hairline, as the kit separates anything laid
     over marks: no shadow. Over everything on the rail, handles included.
     Placed by translate from the column's left edge (`tipLeft`), which
     slides it from one mark to the next once it has been placed. */
  .span-tl-tip {
    position: absolute;
    top: calc(var(--low-h) + var(--hist-h) + var(--axis) + 10px);
    left: 0;
    z-index: 4;
    display: grid;
    gap: var(--space-1);
    max-width: min(260px, 100%);
    padding: var(--space-2) var(--space-3);
    background: var(--surface-2);
    border: 1px solid var(--outline);
    border-radius: var(--r-block);
    color: var(--text);
    font-size: var(--text-sm);
    line-height: 1.35;
    white-space: nowrap;
    pointer-events: none;
    /* Only its place ever transitions: its opacity belongs to tipOpen. */
    transition: translate 0s;
  }
  .span-tl-tip.is-placed,
  .span-tl-tip.is-placed::before {
    transition: translate var(--dur-fast) var(--ease-out);
  }
  /* The stem: a square turned to a point, the label's own surface and edge,
     standing on its top edge under the mark. Placed by translate too, so
     when a label held at the column's edge points at another mark the stem
     slides there with it. */
  .span-tl-tip::before {
    content: '';
    position: absolute;
    top: -5px;
    left: -4px;
    translate: var(--stem-x) 0;
    box-sizing: border-box;
    width: 8px;
    height: 8px;
    background: var(--surface-2);
    border-top: 1px solid var(--outline);
    border-left: 1px solid var(--outline);
    rotate: 45deg;
  }
  .span-tl-tip-row {
    display: grid;
  }
  .span-tl-tip-name {
    font-weight: var(--weight-bold);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .span-tl-tip-day { color: var(--text-2); }

  /* Short, standing on the axis: a line the rail's whole height read as a
     mark of its own when the span stopped short of today (the critique's
     "detached tick"). */
  .span-tl-today {
    position: absolute;
    bottom: -4px;
    right: 0;
    width: 3px;
    height: calc(var(--low-h) + 12px);
    background: var(--text);
    pointer-events: none;
    z-index: 2;
    opacity: 1;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .span-tl-today.is-covered {
    opacity: 0;
  }

  /* The handles: a grip of ink outside each end of the span, standing on the axis, and
     the button around it is the 48px target: 6px over its own side of the span, the rest
     reaching away from it - left of the start's grip, right of the end's. Two targets meet
     only inside a span under 12px wide, between the grips, so a finger on either grip gets
     the handle it can see; and the end's, at today, keeps its centre on a 390px screen.
     Placed by transform alone, so a move is a transform and nothing else.

     The target is the button's own box rather than a pseudo element around a 14px button: a
     hit area drawn by `::before` answers a finger, but the box an accessibility service
     measures and announces is the element's, and that was 14px wide. */
  .span-tl-handle {
    position: absolute;
    top: -6px;
    bottom: -6px;
    width: var(--handle);
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    cursor: ew-resize;
    z-index: 3;
    touch-action: none;
    transition: transform var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .span-tl-handle.is-start {
    left: calc(6px - var(--handle));
    transform: translateX(var(--tl-start));
  }
  .span-tl-handle.is-end {
    left: -6px;
    transform: translateX(var(--tl-end));
  }

  /* The grip rises with the window, on the compositor the same way: its
     rounded box slides up from where only the resting part shows, and the
     ink inside slides down by the same, so the grip and the band it
     frames keep rising together through a busy main thread. It runs from
     the rail's top to the axis and no further, clear of the years above. */
  .span-tl-grip {
    position: absolute;
    top: 6px;
    bottom: 6px;
    width: var(--grip);
    border-radius: var(--r-block);
    overflow: clip;
    translate: 0 calc(100% - var(--rest-grip));
    transition:
      translate var(--rail-dur) var(--ease-out) var(--rail-delay),
      scale var(--dur-fast) var(--ease-out);
  }
  .span-tl-grip-ink {
    position: absolute;
    inset: 0;
    background: var(--text);
    border-radius: var(--r-block);
    translate: 0 calc(var(--rest-grip) - 100%);
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .is-start .span-tl-grip { left: calc(var(--handle) - 6px - var(--grip)); transform-origin: right center; }
  .is-end .span-tl-grip { left: 6px; transform-origin: left center; }
  /* Rounded only on the outer side: a rounded corner against the span's
     square end left ground showing between the span's lines and the grip. */
  .is-start .span-tl-grip,
  .is-start .span-tl-grip-ink { border-radius: var(--r-block) 0 0 var(--r-block); }
  .is-end .span-tl-grip,
  .is-end .span-tl-grip-ink { border-radius: 0 var(--r-block) var(--r-block) 0; }
  .is-active .span-tl-grip,
  .is-active .span-tl-grip-ink {
    translate: 0 0;
  }
  /* The seam cut into the grip, centred in whatever part of it shows. The ink
     stands still while the box over it rises, so the shown part's centre
     travels half as far as the box's top on the same curve: the seam rides
     there, from the resting part's middle to the full grip's. */
  .span-tl-grip-seam {
    position: absolute;
    top: calc(50% - 5px);
    left: calc(50% - 1px);
    width: 2px;
    height: 10px;
    background: var(--bg);
    translate: 0 calc((var(--rail-h) - var(--axis) - var(--rest-grip)) / 2);
    transition: translate var(--rail-dur) var(--ease-out) var(--rail-delay);
  }
  .is-active .span-tl-grip-seam {
    translate: 0 0;
  }

  /* The finger has it: no transition stands between the pointer and the
     handle, and the clip and the era names follow the same way. A held grip grows, which is
     the tier-1 response a control that cannot scale gives. */
  .is-dragging .span-tl-handle.is-held,
  .is-dragging .span-tl-window-start,
  .is-dragging .span-tl-window-in,
  .is-dragging .span-tl-window-end,
  .is-dragging .span-tl-full,
  .is-dragging .span-tl-era-place {
    transition: none;
  }
  .span-tl-handle.is-held .span-tl-grip {
    scale: 1.25 1;
  }

  /* The keyboard's ring goes round the grip, as a box of its own over the grip's place at
     full height: drawn on the grip, it sat inside the grip's clip and was never painted,
     and the grip's box travels with the rise, so a ring on it would rise from below the
     rail. Focus raises the rail, so the grip fills this box a moment later. Instant, like
     every other control's ring in the kit. The 2px between grip and ring is filled with the
     page's ground rather than left open: in dark the ring is a light pink, and across the
     light blue of an era band it measured 1.09:1, so the ground keeps it at least 6:1
     against what touches it on one side wherever it runs. */
  .span-tl-handle:focus-visible {
    outline: none;
  }
  .span-tl-handle::after {
    content: '';
    position: absolute;
    top: 4px;
    bottom: 4px;
    box-sizing: border-box;
    width: calc(var(--grip) + 4px);
    border-radius: calc(var(--r-block) + 2px);
    pointer-events: none;
  }
  .span-tl-handle.is-start::after { left: calc(var(--handle) - 6px - var(--grip) - 2px); }
  .span-tl-handle.is-end::after { left: 4px; }
  .span-tl-handle:focus-visible::after {
    border: 2px solid var(--bg);
    outline: var(--focus-ring-width) solid var(--focus-ring);
  }

  /* The one-time hint, a line of small type under the reading. */
  .span-tl-hint {
    margin: var(--space-1) 0 0;
    color: var(--text-2);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    transition: opacity var(--dur-med) var(--ease-out);
  }
  .span-tl-hint.is-hidden {
    opacity: 0;
  }

  /* The span, written once, directly under the rail. */
  .span-tl-state {
    margin: var(--space-2) 0 0;
    font-size: var(--text-sm);
    color: var(--text-2);
  }
  .span-tl-reading {
    font-variant-numeric: tabular-nums;
  }

  /* The legend: one line, wrapping where it has to, naming only the kinds
     this journal has. Small type on the page, so every chip owes its own
     edge rather than a contrast floor its fill would fail. */
  .span-tl-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 2px var(--space-3);
    margin: var(--space-1) 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-xs);
    color: var(--text-2);
  }
  .span-tl-key {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  /* Each key is drawn the way the rail draws its kind, not one swatch
     recoloured: a legend of identical chips would be a legend of a
     different rail. */
  .span-tl-chip {
    display: block;
    box-sizing: border-box;
    width: 14px;
    border: 1px solid var(--text-2);
  }
  /* The eras are the one kind whose colour is plural - they run the flag, one colour per
     era - so their key is the flag itself rather than any one stripe, which is also what
     keeps it clear of everything else here. The unlocked app always uses the flag, disguise
     or not, so the variable is set here; the outline alone is the fallback for a flag with
     no colour of its own. */
  .span-tl-chip[data-span-chip='era'] {
    height: var(--low-h);
    background: var(--tl-flag, transparent);
  }
  .span-tl-chip[data-span-chip='milestone'],
  .span-tl-chip[data-span-chip='surgery'] {
    width: 8px;
    height: 8px;
    background: var(--text);
    border-color: var(--bg);
    border-radius: 2px;
  }
  .span-tl-chip[data-span-chip='surgery'] {
    background: var(--bg);
    border: 2px solid var(--text);
  }
  .span-tl-chip[data-span-chip='regimen'] {
    height: var(--row-regimen);
    background: var(--text-2);
    border-color: var(--bg);
  }

  /* Reduced motion: the fades on the rail keep --dur-crossfade, which the
     base clamp's 1ms would otherwise turn into cuts. The notch's own lift
     and growth stay clamped; the dissolve above draws those. */
  :global(html[data-a11y-motion='reduce']) .span-tl-hint,
  :global(html[data-a11y-motion='reduce']) .span-tl-today {
    transition-duration: var(--dur-crossfade) !important;
  }
  :global(html[data-a11y-motion='reduce']) .span-tl-mark-ink {
    transition-duration: 1ms, 1ms, var(--dur-crossfade) !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .span-tl-hint,
    .span-tl-today {
      transition-duration: var(--dur-crossfade) !important;
    }
    .span-tl-mark-ink {
      transition-duration: 1ms, 1ms, var(--dur-crossfade) !important;
    }
  }
</style>
