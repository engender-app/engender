<script lang="ts">
  /* The list card: rows under one outline, each separated by a hairline
     that runs the card's full width. The card owns the shape and the edge;
     the rows own everything inside it.

     `role` is the flag stripe this area of the screen takes as its own
     as a category, separate from any ordered scale. It
     is set on the card rather than on every row so a card's rows cannot
     drift apart, and it inherits, which is the whole mechanism.

     A card that is the app talking about itself (Settings, setup) is chrome
     and says `role="chrome"`: it takes no colour (Rule 3), and its icon
     squares are blocks of the page. Omitted, the card takes the role of the
     surface around it; tests/node/ui/list-roles.test.ts fails on a card that
     has neither.

     No ARIA list role, which matches every list the app already ships: a
     run of links is announced as links, and role="list" here would put the
     burden of role="listitem" on whatever a screen renders inside. */
  import type { Snippet } from 'svelte';
  import { roleAttrs } from './role';
  import type { Role } from '#lib/theme/roles.ts';

  let {
    role,
    children
  }: {
    /** A role from #lib/theme/roles.ts, or "chrome". */
    role?: Role | 'chrome';
    children: Snippet;
  } = $props();
</script>

<div
  class="kit-list"
  data-kit-surface
  data-list-card
  data-kit-chrome={role === 'chrome' ? '' : undefined}
  {...roleAttrs(role === 'chrome' ? undefined : role)}
>
  {@render children()}
</div>
