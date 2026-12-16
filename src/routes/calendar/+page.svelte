<script lang="ts">
  /* Journal leads with recent entries. Earlier entries grows the read five days at a time.
     recentDayMonths puts the first month's name under the heading and inserts dividers at
     later month boundaries. Search opens from the header and contains the starred filter.

     The field carries the month label and controls. The label opens the month picker and
     slides in the direction of travel. The compact strip and expanded grid share the same
     HeatMap read and metric picker. Opening the month is local state, so Back leaves the
     door. motion/regroup.ts moves each day between its bar and cell.

     Both forms use role 0 for the date values, since every flag palette gives that role a
     colour. Day cards use the same role as Home. */
  import { flushSync, tick, untrack } from 'svelte';
  import { onNavigate } from '$app/navigation';
  import { navigating } from '$app/state';
  import { depthAfter, navigationDepth, sameUrl } from '#lib/navigation/smart-back.ts';
  import { rememberJournalVisit, restoreJournalVisit } from '#lib/navigation/journalVisit.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { fmtMonthYear } from '#lib/data/dates.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { epochDayFromCalendarDate, localDateFromEpochDay } from '#lib/data/epochDay.ts';
  import Icon from '#lib/components/Icon.svelte';
  import HeatMap from '#lib/components/HeatMap.svelte';
  import MonthJump from '#lib/components/MonthJump.svelte';
  import PresentationChipRow from '#lib/components/PresentationChipRow.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import EntryDays from '#lib/components/EntryDays.svelte';
  import EntrySelectBar from '#lib/components/EntrySelectBar.svelte';
  import { holdSelection } from '#lib/components/kit/holdSelect.svelte.ts';
  import ChartPicker from '#lib/components/kit/ChartPicker.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { liveList, liveListIn, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { useDoorActivity } from '#lib/navigation/doorActivity.svelte.ts';
  import { entryDayGroups, recentDayMonths } from '#lib/data/recentEntries.ts';
  import type { Era } from '#lib/data/types.ts';
  import { prefs, selectMetric } from '#lib/data/prefs/store.svelte.ts';
  import { withHasEntries } from '#lib/data/acknowledgements.ts';
  import {
    EASE_OUT,
    EASE_OUT_SOFT_CSS,
    crossfadeDuration,
    fadeOnly,
    isReducedMotion,
    motionDistance,
    motionDuration,
    scrollBehavior
  } from '#lib/motion/tokens.ts';
  import { fly } from 'svelte/transition';
  import { crossfade, maskHeight, resize } from '#lib/motion/reveal.ts';
  import { regroupSteps, type CellBox, type CellStep } from '#lib/motion/regroup.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { HOME_AREA_ROLE, roleAt, type Role } from '#lib/theme/roles.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import { presentationRole } from '#lib/data/vocabulary/entryPresentation.ts';

  const doorActive = useDoorActivity();
  let visit = 0;

  let visitDepth = untrack(() => navigating.type ? depthAfter(navigating.type, navigating.type === 'popstate' ? navigating.delta : undefined) : navigationDepth());
  const restored = untrack(() => restoreJournalVisit(visitDepth, navigating.type === 'popstate'));
  const now = new Date();
  let year = $state(restored?.year ?? now.getFullYear());
  let month = $state(restored?.month ?? now.getMonth());

  let monthLabel = $derived(fmtMonthYear(year, month));
  /* Every month of the showing year, for the slot's sizer: the slot is as
     tall as the tallest of them, whichever one is showing. */
  let monthSizers = $derived(Array.from({ length: 12 }, (_, i) => fmtMonthYear(year, i)));

  /* Whether this journal has anything in it at all, which decides whether the month and the
     week draw: a strip of empty bars over an empty grid is day one's placeholder, and the
     one thing that screen owes is somewhere to start.

     Determine presence from cached journal state on initial mount so hasEntries does not
     flip from false/null to true after mount, snapping month controls and heatmap into
     layout. */
  let entryCountQuery = liveQuery((j) => j.entries.countAll());
  /* The last answer lives in the encrypted acknowledgements preference now,
     not in plaintext localStorage. */
  let cachedHasEntries = $derived(prefs.acknowledgements.hasEntries);

  $effect(() => {
    if (!doorActive()) return;
    if (entryCountQuery.value != null) {
      const current = untrack(() => prefs.acknowledgements);
      const next = withHasEntries(current, entryCountQuery.value > 0);
      if (next !== current) prefs.acknowledgements = next;
    }
  });

  let hasEntries = $derived(
    entryCountQuery.value != null
      ? entryCountQuery.value > 0
      : (cachedHasEntries ?? (prefs.onboarded ? true : false))
  );

  /* Five days, not five entries: every entry of each shown day draws, so a day with more
     than one holds its own timeline rather than a bare count over a truncated one
     (recentEntries.ts). The read grows five days at a time as the end of the list nears
     the screen, the whole read regrown at the wider limit each time rather than a second
     page appended, which is what keeps the days already on screen from ever being asked
     for twice (this is still one bounded read per render). */
  const RECENT_DAYS_STEP = 5;
  let recentDaysLimit = $state(restored?.recentDaysLimit ?? RECENT_DAYS_STEP);
  /* The list follows the month field. On the current month it is the recent
     days, newest first and growing as the person scrolls; on any other month
     it is that month's days and nothing else, under the month's name. One
     read either way, so a move between months keeps the last answer up until
     the next one lands rather than dropping back to the skeleton. The list
     swaps where it stands: nothing scrolls to it. */
  let onCurrentMonth = $derived.by(() => {
    const today = localDateFromEpochDay(currentDay());
    return year === today.getFullYear() && month === today.getMonth();
  });
  let monthDays = $derived({
    from: epochDayFromCalendarDate(year, month + 1, 1)!,
    to: epochDayFromCalendarDate(month === 11 ? year + 1 : year, month === 11 ? 1 : month + 2, 1)! - 1
  });
  /** The list the field asks for: the recent days, or one month's. */
  const asked = () => (onCurrentMonth ? { key: 'recent', month: null } : { key: `${year}-${month}`, month: { year, month } });
  let listRead = liveQuery((j) => {
    const list = asked();
    const rows = onCurrentMonth ? j.entries.recentDays(recentDaysLimit) : j.entries.entriesBetween(monthDays.from, monthDays.to);
    return rows.then((rows) => ({ ...list, rows }));
  });
  let recent = liveListIn(listRead, (answer) => answer.rows);
  /* What the gate branches on. A month with nothing in it, in a journal that
     has entries, is still a list to show (one line saying so) rather than
     the gate's empty branch, which is the first-run notice: and a list, so
     the month crossfade below carries it, where the gate's two branches
     would swap in one frame. */
  let gateRead = liveListIn(listRead, (answer): unknown[] =>
    answer.key !== 'recent' && answer.rows.length === 0 && hasEntries ? [null] : answer.rows
  );
  /* Which list is up: the recent days, or one month's, as the answer on
     screen says rather than as the field asks, so a new list never first
     draws the last one's rows. It crossfades over the last in place, and the
     box travels between their heights. */
  let shownList = $derived(listRead.value ?? asked());
  let listKey = $derived(shownList.key);
  const listIn = (node: Element) => crossfade(node, undefined, { direction: 'in' });
  const listOut = (node: Element) => {
    const transition = crossfade(node);
    const style = (node as HTMLElement).style;
    style.top = '0';
    style.left = '0';
    return transition;
  };
  let dayGroups = $derived(listKey === 'recent' ? entryDayGroups(recent.rows).slice(0, recentDaysLimit) : entryDayGroups(recent.rows));
  let recentMonths = $derived(recentDayMonths(dayGroups));

  /* How many more days exist to grow into, read off the journal's own
     count of days that hold anything rather than guessed from whether the
     last read came back full - a journal whose day count happens to land
     exactly on a limit is the one case that guess gets wrong. */
  let totalDaysQuery = liveQuery((j) => j.entries.countDistinctDays());
  let moreDaysRemaining = $derived(Math.max(0, (totalDaysQuery.value ?? 0) - dayGroups.length));

  /* Earlier days arrive as the person scrolls: a scroll that brings the end of the list
     within half a screen of the bottom edge asks for the next five, one ask at a time,
     until the journal runs out. They answer within a frame, so the list never seems to
     end. Nothing loads ahead of a scroll, so arriving shows the first five days and no
     more, except where those leave the list's end on screen with nothing to scroll. The
     list's own laid-out bottom is what is measured. The gate's box reveals new days only
     as far as the screen shows and takes the rest as the page scrolls (`resize`), so
     anything under the box sits at the screen's edge whatever the list's length. */
  let listDays: HTMLElement | undefined = $state();

  /* Entries picked for the bar over the list (EntrySelectBar). Picks are for this showing of
     the list: another door, another month, or an entry that left the list ends them, and the
     door stays mounted between visits, so it is this that clears them rather than the
     screen's unmounting. */
  const held = holdSelection();
  let screenEl = $state<HTMLElement>();
  $effect(() => {
    if (!doorActive()) held.clear();
  });
  $effect(() => {
    void listKey;
    untrack(() => held.clear());
  });
  $effect(() => {
    if (recent.loading) return;
    const shown = new Set(dayGroups.flatMap((group) => group.entries.map((entry) => String(entry.id))));
    untrack(() => held.retain((id) => shown.has(id)));
  });
  let askingForDays = false;
  const growIfWithin = (reach: number) => {
    if (askingForDays || !onCurrentMonth || moreDaysRemaining === 0 || !listDays || !doorActive()) return;
    const box = listDays.getBoundingClientRect();
    if (box.height === 0 || box.bottom > reach) return;
    askingForDays = true;
    recentDaysLimit += RECENT_DAYS_STEP;
  };
  $effect(() => {
    if (!listDays) return;
    let frame = 0;
    const check = () => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), growIfWithin(innerHeight * 1.5), notePastTheTop()));
    };
    const options = { capture: true, passive: true };
    document.addEventListener('scroll', check, options);
    addEventListener('resize', check, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', check, options);
      removeEventListener('resize', check);
    };
  });
  /* An answer at the asked-for length, or the journal's end, lets go of the ask. It asks
     again only when the end is still on screen, where there is nothing to scroll that
     would ask; a kept door that comes back checks the same. */
  $effect(() => {
    if (!listDays || recent.loading || !doorActive() || !onCurrentMonth) return;
    if (dayGroups.length < recentDaysLimit && moreDaysRemaining > 0) return;
    void tick().then(() => {
      askingForDays = false;
      growIfWithin(innerHeight);
    });
  });

  /* A way back up once the second entry has gone off the top. Measured on the same scroll
     as the growth, against the top of the scroll region the list sits in, which on a
     phone is the window's top and at desktop width is not. Back at the top it focuses the
     region, because the button it was pressed on is about to leave. */
  let pastTheTop = $state(false);
  const scrollRegion = () => listDays?.closest<HTMLElement>('[data-app-scroll-region]');
  const notePastTheTop = () => {
    const second = listDays?.querySelectorAll('.kit-entry')[1];
    const region = scrollRegion();
    pastTheTop = !!second && !!region && doorActive() &&
      second.getBoundingClientRect().bottom < region.getBoundingClientRect().top;
  };
  const backToTop = () => {
    const region = scrollRegion();
    region?.scrollTo({ top: 0, behavior: scrollBehavior() });
    region?.focus({ preventScroll: true });
  };

  /* Which era each month belongs to: each era paired
     with the role it draws in, the same way role 0 is picked for the
     metric below - by position, since an era stores no colour of its own
     (ADR-0049). */
  let erasQuery = liveList((j) => j.eras.getEras());
  let eraRoles = $derived.by(() => {
    const out: { era: Era; role: Role }[] = [];
    erasQuery.rows.forEach((era, i) => {
      const role = roleAt(activeFlag.roles, i);
      if (role) out.push({ era, role });
    });
    return out;
  });

  /* The presentation chip (ADR-0048): highlights, never
     filters, so the metric shading above stays exactly what it draws
     today. HeatMap resolves the day set itself, bounded to whichever
     month is on screen; this only resolves the role, the same division of
     labour the metric's own `role` prop keeps. */
  let selectedPresentation = $state<string | null>(null);
  let highlightRole = $derived(presentationRole(selectedPresentation));
  let highlight = $derived(
    selectedPresentation && highlightRole
      ? { presentationId: selectedPresentation, role: highlightRole }
      : undefined
  );

  /* Mood plus whichever scales this install shows, which is the same list
     Home offers - the vocabulary decides what a metric can be, in one place.

     NAV-007 is the history: this screen used to send people to Home just to
     reach the same picker Settings offered in a sheet, two destinations for
     one setting, on the one screen actually showing the colours it changes.
     It became a sheet of its own, and it is the kit's picker now - the same
     control in both places that colour days. */
  let metricOptions = $derived([
    { value: 'mood', label: m.mood() },
    ...vocabulary.activeDimensions.map((d) => ({ value: d.key, label: d.name }))
  ]);

  /* Keep one clipped slot while labels slide in the direction of
     the month change. The clip hides them at the edges without
     opacity. Delay the incoming label by the entire outgoing
     duration because Svelte starts both halves of a keyed swap
     together. */
  let dir = $state(1);

  const LEAVE = () => motionDuration('--dur-fast');

  function labelIn(_node: Element) {
    if (!doorActive()) return { duration: 0 };
    if (isReducedMotion()) return fadeOnly(crossfadeDuration());
    return {
      delay: LEAVE(),
      duration: motionDuration('--dur-med'),
      easing: EASE_OUT,
      css: (_t: number, u: number) => `transform: translateY(${-dir * u * 100}%)`
    };
  }

  /* --ease-out on the way out as well as in. It was linear on the argument
     that a thing going behind a wall keeps its speed until it is gone, which
     is true of the object and wrong about the screen: over a 31px slot the
     constant-speed version reads as a jerk rather than as momentum, and the
     whole swap wants one curve rather than two. */
  function labelOut(_node: Element) {
    if (!doorActive()) return { duration: 0 };
    if (isReducedMotion()) return fadeOnly(crossfadeDuration());
    return {
      duration: LEAVE(),
      easing: EASE_OUT,
      css: (_t: number, u: number) => `transform: translateY(${dir * u * 100}%)`
    };
  }

  /* The month, open or folded to a strip. Folded is where the door opens,
     because the entries are what it is for.

     The travel is FLIP, the same arithmetic settleGrid uses on Home's tiles
     (motion/reveal.ts) and split the same way: the deltas are
     motion/regroup.ts's and node-tested, the measuring is here because it
     needs a DOM. Two forced layouts per tap, one before the state changes
     and one after `flushSync` has applied it.

     The panel's own height animates with the cells, so nothing under the
     month jumps to its new place while the days are still travelling, and it
     is clipped for exactly as long as that runs - a permanent clip would cut
     the focus ring off the chips and the grid's own today outline. */
  let monthOpen = $state(false);
  let monthBody = $state<HTMLElement | undefined>();
  let monthMotion: AbortController | undefined;
  const monthAnimations = new Set<Animation>();

  function boxesOf(attr: string): CellBox[] {
    if (!monthBody) return [];
    return [...monthBody.querySelectorAll(`[${attr}]`)].map((cell) => {
      const box = cell.getBoundingClientRect();
      return {
        key: cell.getAttribute(attr) ?? '',
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height
      };
    });
  }

  /** One element back where it was, and released. `scaled` is what tells the
      day's colour from the day's date: the swatch is a block of colour and a
      squash on the way is invisible, while a date scaled 0.17 across and 0.43
      down for a third of a second is mush. So the number travels and fades
      and never deforms - which is also why the two are measured apart. */
  function travel(box: CellStep, attr: string, duration: number, scaled: boolean) {
    const from = scaled
      ? `translate(${box.dx}px, ${box.dy}px) scale(${box.sx}, ${box.sy})`
      : `translate(${box.dx}px, ${box.dy}px)`;
    /* Origin in the keyframes rather than on the element: the cells are
       pressable and a press scales from their middle, which is not where a
       corner-anchored travel starts from. A keyframe property lasts as long
       as the animation and leaves nothing behind. */
    const el = monthBody?.querySelector<HTMLElement>(`[${attr}="${box.key}"]`);
    if (!el) return;
    /* The start written to the element as well as into the animation: a freshly made Web
       Animation paints from the frame after the one that makes it (reveal.ts's crossfade
       note), so for one frame every day sat at its new place. Opened from the strip, that
       put rows two to five under the panel's 30px clip at once, and 27 of the strip's 31
       bars vanished in the first frame. Filled forwards and cleared together, so the inline
       start never shows once the travel is over either. */
    el.style.transformOrigin = '0 0';
    el.style.transform = from;
    const run = el.animate(
      [
        { transform: from, transformOrigin: '0 0' },
        { transform: 'none', transformOrigin: '0 0' }
      ],
      { duration, easing: EASE_OUT_SOFT_CSS, fill: 'forwards' }
    );
    const settle = () => {
      monthAnimations.delete(run);
      el.style.transform = '';
      el.style.transformOrigin = '';
      run.cancel();
    };
    monthAnimations.add(run);
    run.finished.then(settle, settle);
  }

  /* Closing, the faces and dots go first. A face is laid out in its cell,
     and the frame after the tap the cell is a 7px bar scaled back up to the
     size it was, so a face still showing in it is squashed into a sliver -
     a different drawing from one frame to the next. So they
     fade where they stand, unscaled, and the days fold once they are gone.
     The key and the chips under the grid go in the same beat: the strip has
     neither, and they used to be gone in the frame of the tap while the
     panel was still its full height around the space they had left.
     Opening is the same beat the other way round: the days unfold first and
     the faces come back after (HeatMap owns that), and so do the key and the
     chips (fadeWhatSitsIn), which the panel's growing edge would otherwise
     uncover in a single frame. */
  let folding = false;

  function fadeWhatSitsIn(body: HTMLElement) {
    /* Reduced motion has no travel to wait for, and base.css clamps every CSS
       transition to 1ms, so the faces, dots, key and chips all crossfade here,
       by Web Animation, from nothing to what the stylesheet gave them. */
    const reduced = isReducedMotion();
    const arriving = [
      ...body.querySelectorAll<HTMLElement>(
        reduced ? '[data-cal-sits-out], [data-presentation-highlight-row]' : '[data-cal-key], [data-presentation-highlight-row]'
      )
    ].filter((node) => !reduced || Number(getComputedStyle(node).opacity) > 0);
    for (const node of arriving) {
      const fade = reduced
        ? node.animate([{ opacity: 0, offset: 0 }], { duration: crossfadeDuration(), easing: 'linear' })
        : node.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: motionDuration('--dur-fast'),
            delay: motionDuration('--dur-slow'),
            easing: EASE_OUT_SOFT_CSS,
            fill: 'backwards'
          });
      const settle = () => monthAnimations.delete(fade);
      monthAnimations.add(fade);
      fade.finished.then(settle, settle);
    }
  }

  function fadeWhatSitsOut(body: HTMLElement): Promise<Animation[]> {
    const shown = [
      ...body.querySelectorAll<HTMLElement>('[data-cal-sits-out], [data-presentation-highlight-row]')
    ].filter(
      (node) => Number(getComputedStyle(node).opacity) > 0
    );
    const fades = shown.map((node) =>
      node.animate([{ opacity: getComputedStyle(node).opacity }, { opacity: 0 }], {
        duration: isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-fast'),
        easing: isReducedMotion() ? 'linear' : EASE_OUT_SOFT_CSS,
        fill: 'forwards'
      })
    );
    for (const fade of fades) monthAnimations.add(fade);
    return Promise.all(fades.map((fade) => fade.finished)).then(() => fades, () => fades);
  }

  async function toggleMonth() {
    if (!doorActive()) return;
    const foldingVisit = visit;
    const body = monthBody;
    if (!body) {
      monthOpen = !monthOpen;
      return;
    }
    if (folding) return;
    let faded: Animation[] = [];
    if (monthOpen) {
      folding = true;
      faded = await fadeWhatSitsOut(body);
      // Left the screen during the fade: nothing is left to fold.
      if (!body.isConnected || !doorActive() || foldingVisit !== visit) {
        for (const fade of faded) { fade.cancel(); monthAnimations.delete(fade); }
        // A fresh visit has reset its own fold already; this one ends here.
        if (foldingVisit === visit) folding = false;
        return;
      }
      folding = false;
    }
    const swatches = boxesOf('data-cal-cell');
    const dates = boxesOf('data-cal-date');
    const from = body.getBoundingClientRect().height;
    monthOpen = !monthOpen;
    flushSync();
    // The strip holds them at 0 on its own now, with no transition to run.
    for (const fade of faded) { fade.cancel(); monthAnimations.delete(fade); }
    if (monthOpen) fadeWhatSitsIn(body);
    // Reduced motion: the layout is one step, only what sits on it crossfades.
    if (isReducedMotion()) return;
    const duration = motionDuration('--dur-slow');
    /* The panel gives or takes its own height while the cells travel inside
       it, so nothing under the month arrives at its new place in the frame
       of the tap. It is motion/reveal.ts's, beside disclose and resize,
       because animating a height is the performance contract's one named
       exception and every spend of it is tracked in that one file.

       Panel and days run on --ease-out-soft, the curve for a long travel
       setting off. On --ease-out the farthest day, 427px
       from its bar on a 390px phone, covered 19% of that, 81px, in its first
       frame: continuous, but a lurch. Soft it is 4%, 18px, and no frame
       moves it more than 46px. */
    maskHeight(body, from, duration, { signal: monthMotion?.signal, easing: EASE_OUT_SOFT_CSS });
    for (const box of regroupSteps(swatches, boxesOf('data-cal-cell'))) {
      travel(box, 'data-cal-cell', duration, true);
    }
    for (const box of regroupSteps(dates, boxesOf('data-cal-date'))) {
      travel(box, 'data-cal-date', duration, false);
    }
  }

  /* A year is twelve taps of the chevron away, which is the whole of the reason
     nobody lands on last August on purpose. The month label itself is the way in - it
     already says where you are, so it is the thing that offers to move you - and the sheet
     it opens is a year and its twelve months (MonthJump.svelte). The month transition's
     direction follows whichever moved, the year or the pick, so arriving at a picked month
     still slides the way it went. A pick closes the sheet in the same step, so the label
     slides while the sheet is on its way down. */
  let jumpOpen = $state(false);
  // Capture before a retained door deactivates. Restore before it is shown,
  // while a non-retained route restores during its initial mount above.
  onNavigate((navigation) => {
    if (sameUrl(navigation)) return;
    if (navigation.from?.url.pathname === '/calendar') {
      rememberJournalVisit(visitDepth, { year, month, recentDaysLimit });
    }
    if (navigation.to?.url.pathname !== '/calendar') return;
    visitDepth = depthAfter(navigation.type, navigation.type === 'popstate' ? navigation.delta : undefined);
    const saved = restoreJournalVisit(visitDepth, navigation.type === 'popstate');
    const current = new Date();
    year = saved?.year ?? current.getFullYear();
    month = saved?.month ?? current.getMonth();
    recentDaysLimit = saved?.recentDaysLimit ?? RECENT_DAYS_STEP;
    askingForDays = false;
  });

  $effect.pre(() => {
    if (doorActive()) {
      monthMotion = new AbortController();
      return () => {
        monthMotion?.abort();
        for (const animation of monthAnimations) animation.cancel();
        monthAnimations.clear();
      };
    }
    visit++;
    const current = new Date();
    year = current.getFullYear();
    month = current.getMonth();
    jumpOpen = false;
    monthOpen = false;
    folding = false;
    selectedPresentation = null;
    recentDaysLimit = RECENT_DAYS_STEP;
    askingForDays = false;
    dir = 1;
  });

  function move(deltaMonths: number, close: boolean) {
    const total = year * 12 + month + deltaMonths;
    const y = Math.floor(total / 12);
    const mo = ((total % 12) + 12) % 12;
    dir = total > year * 12 + month ? 1 : -1;
    year = y;
    month = mo;
    if (close) jumpOpen = false;
  }

  function jumpTo(y: number, mo: number) {
    const delta = y * 12 + mo - (year * 12 + month);
    if (delta === 0) jumpOpen = false;
    else move(delta, true);
  }
