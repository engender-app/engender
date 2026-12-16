<script lang="ts">
  import { appWordmark } from '#lib/disguise/identity.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { resetApp } from '#lib/stores/boot.svelte.ts';
  import GateScreen from './GateScreen.svelte';
  import RecoveryKeyEntry from './RecoveryKeyEntry.svelte';
  import { recoveryKeyPresence, refreshRecoveryKeyPresence } from '#lib/data/recoveryKeyPresence.svelte.ts';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import { disclose } from '#lib/motion/reveal.ts';

  let { missingAccess = false }: { missingAccess?: boolean } = $props();

  let resetOpen = $state(false);
  let restoringArchive = $state(false);
  let resetting = $state(false);
  let resetError = $state('');
  /* A failure belongs to the attempt it reports. Kept while the sheet is
     open, so a second failed press does not blink it out and back; let go
     once the sheet closes, so reopening starts clean. */
  $effect(() => {
    if (!resetOpen) resetError = '';
  });
  refreshRecoveryKeyPresence();
  let usingRecoveryKey = $state(false);
  let body = $derived(missingAccess ? (recoveryKeyPresence.exists ? m.dbr_missing_recoverable() : m.dbr_missing_body()) : recoveryKeyPresence.exists ? m.dbr_body_recoverable({ appName: appWordmark(prefs.disguise, m.app_name(), m.disguise_name()) }) : m.dbr_body({ appName: appWordmark(prefs.disguise, m.app_name(), m.disguise_name()) }));

  async function confirmReset() {
    if (resetting) return;
    resetting = true;
    try {
      await resetApp(restoringArchive ? 'restore' : 'welcome');
    } catch (error) {
      console.error('the app reset failed', error);
      resetting = false;
      resetError = m.reset_failed();
    }
  }
</script>

{#if usingRecoveryKey}
  <RecoveryKeyEntry onBack={() => (usingRecoveryKey = false)} />
{:else}
<GateScreen title={missingAccess ? m.dbr_missing_title() : m.dbr_title()}>
  <!-- Give each state its own body. Match its recovery claim to the action
       the button offers. -->
  <!-- Wait for the recovery key lookup before saying whether this copy can
       be reopened. Show only the title while the answer is pending. -->
  {#if recoveryKeyPresence.known}
  <p class="gate-body" data-device-bound-recovery>{body}</p>
  {#if recoveryKeyPresence.exists}
    <div class="gate-actions">
      <button class="btn btn-primary" data-use-recovery-key onclick={() => (usingRecoveryKey = true)}>
        <span>{m.rke_open()}</span>
      </button>
    </div>
  {:else}
    <p class="gate-body" data-device-recovery-none>
      {m.dbr_recovery_none()}
    </p>
  {/if}
  {/if}
  <p class="gate-body" data-device-archive-help>{m.dbr_archive_body()}</p>
  <div class="gate-actions">
    <button
      class={recoveryKeyPresence.exists ? 'btn btn-soft' : 'btn btn-primary'}
      data-open-archive-recovery
      onclick={() => { restoringArchive = true; resetOpen = true; }}
    >
      <span>{m.dbr_archive_open()}</span>
    </button>
    <button class="btn btn-ghost" data-open-device-reset onclick={() => { restoringArchive = false; resetOpen = true; }}>
      <span>{m.dbr_open_reset()}</span>
    </button>
  </div>
</GateScreen>
{/if}

<Sheet bind:open={resetOpen} title={restoringArchive ? m.dbr_archive_open() : m.dbr_open_reset()} onRequestClose={() => { if (!resetting) resetOpen = false; }}>
  <h3>{restoringArchive ? m.dbr_archive_open() : m.dbr_open_reset()}</h3>
  <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
    <Icon name="alert" size={20} />
    <div class="notice-body">
      <span class="notice-title">{restoringArchive ? m.dbr_open_reset() : recoveryKeyPresence.exists ? m.dbr_recovery_offer() : m.pp_forgot_no_recovery()}</span>
      {restoringArchive ? m.dbr_archive_replace_body() : body}
    </div>
  </div>
  {#if !restoringArchive}
    <p class="ob-text">{m.reset_offer_archive_password()}</p>
  {/if}
  {#if resetError}
    <!-- In the sheet, which stays open: the sheet is where the button was
         pressed, and closing it on a failure left the gate looking as if
         nothing had happened. -->
    <p class="reset-failed small" role="alert" data-reset-failed transition:disclose>{resetError}</p>
  {/if}
  <div class="stack-3" style="margin-top:var(--space-4)">
    <button class="btn btn-danger" data-confirm-device-reset data-confirm-archive-reset={restoringArchive || undefined} disabled={resetting} onclick={confirmReset}>
      <span>{resetting ? m.reset_running() : restoringArchive ? m.dbr_archive_confirm() : m.reset_confirm()}</span>
    </button>
    <button class="btn btn-ghost" disabled={resetting} onclick={() => (resetOpen = false)}>
      <span>{m.reset_keep_trying()}</span>
    </button>
  </div>
</Sheet>