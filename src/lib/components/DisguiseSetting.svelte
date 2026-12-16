<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { prefs, setPreferenceDurably } from '#lib/data/prefs/store.svelte.ts';
  import { writer } from '#lib/stores/attempt.svelte.ts';
  import { isNative } from '#lib/platform.ts';
  import Icon from './Icon.svelte';
  import ListRow from './kit/ListRow.svelte';
  import Sheet from './Sheet.svelte';
  import Switch from './Switch.svelte';
  import DisguisePreview from './DisguisePreview.svelte';

  /* Bound by Settings, so a search result can raise the sheet. */
  let { open: disguiseSheet = $bindable(false) }: { open?: boolean } = $props();
  const disguiseWrite = writer();
  let disguiseAnswer = $state<boolean | null>(null);

  async function setDisguise(on: boolean) {
    if (disguiseWrite.busy) return;
    disguiseAnswer = on;
    await disguiseWrite.run(async () => {
      await setPreferenceDurably('disguise', on);
      if (prefs.disguise !== on) throw new Error('The disguise preference was not saved');
    }, m.write_failed());
    disguiseAnswer = null;
  }
</script>

<ListRow
  key="disguise"
  icon="eyeOff"
  title={m.disguise_app_title()}
  subtitle={prefs.disguise ? m.settings_disguise_on() : m.settings_row_off()}
  chevron={false}
  onclick={() => (disguiseSheet = true)}
>
  {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
</ListRow>

<Sheet busy={disguiseWrite.busy} bind:open={disguiseSheet} title={m.disguise_app_title()}>
  <h3>{m.disguise_app_title()}</h3>
  <div class="stack-3">
    <div class="spread">
      <span class="kit-row-text">
        <span class="kit-row-title">{m.disguise_app_title()}</span>
        <span class="kit-row-sub">
          {isNative() ? m.disguise_app_sub_app() : m.disguise_app_sub_web()}
        </span>
      </span>
      <Switch
        checked={disguiseAnswer ?? prefs.disguise}
        label={m.disguise_app_title()}
        onChange={(v) => void setDisguise(v)}
      />
    </div>
    <DisguisePreview on={disguiseAnswer ?? prefs.disguise} />
  </div>
</Sheet>
