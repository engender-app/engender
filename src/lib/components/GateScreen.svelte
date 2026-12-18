<script lang="ts">
  /* GateScreen draws the field and heading. Each gate supplies the body and
     controls, including any live status. Undisguised unlock shows Today's sun
     with a visually hidden wordmark. appOpening.ts holds the sun on unlock.
     Under disguise, suppress the sun. appWordmark selects the decoy name
     or m.app_name() according to the disguise state.
     Arrival is a cut on every gate. Later state changes can move the field.
     Keep controls, status and exit in the scrollable region below. */

  import { focusNamedTarget } from '#lib/navigation/arrivalFocus.ts';
  import type { Snippet } from 'svelte';

  import { fieldPart } from '#lib/motion/navigation.ts';
  import { blindEdge } from '#lib/motion/stepBlind.ts';
  import { resumeFromOpening, takeInterruptedOpening } from '#lib/motion/appOpening.ts';
  import { isReducedMotion } from '#lib/motion/tokens.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { gateDrawsFlag } from '#lib/theme/gateFlag.ts';
  import { lastCrash } from '#lib/support/lastCrash.svelte.ts';
  import FlagSun from './FlagSun.svelte';

  let {
    title,
    unlock = false,
    children,
    ways,
    waysNote,
    ...rest
  }: {
    title: string;
    /** The title is the wordmark: this gate asks for the journal's secret.
        Only an unlock draws the sun, and only without disguise. */
    unlock?: boolean;
    children: Snippet;
    /** The ways out that are not a way in (screens.css, .gate-foot): forget the
        secret, use a recovery key, go back. One row under a hairline, which also
        takes the problem report when it is offered. */
    ways?: Snippet;
    /** A line of small print under that row, such as when the journal
        locks again. */
    waysNote?: Snippet;
    /** The gate's own attributes: its walkthrough handle, mostly. */
    [attribute: string]: unknown;
  } = $props();

  /* Nothing of the sun is drawn under disguise or on a gate that is not an
     unlock: `sun` is false there, FlagSun never mounts, and the field keeps
     its title's height (screens.css sizes it to the sun only behind
     `data-gate-sun`). */
  let sun = $derived(gateDrawsFlag({ unlock, disguised: prefs.disguise }));
  let offersReport = $derived(lastCrash.failedStartsBefore >= 2);

  /* A gate arrives as a cut, except over an unlock's opening a lock ended part way: that
     opening had faded the gate's page, moved the edge and closed rings, and a gate drawn at
     rest put them all back in one frame. This one comes back from what was on screen. */
  const taken = takeInterruptedOpening();
  const resumed = isReducedMotion() ? null : taken;
  const returning = (node: HTMLElement) => {
    if (resumed) resumeFromOpening(node, resumed);
  };
</script>

{#snippet reportOffer(alone: boolean)}
  {#await import('./GateReportOffer.svelte') then { default: GateReportOffer }}
    {#if alone}<div class="gate-report"><GateReportOffer /></div>{:else}<GateReportOffer />{/if}
  {/await}
{/snippet}

<div class="screen screen-gate" data-gate-frame data-gate-sun={sun ? '' : undefined} {@attach returning}
  style:--field={prefs.disguise ? 'var(--surface-2)' : undefined}
  style:--field-ink={prefs.disguise ? 'var(--text)' : undefined}>
  <!-- The host of the edge and everything that reads it (components.css).
       `blindEdge` is on the field below rather than here, because what it
       watches is the field's own height: the title changes when a gate walks
       from one of its screens to another - the mode list to the pad, the
       greeting to a refusal it has to name - and each of those has to travel
       rather than jump. -->
  <div class="gate step-field-host" {...rest}>
    <div class="gate-field step-field" data-gate-field {@attach (node) => blindEdge(node, { from: resumed?.edge })?.destroy}>
      <!-- The paint, split from the box that measures it: a block a window tall whose
           bottom edge is a clip, so the edge moves without a frame ever deforming the two
           bottom corners. `data-field-blind` is what hands it the blind's name for a
           navigation, which is how the unlock's handover closes this field into the app's
           rather than fading one out under another. -->
      <div class="step-field-paint" data-field-blind>
        <!-- Today's sun, inside the blind as Today nests its own:
             unnamed in the opening, it rides the blind's capture rather than
             a hidden one, and is the same drawing in the same place as
             Today's, so the field opens around one sun. -->
        {#if sun}<FlagSun still />{/if}
      </div>
      <!-- The title: the only display type on a gate and the only heading it
           has. Keyed on the words, because a gate asks more than one thing
           over its life and a heading that changed its text in place would be
           the one thing on the field that did not move. `data-field-part` so
           it is printed on the field and rides its edge on a navigation,
           fading where it stands rather than joining the screen's crossfade.
           Where the sun replaced it, it is the screen's name for a screen
           reader only and is not printed on the field. -->
      <div class="step-field-ask">
        {#key title}
          <h1
            class="gate-title"
            class:visually-hidden={sun}
            {@attach focusNamedTarget}
            onintroend={(event) => {
              if (document.activeElement === document.body || document.activeElement?.closest('[inert]'))
                focusNamedTarget(event.currentTarget);
            }}
            data-gate-title
            data-field-part={sun ? undefined : ''}
            in:fieldPart={{ printed: true }}
            out:fieldPart={{ printed: true }}
          >
            {title}
          </h1>
        {/key}
      </div>
    </div>

    <!-- Everything under the edge, riding it on the edge's own clock. The one
         region a gate may scroll (rule 14): the frame itself never does, so a
         gate cannot carry its own way out off the bottom of the window. -->
    <div class="gate-page step-field-below">
      {@render children()}
      <!-- After two starts in a row that never got into the app, any gate offers the
           problem report (support/lastCrash.svelte.ts): in the row of ways out where the
           gate has one, on its own under the gate where it does not. -->
      {#if ways}
        <div class="gate-foot">
          <div class="gate-ways">
            {@render ways()}
            {#if offersReport}{@render reportOffer(false)}{/if}
          </div>
          {@render waysNote?.()}
        </div>
      {:else if offersReport}
        {@render reportOffer(true)}
      {/if}
    </div>
  </div>
</div>

<style>
  /* The ways out sit side by side and wrap when they do not fit. Each label sits on the
     gate's text edge, in line with the note under it and the body above: a button keeps
     half its padding as touch room on each side, and the row reaches that far past the
     page's edges so the first label starts and the last one ends where the text does.
     Half a padding on each side also leaves a full one between two labels. The buttons
     come from each gate's own snippet, hence :global. The problem report is not a way out
     of this gate but of the app, so it keeps to the far end of the row. */
  .gate-ways {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    row-gap: var(--space-2);
    margin-inline: calc(-1 * var(--space-3));
  }
  .gate-ways > :global(.btn) { padding-inline: var(--space-3); }
  .gate-ways > :global(.gate-report-offer) { margin-inline-start: auto; }
  /* The problem report on a gate with no ways out: a block, so the button sits at its own
     width under the gate, its label on the same text edge. */
  .gate-report { margin: var(--space-2) 0 0 calc(-1 * var(--space-3)); }
  .gate-report > :global(.btn) { padding-inline: var(--space-3); }
</style>
