<script lang="ts">
  import { goto } from '$app/navigation';
  import Icon from './Icon.svelte';
  import { BACKUP_NOTICE_RETURN_MS } from '#lib/data/backupHealth.ts';
  import { resetDemo, resetDemoFull, resetDemoComingBack, markFirstRun, switchDemoLanguage, DEMO_PRESETS } from '#lib/data/demo/controls.ts';
  import { readDevClockDays, saveDevClockDays } from '#lib/data/demo/devClock.ts';
  import { flushPreferences, prefs } from '#lib/data/prefs/store.svelte.ts';
  import { frame, SIMULATED_INSETS } from '#lib/data/demo/frame.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { getLocale } from '#lib/paraglide/runtime.js';
  import { endonym, locales } from '#lib/i18n/locales.ts';

  /* Review-only controls (dev/demo builds): theme, phone frame, reset, jump.
     The palette picker is NOT here - it lives in Settings, as in the real app.

     The hosted demo (`__PUBLIC_DEMO__`) gets the public bar instead: the line
     saying the journal is invented, language, theme, Phone or Web, and Start
     over, worded in the app's language. It cannot be hidden. The development
     controls keep their English labels, which harnesses match on. */

  const LANGUAGES = locales.map((code) => ({ code, short: code.toUpperCase(), name: endonym(code) }));

  const JUMPS: [string, string][] = [
    ['first-run', 'Onboarding (first run)'],
    ['/', 'Home'],
    ['/?celebrate=1', 'Home · milestone celebration'],
    ['/entry/new/today', 'Entry editor (today)'],
    ['/calendar', 'Calendar'],
    ['/day/today', 'Day detail (today)'],
    ['/search', 'Search'],
    ['/stats', 'Stats'],
    ['/settings', 'Settings'],
    ['/settings/tags', 'Manage tags'],
    ['/settings/reminders', 'Reminders'],
    ['/settings/reminders/new', 'Reminder editor'],
    ['/transition/milestones', 'New milestone'],
    ['/settings/dimension', 'Custom dimension'],
    ['/settings/export', 'Export & import'],
    ['/media/photos', 'Photos'],
    ['/transition/progress-photos', 'Progress photos'],
    ['/care/labs', 'Lab results'],
  ];

  function setTheme(t: 'light' | 'dark') {
    prefs.theme = t;
  }

  /* Serialize demo jumps. Each clears and reseeds the journal.
     Interleaving can delete presentations before entries use them
     and leave a partial seed.

     data-demo-busy and disabled controls cover writes and awaited
     navigation. A harness must wait for busy to clear because target
     markup can already exist. The five-week jump ends at
     location.assign, which returns before the reload. */
  let busy = $state(false);
  async function stateJump(run: () => Promise<void>) {
    if (busy) return;
    busy = true;
    try {
      await run();
    } finally {
      busy = false;
    }
  }

  /* The first-run jump does not navigate. Emptying the demo journal is 150
     days of deletes through the worker and takes a second or more, and a
     goto after that await is aimed at wherever the app was when the jump
     started - so a reviewer who had walked onboarding and reached Home in
     the meantime was thrown back into it a second later (32.1).

     What moves the app is `onboarded` going false, which markFirstRun does
     on this tap: the first-run gate in +layout.svelte owns the rule that an
     app which has not been onboarded belongs on /onboarding, and it applies
     it the moment the preference changes rather than when the clear ends.
     Onboarding over a journal that is still emptying is fine - the flow
     draws no entries - and it is what has actually happened here since the
     clear became a round trip. */
  async function jump(e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value;
    (e.currentTarget as HTMLSelectElement).value = '';
    if (!v) return;
    if (v === 'first-run') await stateJump(markFirstRun);
    else goto(v);
  }

  /* The development bar's own tools: a journal-state preset, a day offset for the clock
     and a field that opens any route. Everything that touches them sits inside the
     `!__PUBLIC_DEMO__` block of the template, and the clock itself is installed behind the
     same test in hooks.client.ts. */
  async function applyPreset(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    const preset = DEMO_PRESETS.find((p) => p.id === select.value);
    select.value = '';
    if (!preset) return;
    await stateJump(async () => {
      await preset.run();
      if (preset.reload) {
        await flushPreferences();
        location.assign('/');
      } else await goto('/');
    });
  }

  let clockDays = $state(__PUBLIC_DEMO__ ? 0 : readDevClockDays());
  let clockInput = $state(String(clockDays));
  /* The offset is read before the app starts, so a change takes a reload. */
  function setClock(e: SubmitEvent) {
    e.preventDefault();
    const days = Number(clockInput);
    if (!Number.isInteger(days) || Math.abs(days) > 3650) return;
    saveDevClockDays(days);
    location.reload();
  }

  let route = $state('');
  function openRoute(e: SubmitEvent) {
    e.preventDefault();
    const target = new URL(route.trim() || '/', location.origin);
    if (target.origin !== location.origin) return;
    goto(target.pathname + target.search + target.hash);
  }

  /* A reviewer wants the real chrome, not a strip of dev controls sitting on
     top of it - "hidden" is plain local state, not a preference, so it never
     survives a reload: the bar is back the moment a cold boot remounts this
     component, the same way every other control on it resets. */
  let hidden = $state(false);

  /* Both classes exist for this component: one makes room for the bar, the
     other constrains the app to a phone frame. They were toggled from
     +layout.svelte, which is the last thing outside the demo module that
     read the frame state. */
  $effect(() => {
    if (hidden) return;
    document.body.classList.add('has-demo-bar');
    return () => document.body.classList.remove('has-demo-bar');
  });
  $effect(() => {
    document.body.classList.toggle('demo-phone-frame', frame.mode === 'phone');
    return () => document.body.classList.remove('demo-phone-frame');
  });

  let failWear = $state(false);
  $effect(() => {
    const root = document.documentElement;
    if (failWear) root.dataset.demoFail = 'wear';
    else delete root.dataset.demoFail;
    return () => delete root.dataset.demoFail;
  });

  /* Written onto <html> as inline custom properties, which outrank the
     env() defaults in theme/base.css without the stylesheet knowing this
     control exists. Removing them puts the app back on the real device's
     insets rather than on a hardcoded zero. */
  $effect(() => {
    const root = document.documentElement;
    const sides = ['top', 'right', 'bottom', 'left'] as const;
    if (frame.insets) {
      for (const side of sides) root.style.setProperty(`--inset-${side}`, SIMULATED_INSETS[side]);
    }
    return () => {
      for (const side of sides) root.style.removeProperty(`--inset-${side}`);
    };
  });
