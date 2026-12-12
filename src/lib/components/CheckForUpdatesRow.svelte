<script lang="ts">
  /* About's "Check for updates", on the web only. It asks the origin whether a newer release
     exists through the same call the rollback-refusal screen makes (pwa/register.ts), so it
     reaches no endpoint the app does not already reach, and it answers either way: the
     release is there and the app can switch to it (the words and the action of the update
     notice, which sits behind this sheet), or it is not.

     Nothing is drawn on Android: a new release arrives there as an APK, so there is nothing
     to ask. The row's absence is the platform's, not a flag set here (isNative reads the
     shell the page runs in). */
  import { m } from '$lib/paraglide/messages';
  import { isNative } from '$lib/platform';
  import { checkForNewerRelease } from '$lib/pwa/register';
  import { applyUpdate } from '$lib/pwa/update';
  import ListCard from '$lib/components/kit/ListCard.svelte';
  import ListRow from '$lib/components/kit/ListRow.svelte';
  import Notice from '$lib/components/kit/Notice.svelte';
  import Icon from '$lib/components/Icon.svelte';

  const MIN_LOOK_MS = 500;
  let looking = $state(false);
  let applying = $state(false);
  /* What the last look found. Cleared when a look starts, so asking again with the same
     answer closes the line and opens it again rather than leaving the screen unchanged. */
  let result = $state<'current' | 'ready' | 'failed' | null>(null);

  async function look() {
    if (looking) return;
    looking = true;
    result = null;
    try {
      /* Held for half a second at least, so a check that answers at once still shows that it
         looked, and asking twice with the same answer is not a screen that never changed. */
      const [found] = await Promise.all([checkForNewerRelease(), new Promise((done) => setTimeout(done, MIN_LOOK_MS))]);
      result = found ? 'ready' : 'current';
    } catch (error) {
      console.error('could not look for a newer release', error);
      result = 'failed';
    }
    looking = false;
  }

  async function apply() {
    if (applying) return;
    applying = true;
    if (!(await applyUpdate())) applying = false;
  }
</script>

{#if !isNative()}
  <ListCard role="chrome">
    <ListRow
      key="about-check-updates"
      icon="download"
      title={looking ? m.settings_check_updates_busy() : m.settings_check_updates()}
      fadeSwap
      chevron={false}
      onclick={look}
      aria-disabled={looking}
      data-check-updates
    >
      {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
    </ListRow>
  </ListCard>
  <div role="status" style="display: contents">
    {#if result === 'current'}
      <Notice icon="check" data-update-result="current" title={m.settings_update_current()} />
    {:else if result === 'failed'}
      <Notice icon="alert" data-update-result="failed" text={m.settings_update_failed()} />
    {:else if result === 'ready'}
      <Notice
        icon="download"
        data-update-result="ready"
        title={m.update_ready_title()}
        text={m.update_ready_body()}
        action={{ label: m.update_apply(), onclick: apply }}
      />
    {/if}
  </div>
{/if}
