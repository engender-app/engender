<script lang="ts">
  /* The one line a sheet shows when its Save did nothing, or would: a blank name, a name
     already taken. It sits under the field it is about and opens and closes by its own
     height, so nothing under it jumps. role="alert" has it read out when it arrives. */
  import Icon from '../Icon.svelte';
  import { collapse } from '$lib/motion/reveal';

  let { text }: { text: string | null } = $props();
</script>

{#if text}
  <div class="notice notice-warn" role="alert" data-field-problem transition:collapse>
    <Icon name="alert" size={20} />
    <div class="notice-body">{text}</div>
  </div>
{/if}
