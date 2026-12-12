<script lang="ts">
  /* Offer a recovery key at two points (ADR-0054). Onboarding lacks the
     context for someone to understand and store a separate way into the
     journal.

     device-bound follows a switch away from a secret on web. Android
     Keystore mints its own data key and cannot wrap an existing one
     (ADR-0041), so AccessModeSetup cannot make that switch.

     secret-changed follows a passphrase or PIN change. The caller checks
     that no recovery key exists. The change rewraps the same data key, so
     an existing recovery key keeps working.

     setup is setup's last screen (amending the
     "no first-setup offer" alternative in ADR-0054). A setup step carries
     no notice (DIRECTION rule 12), so it is the row alone: the journal and
     its access wrap exist by then, because the lock step makes them, and
     the row opens the same /settings/recovery-key screen, with the same
     proof and confirmation, once the caller has finished setup.

     The caller handles navigation after the offer. */
  import { focusNamedTarget } from '$lib/navigation/arrivalFocus';
  import { m } from '$lib/paraglide/messages';
  import { isNative } from '$lib/platform';
  import Notice from './kit/Notice.svelte';
  import ListCard from './kit/ListCard.svelte';
  import ListRow from './kit/ListRow.svelte';

  let {
    variant,
    onDismiss,
    onMake,
    disabled = false
  }: {
    variant: 'device-bound' | 'secret-changed' | 'setup';
    onDismiss?: () => void;
    /** Setup only: finishes setup, then opens the key screen. */
    onMake?: () => void;
    /** Setup only: while setup is writing, so a second tap has nothing to do. */
    disabled?: boolean;
  } = $props();

  let body = $derived(
    variant === 'secret-changed' ? m.rkn_offer() : isNative() ? m.rko_body_app() : m.rko_body_web()
  );
</script>

{#if variant === 'setup'}
  <div data-recovery-offer="setup">
    <ListCard role="chrome">
      <ListRow
        key="make-recovery-key"
        icon="key"
        title={m.ob_done_recovery_title()}
        subtitle={m.ob_done_recovery_sub()}
        onclick={onMake}
        {disabled}
      />
    </ListCard>
  </div>
{:else}
  <h2 class="visually-hidden" data-recovery-offer-heading {@attach focusNamedTarget}>{m.rko_title()}</h2>

  <Notice data-recovery-offer={variant} icon="key" title={m.rko_title()} text={body} />

  <ListCard role="chrome">
    <ListRow key="make-recovery-key" icon="key" title={m.rko_make()} href="/settings/recovery-key" />
  </ListCard>

  <button class="btn btn-ghost" type="button" data-skip-recovery-offer onclick={onDismiss}>
    <span>{m.not_now()}</span>
  </button>
{/if}
