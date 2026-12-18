<script lang="ts">
  /* The keypad and the dots above it, extracted from LockScreen when gave the PIN three
     jobs instead of one: choosing it in the setup module, confirming it there, and typing
     it at a gate - cold start or mid-session. Three copies of a keypad is how the two it
     replaced had already drifted once.

     Deliberately dumb. It collects digits and says when it has enough; the throttle, the
     error copy, the biometric key and what a finished PIN means all belong to whoever
     mounted it, because those differ per job while the pad itself never does.

     Its motion is the half of the system that belongs on a screen met under stress: dots
     filling as a response to a press, a shake that plays once per refusal rather than once
     per mount, and nothing that arrives or leaves. */

  import { m } from '#lib/paraglide/messages.js';
  import { PIN_LENGTH } from '#lib/crypto/params.ts';
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let {
    value = $bindable(''),
    disabled = false,
    /** Disabled for the moment it takes the owner to read what it needs (the throttle's
        stored wait) and not because anything is refused: the keys refuse input but are not
        drawn dimmed, so a gate arrives with its pad as it will stay rather than greyed
        and darkening over 8 frames. */
    loading = false,
    /** Counts refusals rather than holding a flag, so the shake plays again on the second
        wrong PIN: the row alternates between two identical keyframe sets by the count's
        parity, which restarts the animation with nothing to clear and nothing racing the
        next attempt. */
    refusals = 0,
    onComplete,
    /** Android's biometric key, where there is a prompt behind it. The pad
        leaves the slot empty rather than knowing what could fill it. */
    aux
  }: {
    value?: string;
    disabled?: boolean;
    loading?: boolean;
    refusals?: number;
    onComplete: (pin: string) => void;
    aux?: Snippet;
  } = $props();

  /* A disabled button drops the focus it holds to the body. While an attempt is judged or a
     wait runs, the pad keeps focus on itself instead (tabindex -1, so nothing tabs to it),
     and gives it back to the key it was on when the pad accepts input again, if nothing
     else has claimed it meanwhile. The keys keep the real `disabled` attribute: the pad
     refuses input while busy or waiting by it. */
  let pad = $state<HTMLElement>();
  let lastKey: HTMLElement | null = null;
  $effect.pre(() => {
    if (disabled && pad?.contains(document.activeElement) && document.activeElement !== pad) pad.focus({ preventScroll: true });
  });
  $effect(() => {
    if (disabled) return;
    const key = lastKey;
    if (key?.isConnected && (document.activeElement === pad || document.activeElement === document.body))
      key.focus({ preventScroll: true });
  });

  function press(key: string) {
    if (disabled || value.length >= PIN_LENGTH) return;
    value += key;
    if (value.length === PIN_LENGTH) onComplete(value);
  }
</script>

<span class="visually-hidden" role="status" aria-atomic="true">
  {m.pin_progress({ typed: String(value.length), total: String(PIN_LENGTH) })}
</span>

<!-- The row is one element for the life of the pad, so a wrong PIN's dots empty by the
     dots' own transition rather than being replaced by an empty row. The shake replays
     per refusal by alternating between two identically-keyed animations: changing
     `animation-name` restarts it, and nothing is torn down. -->
<div
  class="pin-dots"
  class:is-refused={refusals > 0}
  data-refusal={refusals % 2 === 1 ? 'again' : undefined}
  aria-hidden="true"
>
  {#each Array.from({ length: PIN_LENGTH }) as _, i (i)}<span
      class="pin-dot"
      class:is-filled={i < value.length}
    ></span>{/each}
</div>

<div
  class="pin-pad"
  data-pin-pad
  class:is-waiting={disabled && !loading}
  data-loading={loading || undefined}
  bind:this={pad}
  tabindex="-1"
  onfocusin={(event) => {
    if (event.target !== pad) lastKey = event.target as HTMLElement;
  }}
>
  {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as n (n)}
    <button class="pin-key" data-key={n} {disabled} onclick={() => press(n)}>{n}</button>
  {/each}
  {#if aux}{@render aux()}{:else}<span></span>{/if}
  <button class="pin-key" data-key="0" {disabled} onclick={() => press('0')}>0</button>
  <button
    class="pin-key is-ghost"
    data-backspace
    aria-label={m.pin_backspace()}
    {disabled}
    onclick={() => (value = value.slice(0, -1))}
  >
    <Icon name="backspace" size={24} />
  </button>
</div>
