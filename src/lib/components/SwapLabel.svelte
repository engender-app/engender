<script lang="ts">
  /* A button's label that changes in place ("Unlock" to "Decrypting...") by crossfade rather
     than by swap. The two labels share one grid cell, so the button keeps its size. */
  import { labelIn, lineOut } from '#lib/motion/statusLine.ts';

  let { text }: { text: string } = $props();
</script>

<span class="swap-label">{#key text}<span in:labelIn out:lineOut>{text}</span>{/key}</span>

<style>
  .swap-label { display: inline-grid; justify-items: center; }
  .swap-label > span { grid-area: 1 / 1; }
</style>
