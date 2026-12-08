<script lang="ts">
  /* The layout shows this gate in place of journal routes. Android
     Keystore unwraps the data key only after platform authentication
     (ADR-0018). Prompt on mount and offer a retry on cancel. Every outcome
     must supply a wayForward action so each refusal has a recovery path.
     Explain a lost key's consequence before showing that action.
     */

  import { m } from '$lib/paraglide/messages';
  import { bootState, openAndroidJournal, resetApp } from '$lib/stores/boot.svelte';
  import { prefs } from '$lib/data/prefs/store.svelte';
  import { UnlockCancelledError } from '$lib/lock/unlock-attempt';
  import { appWordmark } from '$lib/disguise/identity';
  import GateScreen from './GateScreen.svelte';
  import RecoveryKeyEntry from './RecoveryKeyEntry.svelte';
  import { recoveryKeyPresence, refreshRecoveryKeyPresence } from '$lib/data/recoveryKeyPresence.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import { disclose } from '$lib/motion/reveal';
  import { tweenHeight } from '$lib/motion/textHeight';
  import { lineIn, lineOut } from '$lib/motion/statusLine';
  import { discloseOrFade } from '$lib/motion/gateSlot';
  import SwapLabel from './SwapLabel.svelte';
  import { splashGone } from '$lib/splash';

  let busy = $state(false);
  let resetOpen = $state(false);
  let resetting = $state(false);
  let resetError = $state('');
  /* A failure belongs to the attempt it reports. Kept while the sheet is
     open, so a second failed press does not blink it out and back; let go
     once the sheet closes, so reopening starts clean. */
  $effect(() => {
    if (!resetOpen) resetError = '';
  });
  /* Read once on mount, like the web gate's (ADR-0054). It matters more here: the
     invalidated screen below is the state JournalKeystore.java calls the cliff, and a
     recovery key is the one thing that gets a journal back off it. */
  refreshRecoveryKeyPresence();
  let usingRecoveryKey = $state(false);
  /* "There is no way to bring it back" is true of the Keystore alias and
     false about the journal once a recovery key exists, and this screen is
     the one that says it hardest. One body per state. */
  let invalidatedBody = $derived(
    recoveryKeyPresence.exists ? m.ak_invalidated_body_recoverable() : m.ak_invalidated_body()
  );

  let refusal = $derived(bootState.androidKey?.kind === 'refused' ? bootState.androidKey.authentication : null);
  let invalidated = $derived(bootState.androidKey?.kind === 'invalidated');

  /** Whether a prompt has been shown on this gate, by the button or by the
      mount below. A cancel is an answer, so the mount does not fire again
      over it. */
  let fired = false;
  /** The mount's prompt is queued behind the splash; once only. */
  let armed = false;

  async function authenticate(deviceCredential: boolean) {
    if (busy) return;
    busy = true;
    fired = true;
    try {
      await openAndroidJournal({
        title: m.ak_prompt_title(),
        cancel: m.ak_prompt_cancel(),
        deviceCredential
      });
    } catch (error) {
      if (!(error instanceof UnlockCancelledError)) throw error;
    } finally {
      busy = false;
    }
  }

  /* Once only, and guarded by a plain variable rather than by reading
     `busy`: an effect that reads what it writes re-runs itself until Svelte
     gives up, which is a mistake this codebase has already made once
     (boot.svelte.ts).

     But only on a path the platform can honor. The two
     states below are recovery states - the cliff and a device with no
     screen lock to bind a key to - and on either, firing the prompt can
     only cover the one screen that says what to do. Returning without
     marking `fired` is what repairs the miss: once a screen lock exists,
     Check again is the prompt, and nothing fires on top of it. */
  $effect(() => {
    if (fired) return;
    if (invalidated) return;
    if (refusal?.wayForward === 'setDeviceLock') return;
    /* Not before the first frame has gone: the prompt opened over the mark with this gate
       not yet drawn, so the first thing anyone saw of the gate was after they cancelled. */
    if (armed) return;
    armed = true;
    void splashGone().then(() => { if (!fired) void authenticate(false); });
  });

  let explanation = $derived(
    refusal === null
      ? m.unlock_confirm_body()
      : refusal.outcome === 'cancelled'
        ? m.ak_cancelled()
        : refusal.outcome === 'lockedOut'
          ? m.ak_locked_out()
          : refusal.outcome === 'unavailable'
            ? m.ak_unavailable({ appName: appWordmark(prefs.disguise, m.app_name(), m.disguise_name()) })
            : refusal.outcome === 'unenrolled'
              ? m.ak_unenrolled()
              : refusal.outcome === 'biometricsChanged'
                ? m.ak_biometrics_changed()
                : m.ak_failed()
  );

  async function confirmReset() {
    resetting = true;
    try {
      await resetApp();
    } catch (e) {
      console.error('the app reset failed', e);
      resetting = false;
      resetError = m.reset_failed();
    }
  }
</script>

