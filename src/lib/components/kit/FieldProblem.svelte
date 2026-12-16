<script lang="ts">
  /* The one line a sheet shows when its Save did nothing, or would: a blank name, a name
     already taken, a date range that clashes. It sits under the field it is about and
     clips open and shut, so nothing under it arrives or leaves in one frame. role="alert"
     has it read out when it arrives. Give it an `id` and point the input's
     aria-describedby at it. Other attributes land on the root. */
  import Icon from '../Icon.svelte';
  import { collapse } from '#lib/motion/reveal.ts';

  let { text, id, ...rest }: { text: string | null; id?: string; [attribute: string]: unknown } = $props();
</script>

{#if text}
  <div {id} class="notice notice-warn" role="alert" data-field-problem transition:collapse {...rest}>
    <Icon name="alert" size={20} />
    <div class="notice-body">{text}</div>
  </div>
{/if}