</script>

{#if !hidden}
<div
  class="demo-bar"
  class:is-public={__PUBLIC_DEMO__}
  role={__PUBLIC_DEMO__ ? 'region' : undefined}
  aria-label={__PUBLIC_DEMO__ ? m.demo_bar_label() : undefined}
  data-demo-busy={busy ? '' : null}
>
  {#if __PUBLIC_DEMO__}
    <p class="demo-invented" data-demo-invented>{m.demo_invented()}</p>
    <div class="demo-group" role="group" aria-label={m.language()}>
      {#each LANGUAGES as language (language.code)}
        <button
          class="demo-btn"
          lang={language.code}
          aria-label={language.name}
          aria-pressed={getLocale() === language.code}
          class:is-active={getLocale() === language.code}
          data-demo-language={language.code}
          disabled={busy}
          onclick={() => {
            if (getLocale() !== language.code) stateJump(() => switchDemoLanguage(language.code));
          }}>{language.short}</button
        >
      {/each}
    </div>
  {:else}
    <span class="demo-title">Demo controls · R7</span>
  {/if}
  <div class="demo-group" role="group" aria-label={__PUBLIC_DEMO__ ? m.theme() : 'Theme'}>
    <button class="demo-btn" aria-pressed={prefs.theme === 'light'} class:is-active={prefs.theme === 'light'} onclick={() => setTheme('light')}>
      <Icon name="sun" size={15} /> {__PUBLIC_DEMO__ ? m.theme_light() : 'Light'}
    </button>
    <button class="demo-btn" aria-pressed={prefs.theme === 'dark'} class:is-active={prefs.theme === 'dark'} onclick={() => setTheme('dark')}>
      <Icon name="moon" size={15} /> {__PUBLIC_DEMO__ ? m.theme_dark() : 'Dark'}
    </button>
  </div>
  <div class="demo-group demo-view" role="group" aria-label={__PUBLIC_DEMO__ ? m.demo_view() : 'Viewport'}>
    <button class="demo-btn" aria-pressed={frame.mode === 'phone'} class:is-active={frame.mode === 'phone'} onclick={() => (frame.mode = 'phone')}
      >{__PUBLIC_DEMO__ ? m.demo_view_phone() : 'Phone'}</button
    >
    <button class="demo-btn" aria-pressed={frame.mode === 'responsive'} class:is-active={frame.mode === 'responsive'} onclick={() => (frame.mode = 'responsive')}
      >{__PUBLIC_DEMO__ ? m.demo_view_web() : 'Web'}</button
    >
  </div>
  {#if !__PUBLIC_DEMO__}
  <!-- Forces quick add's misgendered row to fail, so the landed and the
       failed confirmations can be watched one after the other. Review only:
       QuickAdd reads it behind `__DEMO__`, and this bar is dropped from a
       production build. -->
  <div class="demo-group" role="group" aria-label="Quick add">
    <button
      class="demo-btn"
      aria-pressed={failWear}
      class:is-active={failWear}
      onclick={() => (failWear = !failWear)}>Fail wear</button
    >
  </div>
  <div class="demo-group" role="group" aria-label="Safe area">
    <button
      class="demo-btn"
      aria-pressed={frame.insets}
      class:is-active={frame.insets}
      onclick={() => (frame.insets = !frame.insets)}>Simulate cutout</button
    >
  </div>
  {/if}
  <!-- A handle like its two neighbours below, so a harness grips this the
       way it grips them rather than by matching the label. -->
  <button
    class="demo-btn"
    data-reset-demo
    disabled={busy}
    onclick={() =>
      stateJump(async () => {
        await resetDemo();
        await goto('/');
      })}>{__PUBLIC_DEMO__ ? m.demo_reset() : 'Reset demo state'}</button
  >
  {#if !__PUBLIC_DEMO__}
  <!-- The persona alone leaves most of the More hub empty, which is the state "Reset demo
       state" above still gives on purpose - this is the second jump, layering every other
       area on top for a pass that needs real content everywhere rather than the designed
       empty states. -->
  <button
    class="demo-btn"
    data-fill-every-feature
    disabled={busy}
    onclick={() =>
      stateJump(async () => {
        await resetDemoFull();
        await goto('/more');
      })}>Fill every feature</button
  >
  <!-- The one state neither jump above can produce, because both stop on today and the
       return surface only exists after three weeks of nothing. Lands on Home rather than on
       /coming-back, because being taken there is the feature - the shell's own gate is what
       a reviewer is here to see.

       A reload rather than the `goto` its two neighbours use, and the reason is the gate
       rather than the seed. It runs when somebody arrives at Home, so replacing the journal
       underneath a page that is *already* on Home leaves it with nothing to react to; the
       other two jumps get away with `goto` because what they feed is live queries, which
       their own writes invalidate. A state jump that wants a boot is also the honest shape
       here: this one is pretending the app was opened after five weeks away. -->
  <button
    class="demo-btn"
    data-fill-coming-back
    disabled={busy}
    onclick={() =>
      stateJump(async () => {
        await resetDemoComingBack();
        location.assign('/');
      })}>Five weeks away</button
  >
  <!-- The What changed sheet's state: an installation that last saw 0.0.0, so every notes
       file this build bundles is owed. A reload, for the reason the jump above gives. It
       keeps the journal, so after "Five weeks away" it shows the sheet and then the return. -->
  <button
    class="demo-btn"
    data-demo-after-update
    disabled={busy}
    onclick={() =>
      stateJump(async () => {
        prefs.whatChangedSeenVersion = '0.0.0';
        prefs.whatChangedAnnouncedVersion = null;
        await flushPreferences();
        location.assign('/');
      })}>After an update</button
  >
  <!-- The backup notice's first state: the persona's last backup (34 days old) is the stale
       state, and this puts the journal where it has never been exported, dismissals cleared.
       Where the storage notice shows (Safari, or persistence refused), it goes first and this
       state waits behind it. A reload, for the reason the jump above gives. -->
  <button
    class="demo-btn"
    data-demo-no-backup
    disabled={busy}
    onclick={() =>
      stateJump(async () => {
        prefs.lastBackupAt = null;
        prefs.backupNoticeDismissedAt = null;
        await flushPreferences();
        location.assign('/');
      })}>No backup yet</button
  >
  <!-- A dismissal made exactly the return interval ago, so the notice's return is one tap
       away instead of two weeks. Works on whichever state the journal is in. -->
  <button
    class="demo-btn"
    data-demo-notice-due
    disabled={busy}
    onclick={() =>
      stateJump(async () => {
        prefs.backupNoticeDismissedAt = Date.now() - BACKUP_NOTICE_RETURN_MS;
        await flushPreferences();
        location.assign('/');
      })}>Backup notice due again</button
  >
  <!-- Folded, because open on a 390px phone these four rows took the bar to about 500px and
       left setup a field too short to tap its flags. -->
  <details class="demo-more" data-demo-more>
    <summary class="demo-btn">More tools</summary>
    <div class="demo-more-body">
      <div class="demo-field">
        <label class="visually-hidden" for="demo-preset">Journal state</label>
        <select id="demo-preset" disabled={busy} onchange={applyPreset}>
          <option value="">Journal state…</option>
          {#each DEMO_PRESETS as preset (preset.id)}<option value={preset.id}>{preset.label}</option>{/each}
        </select>
      </div>
      <form class="demo-field" data-demo-clock onsubmit={setClock}>
        <label for="demo-clock-days">Clock offset (days)</label>
        <input id="demo-clock-days" type="number" step="1" min="-3650" max="3650" bind:value={clockInput} />
        <button class="demo-btn" class:is-active={clockDays !== 0}>Set clock</button>
      </form>
      <form class="demo-field" data-demo-route onsubmit={openRoute}>
        <label class="visually-hidden" for="demo-route">Open route</label>
        <input id="demo-route" type="text" placeholder="/any/route" autocomplete="off" bind:value={route} />
        <button class="demo-btn">Open</button>
      </form>
      <!-- The browser tier's gallery pages, served by the dev server alone (scripts/dev-kit.mjs). -->
      <a class="demo-btn" href="/dev/kit/" data-sveltekit-reload>Kit galleries</a>
    </div>
  </details>
  <div class="demo-jump">
    <label class="visually-hidden" for="demo-jump">Jump to screen</label>
    <select id="demo-jump" disabled={busy} onchange={jump}>
      <option value="">Jump to screen…</option>
      {#each JUMPS as [href, label] (href)}<option value={href}>{label}</option>{/each}
    </select>
  </div>
  <!-- Reload to get it back - see the `hidden` declaration above. -->
  <button class="demo-btn" data-hide-demo-bar onclick={() => (hidden = true)}>Hide this bar</button>
  {/if}
</div>
{/if}

<style>
  /* Lived in styles/app.css, which ships. Here it belongs to the component,
     so a production build that drops DemoBar drops its styling too - verify-build.mjs greps the emitted CSS as well as the JavaScript.
     Every selector reaches outside this component, hence :global(). */
  :global(body.has-demo-bar) { display: flex; flex-direction: column; height: 100dvh; }
  :global(body.has-demo-bar .app-viewport) { flex: 1; min-height: 0; }
  :global(.demo-bar) {
  display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap;
  padding: var(--space-2) var(--space-4);
  font-size: var(--text-sm);
  background: light-dark(#e9e5e0, #26221f);
  color: light-dark(#4a443e, #c9c2ba);
  border-bottom: 1px solid light-dark(#d0cbc4, #3a3530);
  position: relative; z-index: 60;
  view-transition-name: demo-bar;
  }
  /* A navigation's named groups (the field's blind, its parts, the suns, the
     status strip at 7) paint in the transition overlay, above the page and so
     above an unnamed bar, and a tall field slid over it. Its own group keeps
     the bar above all of them. The bar is not part of the app's motion, so it
     shows its new state at once instead of crossfading. */
  :global(::view-transition-group(demo-bar)) { z-index: 100; animation: none; }
  :global(::view-transition-old(demo-bar)) { display: none; }
  :global(::view-transition-new(demo-bar)) { animation: none; }
  :global(.demo-bar .demo-title) { font-weight: var(--weight-bold); }
  :global(.demo-group) { display: inline-flex; gap: 2px; background: light-dark(#d7d2cb, #37322d); border-radius: 10px; padding: 3px; }
  :global(.demo-btn) {
  border: none; background: none; cursor: pointer;
  font-size: var(--text-sm); color: inherit;
  padding: 4px 12px; border-radius: 8px;
  display: inline-flex; align-items: center; gap: 6px;
  }
  @media (hover: hover) {
    :global(.demo-btn:hover) { background: light-dark(#e8e4df, #45403a); }
  }
  /* A state jump is a second or more of writes and nothing else may start
     one while it runs, so say so rather than swallowing the
     click in silence. */
  :global(.demo-btn:disabled), :global(.demo-jump select:disabled) { opacity: 0.45; cursor: progress; }
  @media (hover: hover) {
    :global(.demo-btn:disabled:hover) { background: none; }
  }
  :global(.demo-btn.is-active) { background: light-dark(#fdfcfb, #57504a); font-weight: var(--weight-bold); }
  :global(.demo-field) { display: inline-flex; align-items: center; gap: 6px; }
  :global(.demo-field select), :global(.demo-field input) {
  font-size: var(--text-sm);
  padding: 5px 10px; border-radius: 8px;
  border: 1px solid light-dark(#c5bfb8, #4a443e);
  background: light-dark(#fdfcfb, #37322d); color: inherit;
  }
  :global(.demo-field select) { max-width: 220px; }
  :global(.demo-field input[type='number']) { width: 5rem; }
  :global(.demo-field input[type='text']) { width: 11rem; }
  :global(.demo-field select:disabled) { opacity: 0.45; cursor: progress; }
  :global(.demo-more > summary) { list-style: none; }
  :global(.demo-more > summary::-webkit-details-marker) { display: none; }
  :global(.demo-more[open]) { flex-basis: 100%; }
  :global(.demo-more-body) { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; padding-top: var(--space-2); }
  :global(.demo-jump) { margin-left: auto; }
  :global(.demo-jump select) {
  font-size: var(--text-sm);
  padding: 5px 10px; border-radius: 8px;
  border: 1px solid light-dark(#c5bfb8, #4a443e);
  background: light-dark(#fdfcfb, #37322d); color: inherit;
  max-width: 220px;
  }

  /* The public bar: the invented-journal line takes the first row on a phone
     and sits beside the controls where there is room. Phone or Web only
     means something on a screen wider than a phone, so a phone does not
     spend a row on it. */
  :global(.demo-bar.is-public) { gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-3); }
  :global(.demo-bar .demo-invented) { flex: 1 1 18rem; margin: 0; font-weight: var(--weight-bold); }
  @media (max-width: 40rem) {
    :global(.demo-bar.is-public .demo-view) { display: none; }
  }

  /* phone-frame emulation: constrain the container, container queries do the rest */
  :global(body.demo-phone-frame .app-viewport) {
  width: 390px; max-height: 844px;
  margin: var(--space-4) auto;
  border-radius: 44px;
  border: 10px solid light-dark(#3a352f, #0c0a09);
  overflow: hidden;
  box-shadow: 0 24px 80px rgb(0 0 0 / 0.35);
  }
  :global(body.demo-phone-frame) { background: light-dark(#e5e1dc, #1b1815); }
</style>
