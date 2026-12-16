<script lang="ts">
  /* A letter can take over the screen on its unlock day, once.
     markLetterGreeted records the greeting across reloads, and the
     read set also excludes letters already opened. The way past
     leaves the letter closed. LetterCard draws it in its ready
     state and owns the unfold and the unread text boundary.

     The arrival covers the current screen without navigating.
     Its sentence sits on the field and choices below it.
     A single blind reveals the field and page from the top over
     --dur-slow. Closing reverses the blind. Reduced motion uses
     a crossfade. */
  import { onMount } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { crossfadeDuration, EASE_OUT, fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import { collapse } from '#lib/motion/reveal.ts';
  import { hostAppOverlay, lockBackground, registerOverlay } from './overlayLock';
  import { roleAttrs } from '#lib/components/kit/role.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import LetterCard from './LetterCard.svelte';
  import type { Letter } from '#lib/data/types.ts';
  import type { TransitionConfig } from 'svelte/transition';

  let {
    letter,
    today,
    onopen,
    ondone
  }: {
    letter: Letter;
    today: number;
    /** The letter was opened here. The arrival stays put while it is read -
        it is already the whole screen and the card unfolds inside it. */
    onopen: () => void;
    /** The moment is over, whichever way it ended: the way past, or the
        letter read and closed. Both count as having met it. */
    ondone: () => void;
  } = $props();

  let opened = $state(false);
  let frame: HTMLElement | null = $state(null);

  /* The screen behind shows again from the blind's first closing frame, so its
     loops play on from there rather than from the node's removal. */
  let uncoverBackground: (() => void) | null = null;

  function holdArrival(node: HTMLElement) {
    const unhost = hostAppOverlay(node);
    const release = lockBackground(node);
    uncoverBackground = release.uncover;
    return () => {
      uncoverBackground = null;
      release();
      unhost();
    };
  }

  /* The frame takes focus rather than the open control: a screen that
     arrived on its own should announce itself before it offers anything, and
     putting focus on the card would make the way past the second stop for a
     keyboard on a screen whose whole point is that neither is forced. */
  onMount(() => frame?.focus({ preventScroll: true }));

  /* Escape is deliberately not a way out. The two exits mean different
     things - one opens the letter and one does not - and a key that picks
     neither would have to pick one of them silently. */
  function blind(_node: Element): TransitionConfig {
    if (isReducedMotion()) return fadeOnly(crossfadeDuration());
    return {
      duration: motionDuration('--dur-slow'),
      easing: EASE_OUT,
      css: (t) => `clip-path: inset(0 0 ${(1 - t) * 100}% 0)`
    };
  }
</script>

<div
  class="letter-arrival"
  data-letter-arrival={letter.id}
  transition:blind
  onoutrostart={() => uncoverBackground?.()}
  {@attach holdArrival}
>
  <section
    class="letter-arrival-frame"
    bind:this={frame}
    tabindex="-1"
    role="dialog"
    aria-modal="true"
    aria-labelledby="letter-arrival-title"
    {...roleAttrs(roleAt(activeFlag.roles, 0))}
    {@attach (node) => registerOverlay(node)}
  >
    <!-- The field: the flag's own second colour from the window's top edge
         with the sentence on it. Its shape is written out here rather than
         taken from `.screen-field`, which is wired into the field-blind's
         navigation machinery this surface deliberately does not join - the
         edge never walks, because there is only ever one state to be in.
         `--field` and `--field-ink` are published on <html> by activeFlag,
         so the letter keeps the same field as the unlocked app. -->
    <div class="letter-arrival-field">
      <h1 class="letter-arrival-title" id="letter-arrival-title">{m.letters_arrival_title()}</h1>
    </div>

    <div class="letter-arrival-page">
      <LetterCard
        {letter}
        {today}
        read={false}
        open={opened}
        onopen={() => {
          opened = true;
          onopen();
        }}
        onclose={ondone}
      />

      <!-- The two ways out of the moment, and only while it is still a
           moment. The card above answers a press too, as it does in the
           list, but a screen that arrived on its own has to say what it is
           offering rather than leave it to be discovered. Once the letter is
           open the card carries its own close, which ends the moment; a
           second control down here would be the same door with the wrong
           word on it. They leave by collapsing rather than by vanishing. -->
      {#if !opened}
        <div class="letter-arrival-ways" out:collapse>
          <button
            type="button"
            class="btn btn-primary press"
            data-letter-arrival-open
            onclick={() => {
              opened = true;
              onopen();
            }}
          >
            <span>{m.letters_arrival_open()}</span>
          </button>
          <button type="button" class="btn btn-soft press" data-letter-past onclick={ondone}>
            <span>{m.not_now()}</span>
          </button>
        </div>
      {/if}
    </div>
  </section>
</div>

<style>
  .letter-arrival {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: var(--bg);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .letter-arrival-frame {
    display: flex;
    flex-direction: column;
    min-height: 100%;
    outline: none;
  }

  /* The field runs to the window's top and both side edges and is padded
     back in by the screen's own 20, so the sentence starts where the card
     under it does and sits as clear of the status bar as any other first
     line. 6px on the bottom corners only, as every field has (rule 3). */
  .letter-arrival-field {
    flex: 0 0 auto;
    padding: calc(var(--inset-top) + var(--space-6)) var(--space-5) var(--space-6);
    background: var(--field);
    color: var(--field-ink);
    border-radius: 0 0 var(--r-block) var(--r-block);
  }

  .letter-arrival-title {
    margin: 0;
    font-family: var(--font-display);
    font-size: var(--text-4xl);
    font-weight: var(--weight-display);
    letter-spacing: -0.045em;
    line-height: var(--leading-display);
  }

  /* The card sits under the field rather than centred in what is left: a
     letter arriving is the next thing after the sentence, and a gap the
     height of the window between them reads as two screens. */
  .letter-arrival-page {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding: var(--space-5) var(--space-5) calc(var(--inset-bottom) + var(--space-6));
  }

  .letter-arrival-ways {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
</style>
