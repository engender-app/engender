<script lang="ts">
  /* The line under a gate's field that says what just happened. One sentence at a time:
     a new one crossfades over the old (motion/statusLine.ts), and the row keeps its height
     whether or not there is anything in it, so nothing below it moves when a sentence
     arrives. The attributes a gate's tests and styles hang on are passed through. */
  import { statusIn, statusOut } from '$lib/motion/statusLine';
  import type { HTMLAttributes } from 'svelte/elements';

  let { text, ...rest }: { text: string } & HTMLAttributes<HTMLParagraphElement> = $props();
</script>

<p class="pin-status small" role="alert" {...rest}>
  {#key text}<span in:statusIn out:statusOut>{text}</span>{/key}
</p>
