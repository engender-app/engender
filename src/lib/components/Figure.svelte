<script lang="ts">
  /* A figure that moves from its old value to its new one when the stretch changes, so the
     number is never in one place for a frame and another the next. The tween runs on the
     figure's own digits, keeping its sign and decimal places; a value that is not a plain
     number (a duration, a currency) is swapped in as it is. Reduced
     motion keeps a crossfade. The first value is the screen's own arrival and is drawn as
     it is. */
  import { untrack } from 'svelte';
  import { formatPlaces } from '#lib/data/numbers.ts';
  import { EASE_OUT, EASE_OUT_CSS, NIL_OPACITY, crossfadeDuration, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';

  let { value }: { value: string } = $props();

  const PLAIN = /^([+−-]?)(\d+)(?:([.,])(\d+))?$/;
  const parse = (text: string) => {
    const hit = PLAIN.exec(text);
    if (!hit) return null;
    const [, sign, whole, mark, frac] = hit;
    const n = Number(`${whole}${frac ? '.' + frac : ''}`);
    return { signed: sign === '+' || sign === '' ? n : -n, hasSign: sign !== '', places: frac?.length ?? 0, mark: mark ?? '.' };
  };

  let shown = $state(untrack(() => value));
  let node: HTMLElement;
  let last = untrack(() => value);
  let cancel = () => {};

  $effect(() => {
    const next = value;
    if (next === last) return;
    cancel();
    const from = parse(last);
    const to = parse(next);
    last = next;
    const duration = motionDuration('--dur-slow');
    if (from && to && duration > 0) {
      const began = performance.now();
      let frame = 0;
      const step = (now: number) => {
        const t = Math.min(1, (now - began) / duration);
        const n = from.signed + (to.signed - from.signed) * EASE_OUT(t);
        /* The figure's own decimal mark picks the locale, so a tween keeps what the value printed. */
        const abs = formatPlaces(Math.abs(n), to.places, to.mark === ',' ? 'pl' : 'en');
        shown = t >= 1 ? next : `${to.hasSign ? (n >= 0 ? '+' : '−') : n < 0 ? '−' : ''}${abs}`;
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      cancel = () => cancelAnimationFrame(frame);
      return;
    }
    shown = next;
    /* A value that is not a plain number cuts, as names and durations do elsewhere;
       reduced motion keeps a crossfade on the numbers. */
    if (from && to && isReducedMotion()) {
      const fade = crossfadeDuration();
      if (fade > 0) node.animate([{ opacity: NIL_OPACITY }, { opacity: 1 }], { duration: fade, easing: EASE_OUT_CSS });
    }
  });
  $effect(() => () => cancel());
</script>

<b class="wrapped-figure-value" bind:this={node}>{shown}</b>