</script>

<div class="screen" bind:this={screenEl}>
  <ScreenHeader title={m.nav_calendar()} titleHidden screen="calendar">
    <!-- The month on the field, at the section-heading size and in the field's ink (rule
         7). The live region is the <h2>, which stays put, and the slot inside it is what
         changes when the label does. A keyed <h2> puts two headings in the document outline for the
         length of the swap. And it puts the live region on the element being replaced, so a
         screen reader meets a brand-new region rather than a change inside a standing one,
         which several of them announce twice. Here the region stands still and only its
         contents change, and aria-relevant defaults to additions, so the outgoing month's
         removal says nothing and the incoming month is announced once. -->
    {#snippet field()}
      <div class="cal-field">
        <h2 class="cal-month" data-cal-month aria-live="polite">
          <span class="cal-month-slot">
            <span class="cal-month-sizer" aria-hidden="true">
              {#each monthSizers as label (label)}<span>{label}</span>{/each}
            </span>
            {#key monthLabel}
              <span in:labelIn out:labelOut>
                <button class="cal-month-btn" data-cal-month-btn onclick={() => (jumpOpen = true)}>
                  {monthLabel}
                </button>
              </span>
            {/key}
          </span>
        </h2>
        <!-- On the month's own line, not in `actions`, which is the title's
             line: rule 7 puts all three of these on one line, and the title
             this door does not show is what the line above would have been
             for. One control now: starred is a filter search
             offers on its own screen, not a second door this field hosts. -->
        <a class="icon-btn press" href="/search" aria-label={m.search()}><Icon name="search" size={22} /></a>
      </div>
    {/snippet}
  </ScreenHeader>

  {#if hasEntries}
    <div class="cal-controls">
      <button class="icon-btn press" aria-label={m.prev_month()} data-cal-step="prev" onclick={() => move(-1, false)}>
        <Icon name="chevronLeft" size={22} />
      </button>
      <button class="icon-btn press" aria-label={m.next_month()} data-cal-step="next" onclick={() => move(1, false)}>
        <Icon name="chevronRight" size={22} />
      </button>
      <ChartPicker
        key="calendar-metric"
        id="calendar-metric"
        label={m.colour_days_by()}
        value={vocabulary.activeMetric}
        options={metricOptions}
        onPick={(value) => selectMetric(value === 'mood' ? null : value)}
      />
      <button
        class="btn btn-soft press cal-open"
        class:is-open={monthOpen}
        aria-expanded={monthOpen}
        aria-controls="calendar-month"
        data-cal-open
        onclick={toggleMonth}
      >
        <!-- Both words always laid out in one cell, and the one that is not
             true faded out: swapped, the label changed in one frame, and a
             keyed crossfade would size the button by whichever word was
             leaving. The hidden one is out of the name. -->
        <span class="cal-open-faces">
          <span class:is-shown={!monthOpen} aria-hidden={monthOpen}>{m.cal_open_month()}</span>
          <span class:is-shown={monthOpen} aria-hidden={!monthOpen}>{m.cal_close_month()}</span>
        </span>
        <Icon name="chevronDown" size={22} />
      </button>
    </div>

    <!-- Folded, the whole strip opens the month (release). Its days are 9x24 bars that take
         no pointer (HeatMap's own rule: a 7px bar is not a tap target), so the strip was a
         350px-wide surface a thumb could land on and nothing happened. "Show month" above
         stays the keyboard's and the screen reader's control - the strip is aria-hidden -
         and this only widens where a pointer can ask for the same thing. Open, the grid's
         own days are the targets. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="cal-month-body"
      class:is-folded={!monthOpen}
      id="calendar-month"
      data-cal-month-body
      bind:this={monthBody}
      onclick={() => {
        if (!monthOpen) void toggleMonth();
      }}
    >
      <HeatMap
        {year}
        {month}
        role={roleAt(activeFlag.roles, 0)}
        eras={eraRoles}
        {highlight}
        compact={!monthOpen}
        direction={dir}
      />
      {#if monthOpen}
        <PresentationChipRow value={selectedPresentation} onPick={(id) => (selectedPresentation = id)} />
      {/if}
    </div>
  {/if}

  <!-- What somebody came here for. Uncapped, in the shape Home draws it:
       a day is its date bar and every entry logged on it.

       The heading waits for the first entry, which is Home's own rule and
       its own citation: "a row of grey cells and a heading over an empty
       list are two more of day one's four placeholders". Day one gets the notice under the field and nothing else. -->
  {#if hasEntries}
    <!-- The sub-line's room is held from the first frame, empty until the
         read answers, so the month fading in moves nothing under it. -->
    <SectionHeading
      crossfade
      text={shownList.month ? fmtMonthYear(shownList.month.year, shownList.month.month) : m.recent_entries()}
      sub={!shownList.month && recentMonths.month ? fmtMonthYear(recentMonths.month.year, recentMonths.month.month) : ''}
    >
      {#snippet action()}
        <button
          class="btn-ghost kit-heading-action press"
          data-entry-select-start
          aria-label={m.entries_select_start_aria()}
          inert={held.active || dayGroups.length === 0}
          onclick={() => held.start(listDays, '[data-entry-card]')}
        >{m.photos_select_start()}</button>
      {/snippet}
    </SectionHeading>
  {/if}
  <div class="cal-swap">
    <ReadGate read={gateRead} variant="card" count={3}>
      {#snippet rows()}
        <div class="cal-list" use:resize>
          {#key listKey}
          <div class="cal-days" bind:this={listDays} in:listIn out:listOut>
            {#if listKey !== 'recent' && dayGroups.length === 0}
              <!-- The heading already names the month. -->
              <p class="muted" data-cal-month-empty>{m.calendar_month_empty()}</p>
            {/if}
            <EntryDays groups={dayGroups} role={roleAt(activeFlag.roles, HOME_AREA_ROLE.days)} selection={held} leadMonth={false} />
          </div>
          {/key}
        </div>
      {/snippet}
      {#snippet empty()}
        <!-- Wrapped because a transition goes on an element, not a component,
             and the empty state is the branch a first-run journal lands on -
             it owes the same crossfade the day cards get. -->
        <div>
          <Notice
            icon="book"
            key="no-entries"
            role={roleAt(activeFlag.roles, HOME_AREA_ROLE.days)}
            title={m.empty_home_title()}
            text={m.empty_home_body()}
            action={{ label: m.new_entry(), primary: true, onclick: () => (ui.chooserOpen = true) }}
          />
        </div>
      {/snippet}
    </ReadGate>
  </div>

  <!-- Last in the screen and sticky to the scroll region's bottom, so it stands over the
       column's own right edge at every width rather than the window's. -->
  <div class="cal-to-top">
    {#if pastTheTop}
      <button
        type="button"
        class="icon-btn press cal-to-top-button"
        data-cal-to-top
        aria-label={m.cal_back_to_top()}
        onclick={backToTop}
        transition:fly={{ y: motionDistance('--motion-distance-sm'), duration: motionDuration('--dur-med') }}
      >
        <Icon name="arrowUp" size={22} />
      </button>
    {/if}
  </div>

  <EntrySelectBar selection={held} scope={screenEl} />
</div>

{#if doorActive()}
<Sheet bind:open={jumpOpen} title={m.cal_jump_month()}>
  <MonthJump {year} {month} onYear={(delta) => move(delta * 12, false)} onPick={jumpTo} />
</Sheet>
{/if}

<style>
  /* The calendar's own classes, in the calendar's own file: every one of
     them has exactly this screen for a consumer, which is the rule
     scripts/check-screens-classes.mjs holds screens.css to. They were in
     that sheet from before it had a ratchet and rode its baseline; this
     ticket rewrites all of them, so it takes them with it.

     ---------- The month, on the field ---------- */

  /* The field's one line: the month, then the two controls at its end. */
  .cal-field {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .cal-field .cal-month { flex: 1; }
  /* Beside the search control the month has the app's width less 96px: 99px at 195px (200%
     zoom on a 390px phone), where "October" (109px) and "październik" (153px) were cut by
     the slot's walls and the button under them ran 2 to 46px into the search target. Where
     the longest month word would not fit beside it, the month takes the whole line and
     search moves to the line under it, at the same trailing edge. The bound is in em, the
     app's own text size, because the words grow with it and the 96px does not: 15.75em is
     252px at 100% text, where "październik" just fits beside, and 504px at 200%. Decided by
     the width and the text size, never by which month is showing, so stepping from May to
     October does not move the control. */
  @container app (max-width: 15.75em) {
    .cal-field { flex-wrap: wrap; }
    .cal-field .cal-month { flex-basis: 100%; }
    .cal-field > a { margin-left: auto; }
  }

  /* The section-heading size (rule 2), which is what rule 7 gives this door
     in place of a title: it names the month the strip under it is drawing,
     and a door shows a title at 48 or shows none. Left-aligned, because the
     chevrons that used to sit either side of it are on the control line
     now, and in the field's own ink. */
  .cal-month {
    margin: 0;
    min-width: 0;
    font-family: var(--font-display);
    font-size: var(--text-2xl);
    font-weight: var(--weight-display);
    letter-spacing: var(--display-track);
    line-height: var(--leading-display);
  }

  /* The slot the month name changes inside. One grid cell holding both labels, so the
     outgoing and the incoming month occupy the same place rather than pushing each other,
     and `overflow: hidden` is the pair of walls the effect is built on: one whose top is
     level with the text's bottom, one whose bottom is level with the text's top. The clip
     is what hides a label, which is why neither half of the transition touches opacity - a
     piece of text that dissolves while it travels reads as two effects rather than as one
     object going behind something.

     It sits inside the <h2> rather than around it, which is one change to markup - see the
     note in the markup. */
  .cal-month-slot {
    display: grid;
    overflow: hidden;
    min-width: 0;
  }
  .cal-month-slot > * { grid-area: 1 / 1; }

  /* Holds the slot at the height of the tallest month name. Where a name cannot fit the
     line ("październik" at 200% text on 195px) it breaks in two, and the slot would be a
     line taller for that month alone, moving the search control under it by a line in one
     frame when the month changes. Every name is stacked in one cell, in the button's own
     font and box, hidden and unread, so the height never depends on which month is showing. */
  .cal-month-sizer {
    display: grid;
    visibility: hidden;
    pointer-events: none;
  }
  .cal-month-sizer > span {
    grid-area: 1 / 1;
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    text-align: left;
    /* A button does not inherit the heading's tracking; the sizer has to
       break its words where the button does. */
    letter-spacing: normal;
    text-decoration: underline;
    text-underline-offset: 2px;
    text-decoration-thickness: 2px;
    overflow-wrap: anywhere;
  }

  /* The label is the affordance, so it reads as one: underlined the way the
     app's text actions are not, but only by a hair - the chevron on the
     control line already says this screen moves months, and the button only
     has to say the words are where the bigger jump lives. */
  .cal-month-btn {
    color: inherit;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    text-align: left;
    /* The one way into the jump sheet, so it answers to the app's own touch
       floor rather than to the height of 28px of ink - 29px of line box was
       what it had, and it is a control on a door. The room comes out of the
       field, which rule 7 sizes to its content; the slot's two walls move
       with it, so the label travels 48px instead of 29 on the way in and
       out. */
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    text-decoration: underline;
    /* A hair of the ink rather than the ink: at 28px in the display face,
       a full-strength rule under the words reads as a second line of the
       design rather than as an affordance, and on two lines at 320px it
       reads as three. */
    text-decoration-color: color-mix(in srgb, var(--field-ink) 50%, transparent);
    /* Inside the line box, because the slot around it is clipped to that box
       - those two walls are what the month's slide is built on (see the
       markup), and at a line-height of 1.05 an underline 5px under the
       baseline is drawn outside them and never seen. */
    text-underline-offset: 2px;
    text-decoration-thickness: 2px;
    /* The last resort, where even the whole line is narrower than one
       word ("październik" is 307px with text at 200%): broken inside the
       word rather than cut by the slot. */
    overflow-wrap: anywhere;
  }

  /* The chevron turns over rather than being swapped for a second glyph:
     one mark that changes state, which is what the state actually did. */
  .cal-open :global(.icon) {
    transition: transform var(--dur-med) var(--ease-out);
  }
  .cal-open.is-open :global(.icon) {
    transform: rotate(180deg);
  }
  .cal-open-faces {
    display: grid;
  }
  .cal-open-faces > span {
    grid-area: 1 / 1;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .cal-open-faces > .is-shown {
    opacity: 1;
  }

  /* ---------- The month's controls, and the month ---------- */

  .cal-controls {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-3) 0;
  }
  .cal-controls > button { flex: none; }
  .cal-controls :global(.kit-chart-pick) { margin-right: auto; min-width: 0; }

  @container (max-width: 480px) {
    .cal-controls { flex-wrap: wrap; }
    .cal-controls :global(.kit-chart-pick) { flex: 1; }
    .cal-open { width: 100%; }
  }

  /* The strip or the grid, and everything the grid brings with it. Its
     height is animated on the way between the two (see toggleMonth) and
     clipped only while that runs; at rest it holds nothing back, so a focus
     ring on a chip and the grid's own outline on today are not cut. */
  .cal-month-body {
    display: grid;
    gap: var(--space-3);
    margin-bottom: var(--space-5);
  }
  .cal-month-body.is-folded {
    position: relative;
    cursor: pointer;
  }
  /* The folded strip is 30px tall, and its 31 days cannot be wider than a column of it.
     What the layout does allow is height: the strip's target reaches 9px up into the gap
     under the controls and 9px down into the margin under it, so a thumb landing anywhere
     on a day is at least 48px of target. Drawn as nothing, and only while folded: open, the
     grid's own days are the targets. */
  .cal-month-body.is-folded::before {
    content: '';
    position: absolute;
    inset: calc((var(--touch-target) - 30px) / -2) 0;
  }

  /* ---------- The days ---------- */

  /* Holds a leaving list where it was while the next one fades in over it. */
  .cal-list { position: relative; }

  /* The gate's two branches in one cell, so the skeleton fading out does not
     push the days it was standing in for down the screen - Home's own
     treatment of the same gate. */
  .cal-swap { display: grid; }
  .cal-swap > * { grid-area: 1 / 1; }
  /* No gap: the room between two days is inside the upper one, so the gutter's line runs
     unbroken from day to day (kit.css). The last day takes less of it. */
  .cal-days { display: grid; align-content: start; }
  .cal-days :global(.entry-days-day:last-child) > :global(.kit-day:last-child) > :global(.kit-day-body) {
    padding-bottom: var(--space-5);
  }
  /* Takes no room: a zero-height holder stuck to the bottom of what the region shows, the
     button hung from it. The region's bottom padding is already the bar's clearance and
     sticking measures inside it, so 0 is the breath above the bar. Ink, the small-control
     treatment (rule 4), with no shadow, which the bar alone casts. */
  .screen > .cal-to-top {
    position: sticky;
    bottom: 0;
    height: 0;
    margin: 0;
    z-index: 2;
  }
  .cal-to-top-button {
    position: absolute;
    right: 0;
    bottom: 0;
    background: var(--text);
    color: var(--bg);
  }
</style>