{#if usingRecoveryKey}
  <RecoveryKeyEntry onBack={() => (usingRecoveryKey = false)} />
{:else if invalidated}
  <!-- The state JournalKeystore.java calls the cliff: the platform destroyed
       the key when the screen lock came off, and this file has nothing left
       to give. Until ADR-0054 that made it the one state with no way back
       into the journal, and the screen offered a reset and nothing else.
       A recovery key is a different file that no alias is involved in, so
       where one exists the way back goes first and the reset stops being the
       only thing on offer. -->
  <GateScreen title={m.ak_invalidated_title()}>
    <!-- Held back until the answer is in, for the reason
         DeviceBoundRecovery states: this body is the harder of the two to
         be wrong about, since it tells somebody their journal is gone. -->
    {#if recoveryKeyPresence.known}
      <p class="gate-body" data-key-invalidated>{invalidatedBody}</p>
    {/if}
    {#if recoveryKeyPresence.exists}
      <div class="gate-actions">
        <button class="btn btn-primary" data-use-recovery-key onclick={() => (usingRecoveryKey = true)}>
          <span>{m.rke_open()}</span>
        </button>
      </div>
    {/if}
    <div class="gate-actions">
      <button class="btn btn-danger" data-open-reset onclick={() => (resetOpen = true)}>
        <span>{m.reset_confirm()}</span>
      </button>
    </div>
  </GateScreen>
{:else if refusal?.wayForward === 'setDeviceLock'}
  <!-- No screen lock at all, so there is nothing for Keystore to bind a key
       to. The only screen here that asks for something outside the app, and
       the only one whose action is "look again". -->
  <GateScreen title={m.ak_no_lock_title()}>
    <p class="gate-body" data-needs-device-lock>{m.ak_no_lock_body()}</p>
    <div class="gate-actions">
      <button class="btn btn-primary" data-check-again disabled={busy} onclick={() => authenticate(false)}>
        <span>{busy ? m.ak_unlocking() : m.ak_check_again()}</span>
      </button>
    </div>
  </GateScreen>
{:else}
  <!-- The wordmark, not a greeting and not an instruction: this screen
       renders before the journal the name lives in can be read, and what to
       do is on the line under it. GateScreen.svelte argues the rest. -->
  <GateScreen title={appWordmark(prefs.disguise, m.app_name(), m.disguise_name())} unlock>
    <!-- Polite rather than an alert: the prompt is Android's own dialog and
         takes the focus, so this line is what is waiting underneath when it
         goes, not something that interrupts. -->
    <p class="gate-body key-status" aria-live="polite" data-key-status use:tweenHeight={explanation}>
      {#key explanation}<span in:lineIn out:lineOut>{explanation}</span>{/key}
    </p>

    <div class="gate-actions device-actions">
      {#if refusal === null || refusal.wayForward === 'retry'}
        <!-- aria-disabled rather than disabled while Android's own prompt is up: the
             prompt covers the gate and takes the input, and a disabled button greyed out
             under it as the prompt opened and closed, so the gate changed state in the
             frames either side of it. A press while busy does nothing (authenticate). -->
        <button class="btn btn-primary" data-key-retry aria-disabled={busy} onclick={() => authenticate(false)}>
          <SwapLabel text={busy ? m.ak_unlocking() : m.ak_unlock_action()} />
        </button>
      {/if}
      {#if refusal !== null}
        <!-- Offered after every refusal, not only after the ones whose way
             forward names it: a sensor that just said no is a reason to
             reach for the device credential whatever the reason was, and
             this is the button that is never wrong to have. -->
        <div class="device-credential-slot" transition:discloseOrFade>
          <button
            class="btn"
            class:btn-primary={refusal.wayForward === 'deviceCredential'}
            class:btn-soft={refusal.wayForward !== 'deviceCredential'}
            data-key-device-credential
            aria-disabled={busy}
            onclick={() => authenticate(true)}
          >
            <span>{m.ak_use_device_lock()}</span>
          </button>
        </div>
      {/if}
    </div>

    {#snippet ways()}
      {#if recoveryKeyPresence.exists}
        <button class="btn btn-ghost" data-use-recovery-key onclick={() => (usingRecoveryKey = true)}>
          <span>{m.rke_open()}</span>
        </button>
      {/if}
      <button class="btn btn-ghost" data-forgot-key onclick={() => (resetOpen = true)}>
        <span>{m.ak_forgot()}</span>
      </button>
    {/snippet}
  </GateScreen>
{/if}

<Sheet bind:open={resetOpen} title={m.ak_forgot()}>
  <h3>{m.ak_forgot()}</h3>
  <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
    <Icon name="alert" size={20} />
    <div class="notice-body">
      <span class="notice-title">{m.pp_forgot_no_recovery()}</span>
      {m.ak_forgot_gate_note()}
    </div>
  </div>
  <p class="ob-text">{m.reset_offer_archive_password()}</p>
  {#if resetError}
    <!-- In the sheet, which stays open: the sheet is where the button was
         pressed, and closing it on a failure left the gate looking as if
         nothing had happened. -->
    <p class="reset-failed small" role="alert" data-reset-failed transition:disclose>{resetError}</p>
  {/if}
  <div class="stack-3" style="margin-top:var(--space-4)">
    <button class="btn btn-danger" data-confirm-reset disabled={resetting} onclick={confirmReset}>
      <span>{resetting ? m.reset_running() : m.reset_confirm()}</span>
    </button>
    <button class="btn btn-ghost" disabled={resetting} onclick={() => (resetOpen = false)}>
      <span>{m.reset_keep_trying()}</span>
    </button>
  </div>
</Sheet>

<style>
  /* The sentence's words crossfade in one grid cell; tweenHeight carries the height. */
  .key-status { display: grid; }
  .key-status > span { grid-area: 1 / 1; }
  .device-actions { gap: 0; }
  .device-credential-slot { padding-top: var(--space-2); }
  .device-credential-slot > :global(.btn) { width: 100%; }
</style>
