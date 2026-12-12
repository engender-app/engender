<script lang="ts">
  /* The one field every typed secret goes in that is not a recovery key: an unlock or setup
     passphrase, the passphrase change, a backup password. Hidden text with an eye button at
     its end, because a mistyped passphrase at unlock counts toward the throttle and a
     mistyped backup password locks a backup nobody can open later. Showing is a tap away
     and never the resting state.

     The reveal ends with the window's visibility, not with the person's next tap: the page
     hides the text again on the way out of the app (the leave event itself, before the task
     snapshot is drawn from what the page shows) and on pagehide and blur, so nothing
     revealed sits under the leave cover, in Recents, or waiting on return. The field going
     away takes the reveal with it, since it lives here. RecoveryKeyField is the same idea
     for the recovery key, with its label row. */
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { tick } from 'svelte';
  import { m } from '$lib/paraglide/messages';
  import { crossfadeDuration } from '$lib/motion/tokens';
  import Icon from './Icon.svelte';

  let {
    value = $bindable(''),
    class: inputClass = 'input',
    ...rest
  }: HTMLInputAttributes & { value?: string } = $props();

  /** What the button says, which answers the press at once. */
  let shown = $state(false);
  /** What the field does, which follows at the bottom of its dip. */
  let masked = $state(true);
  let input: HTMLInputElement | undefined = $state();
  let toggle: HTMLButtonElement | undefined = $state();
  let toggling = false;

  /** The characters fade out and back in around the swap, so dots never become letters in
      one frame. Opacity only, through the crossfade duration, which stays a fade under
      reduced motion; the animation API rather than a CSS transition because base.css cuts
      every transition to 1ms there. The caret and selection are put back, since changing an
      input's type can move them. */
  async function toggleShown() {
    if (!input || !toggle || toggling) return;
    toggling = true;
    const field = input;
    const half = crossfadeDuration();
    shown = !shown;
    for (const face of toggle.querySelectorAll<HTMLElement>('[data-face]')) {
      const arriving = (face.dataset.face === 'hide') === shown;
      face.animate([{ opacity: arriving ? 0 : 1 }, { opacity: arriving ? 1 : 0 }], {
        duration: 2 * half,
        easing: 'ease-in-out'
      });
    }
    const { selectionStart, selectionEnd } = field;
    const out = field.animate([{ color: 'transparent' }], { duration: half, easing: 'ease-in', fill: 'forwards' });
    await out.finished.catch(() => {});
    /* A leave during the dip already hid it; do not undo that. */
    if (shown) masked = false;
    await tick();
    field.setSelectionRange(selectionStart, selectionEnd);
    field.animate([{ color: 'transparent' }, {}], { duration: half, easing: 'ease-out' });
    out.cancel();
    toggling = false;
  }

  /** Back to hidden in the same task as the event, with no animation: the window is going
      away, and the type is set on the element itself because the rendered attribute would
      only follow in a microtask. */
  function hideNow() {
    shown = false;
    masked = true;
    if (input) input.type = 'password';
  }

  $effect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hideNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', hideNow);
    window.addEventListener('blur', hideNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', hideNow);
      window.removeEventListener('blur', hideNow);
    };
  });
</script>

<div class="secret-field">
  <input
    {...rest}
    class={inputClass}
    class:secret-input={true}
    type={masked ? 'password' : 'text'}
    bind:this={input}
    bind:value
  />
  <!-- One button for both answers, its two faces stacked in one cell and crossfading, so
       nothing changes width under the finger. Pressing it leaves focus in the field when the
       field had it: somebody halfway through a passphrase should not lose the keyboard to
       check it. The name stays the same and the state is aria-pressed, so a screen reader
       says "Show what you typed, pressed" rather than a name that flips under it. -->
  <button
    class="secret-toggle"
    type="button"
    bind:this={toggle}
    aria-controls={rest.id}
    aria-pressed={shown}
    aria-label={m.secret_toggle()}
    data-secret-toggle
    data-shown={shown}
    onpointerdown={(event) => {
      if (document.activeElement === input) event.preventDefault();
    }}
    onclick={toggleShown}
  >
    <span class="secret-faces" aria-hidden="true">
      <span class="secret-face" data-face="show"><Icon name="eye" size={20} /></span>
      <span class="secret-face" data-face="hide"><Icon name="eyeOff" size={20} /></span>
    </span>
  </button>
</div>

<style>
  .secret-field { position: relative; }
  /* Room for the button, so typed characters never run under it. */
  .secret-field :global(.secret-input) { padding-inline-end: var(--touch-target); }
  .secret-toggle {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    width: var(--touch-target);
    display: grid;
    place-items: center;
    padding: 0;
    background: none;
    border: 0;
    color: var(--text-2);
    cursor: pointer;
  }
  .secret-faces { display: grid; }
  .secret-face { grid-area: 1 / 1; display: inline-flex; }
  .secret-toggle[data-shown='false'] [data-face='hide'],
  .secret-toggle[data-shown='true'] [data-face='show'] { opacity: 0; }
</style>
