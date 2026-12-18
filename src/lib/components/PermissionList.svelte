<script lang="ts">
  /* Setup and Settings share the same permission list. Each host
     supplies its own heading. This component
     reads device permission state. PermissionRow renders it with
     the token-based layout, a reason line and trailing control. */
  import { m } from '#lib/paraglide/messages.js';
  import { attempt } from '#lib/stores/attempt.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { isNative, platform as currentPlatform } from '#lib/platform.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import PermissionRow from '#lib/components/PermissionRow.svelte';
  import {
    NOTHING_GRANTED,
    ambientRows,
    grantRows,
    type AmbientKey,
    type GrantKey,
    type GrantStates
  } from '#lib/permissions/catalogue.ts';
  import { openSystemSettings, readGrantStates, requestGrant } from '#lib/permissions/grant.ts';
  import { watchStatus } from '#lib/permissions/watchStatus.ts';

  /* Setup draws the asks and nothing else: the rows explaining the print dialog, the file
     picker and the clipboard are about how the app works, which a person setting it up has
     not asked, and they stay on /settings/permissions. Android keeps its closer there too,
     because "no internet permission" is the claim this step makes; the web's closer is an
     explanation, and goes. */
  let { asksOnly = false }: { asksOnly?: boolean } = $props();

  let platform = $derived(currentPlatform());

  let states = $state<GrantStates>({ ...NOTHING_GRANTED });

  /* What has already been put in front of the person in this visit. A row
     offers the real dialog until it has been shown once; after that the
     button is the way into system settings, because a second press of a
     prompt Android has stopped showing does nothing at all. Held here rather
     than stored: it is about this visit to the list, not about the install. */
  let asked = $state(new Set<GrantKey>());

  /** The row whose answer changed last, so the arrival can be animated on
      that row alone rather than on the whole list. */
  let justChanged = $state<GrantKey | null>(null);

  let busy = $state<GrantKey | null>(null);

  let grants = $derived(grantRows(platform, states, asked));
  let ambient = $derived(ambientRows(platform));

  async function press(key: GrantKey) {
    const row = grants.find((r) => r.key === key);
    if (!row || busy) return;

    if (row.action === 'settings') {
      const target = row.settingsTarget;
      if (target) await attempt(() => openSystemSettings(target), m.permission_request_failed());
      return;
    }
    if (row.action !== 'prompt' || key === 'exactAlarms') return;

    busy = key;
    try {
      const answer = await requestGrant(key);
      asked = new Set(asked).add(key);
      states = { ...states, [key]: answer };
      if (answer === 'granted') justChanged = key;
    } catch (error) {
      // A plugin that throws instead of answering.
      console.error('a permission request failed', error);
      toast(m.permission_request_failed(), { kind: 'failed' });
    } finally {
      busy = null;
    }
  }

  /* The way out of a refusal is a system screen, so the answer can change
     while the app is not looking. Re-read on the way back rather than
     leaving a row claiming a permission that was granted a swipe ago; the
     watcher is the one Reminders and Notifications use too. readGrantStates already settles a failed read as denied. */
  $effect(() => {
    const watch = watchStatus<GrantStates>({
      read: readGrantStates,
      unreadable: { ...NOTHING_GRANTED },
      apply: (next) => {
        states = next;
      }
    });
    return () => watch.stop();
  });

  /* Written out rather than reached through `m[key]`: check-copy.mjs reads
     every `m.<key>` in the tree as plain text to find the keys nothing calls,
     and a dynamic lookup is invisible to it. */
  const GRANT_COPY: Record<GrantKey, { title: () => string; why: () => string }> = {
    notifications: { title: m.perm_notifications, why: m.perm_notifications_why },
    exactAlarms: { title: m.perm_exact_alarms, why: m.perm_exact_alarms_why },
    /* The web records photos and video notes in the page; Android hands both to the system camera (ADR-0033). */
    microphone: { title: m.perm_microphone, why: () => (isNative() ? m.perm_microphone_why() : m.perm_microphone_why_web()) },
    camera: { title: m.perm_camera, why: () => (isNative() ? m.perm_camera_why() : m.perm_camera_why_web()) }
  };

  const AMBIENT_COPY: Record<AmbientKey, { title: () => string; why: () => string }> = {
    takePhoto: { title: m.perm_take_photo, why: m.perm_take_photo_why },
    pickFile: { title: m.perm_pick_file, why: m.perm_pick_file_why },
    backupFolder: { title: m.perm_backup_folder, why: m.perm_backup_folder_why },
    print: { title: m.perm_print, why: m.perm_print_why },
    /* The one line that differs by platform, because the protection does:
       Android marks the clip sensitive and clears it after a minute and the
       web clipboard has neither. */
    clipboard: {
      title: m.perm_clipboard,
      why: () => (isNative() ? m.perm_clipboard_why() : m.perm_clipboard_why_web())
    },
    batteryOptimisation: { title: m.perm_battery, why: m.perm_battery_why },
    biometric: {
      title: m.perm_biometric,
      why: () => m.perm_biometric_why({ appName: m.app_name() })
    }
  };
</script>

<div class="perms" data-permission-list>
  {#if !asksOnly}<p class="perm-caption">{m.perms_screen_title()}</p>{/if}
  <ListCard role={roleAt(activeFlag.roles, 0)}>
    {#each grants as row (row.key)}
      <PermissionRow
        {row}
        title={GRANT_COPY[row.key].title()}
        why={GRANT_COPY[row.key].why()}
        busy={busy === row.key}
        fresh={justChanged === row.key}
        onPress={() => press(row.key)}
      />
    {/each}
  </ListCard>

  {#if !asksOnly}
  <p class="perm-caption">{m.perms_group_no_ask()}</p>
  <ListCard role={roleAt(activeFlag.roles, 1)}>
    {#each ambient as row (row.key)}
      <ListRow
        static
        key={`perm-${row.key}`}
        icon={row.icon}
        title={AMBIENT_COPY[row.key].title()}
        subtitle={AMBIENT_COPY[row.key].why()}
        chevron={false}
        data-permission={row.key}
      />
    {/each}
  </ListCard>
  {/if}

  <!-- The closer is the claim the whole list exists to make concrete, and the claim is not
       the same on both platforms: Android holds no internet permission at all, while the
       web app is itself something the browser downloads. One key per platform, like the
       clipboard row above, because the protection differs. -->
  {#if isNative()}
    <p class="perm-closer" data-no-internet>{m.perms_no_internet()}</p>
  {:else if !asksOnly}
    <p class="perm-closer" data-no-internet>{m.perms_no_internet_web()}</p>
  {/if}
</div>

<style>
  .perms {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  /* Rule 12: a group inside a list is named by a caption, never by the 28px
     section rule, which a step may not carry at all. */
  .perm-caption {
    margin: var(--space-3) 0 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text-2);
  }
  .perm-caption:first-child {
    margin-top: 0;
  }

  /* Not a third caption. It is the strongest thing on the screen - the claim
     the whole list exists to make concrete - so it is written in the page's
     own ink rather than in the secondary the captions take. */
  .perm-closer {
    margin: var(--space-2) 0 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text);
  }

</style>
