<script lang="ts">
  /* The line under a gate's field that says what just happened. One sentence at a time:
     a new one crossfades over the old (motion/statusLine.ts), and the row keeps its height
     whether or not there is anything in it, so nothing below it moves when a sentence
     arrives. The attributes a gate's tests and styles hang on are passed through.

     `keyed` is what replays the crossfade; it defaults to the text, and a caller whose
     sentence changes under one state (a countdown's seconds) passes the state instead.
     `reserve` are sentences the row must have room for, drawn hidden. `alert` is off where the
     caller announces the sentence itself. */
  import { lineIn, lineOut } from '#lib/motion/statusLine.ts';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    text,
    keyed = text,
    reserve = [],
    alert = true,
    ...rest
  }: { text: string; keyed?: string; reserve?: string[]; alert?: boolean } & HTMLAttributes<HTMLParagraphElement> = $props();
</script>

<p class="pin-status small" role={alert ? 'alert' : undefined} {...rest}>
  {#each reserve as sentence (sentence)}<span class="pin-status-reserve" aria-hidden="true">{sentence}</span>{/each}
  {#key keyed}<span in:lineIn out:lineOut>{text}</span>{/key}
</p>

<style>
  .pin-status-reserve { visibility: hidden; }
</style>
