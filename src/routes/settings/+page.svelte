<script lang="ts">
  import { goto } from '$app/navigation';
  import { navigating } from '$app/state';
  import { rovingRadio } from '#lib/components/rovingRadio.ts';
  /* Settings, on the surface kit, in five open areas.

     The rows that carry a Switch or a Segmented instead of a chevron stay hand-written in
     the kit's own row classes. */
  import { m } from '#lib/paraglide/messages.js';
  import { getLocale } from '#lib/paraglide/runtime.js';
  import { endonym, locales } from '#lib/i18n/locales.ts';
  import { backupAgeDays } from '#lib/data/backupHealth.ts';
  import { journal, liveList, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { cycleTrackingVisible } from '#lib/data/cycleTracking.ts';
  import { featureAreas, rowHidden, type HubRow } from '#lib/data/hubRows.ts';
  import TextSizeChoice from '#lib/components/TextSizeChoice.svelte';
  import { TEXT_SIZE_PERCENT } from '#lib/data/prefs/catalogue.ts';
  import { activateLanguagePreference, prefs, setPreferenceDurably } from '#lib/data/prefs/store.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import Icon from '#lib/components/Icon.svelte';
  import Mark from '#lib/components/Mark.svelte';
  import DisguiseSetting from '#lib/components/DisguiseSetting.svelte';
  import LauncherIconPreview from '#lib/components/LauncherIconPreview.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import FlagSun from '#lib/components/FlagSun.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import Segmented from '#lib/components/Segmented.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import ScaleChecklist from '#lib/components/ScaleChecklist.svelte';
  import FeatureVisibilityList from '#lib/components/FeatureVisibilityList.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import CheckForUpdatesRow from '#lib/components/CheckForUpdatesRow.svelte';
  import ProblemReportSheet from '#lib/components/ProblemReportSheet.svelte';
  import { currentReportFacts } from '#lib/support/reportFacts.ts';
  import type { ReportFacts } from '#lib/support/problemReport.ts';
  import { isNative, platform } from '#lib/platform.ts';
  import { notificationsTitle } from '#lib/notificationsTitle.ts';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import { changePalette, changeTheme, isAppearancePending } from '#lib/motion/paletteChange.ts';
  import { paletteRing } from '#lib/motion/paletteRing.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { crossfadeDuration, fadeOnly, scrollBehavior } from '#lib/motion/tokens.ts';
  import { collapse, disclose, resize } from '#lib/motion/reveal.ts';
  import Notice from '#lib/components/kit/Notice.svelte';
  import { roleAt } from '#lib/theme/roles.ts';
  import { findSettings, type SettingsDestination, type SettingsJump, type SettingsSheet } from '#lib/settings/registry.ts';
  import { appearanceDefaults, appearanceDiffers, readAppearance, writeAppearance, type AppearanceSnapshot } from '#lib/settings/resetAppearance.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { bootState, resetApp } from '#lib/stores/boot.svelte.ts';
  import { accessModeHasSecret } from '#lib/data/journal-access-mode.ts';
  import { lockAfterSub } from '#lib/lock/lock-after-words.ts';
  import { accessModeTitle } from '#lib/components/AccessModeSetup.svelte';

  import { PALETTES, spokenPaletteName } from '#lib/theme/paletteChoices.ts';
  import { hasNotes, whatChangedUnread } from '#lib/whatChanged/unread.ts';

  /* Mood has its own fixed five-step scale, independent of the flag palette. */
  const MOOD_PRESETS: [string, () => string][] = [
    ['amber', m.mood_preset_amber], ['teal', m.mood_preset_teal],
    ['plum', m.mood_preset_plum], ['moss', m.mood_preset_moss],
  ];

  let isWeb = $derived(!isNative());

  /* Search in Settings: a filter over the static list in #lib/settings/registry.ts, which is
     where a new row's entry goes. It reads nothing from the journal, so it answers on the
     keystroke and is the same under a disguise as everywhere else on this screen. While
     something is typed the list below stands in for the areas, the way the hub's search does;
     emptying the box brings them back. */
  let query = $state('');
  let box = $state<HTMLInputElement | undefined>(undefined);
  let typed = $derived(query.trim());
  let searching = $derived(typed.length > 0);
  let found = $derived(
    searching
      ? findSettings(typed, { native: !isWeb, android: platform() === 'android', notes: hasNotes })
      : []
  );
  /* A Svelte out-transition also runs when navigation unmounts the block, and this module
     cannot see a SvelteKit navigation, so the screen says so (the hub does the same). */
  let leaving = $derived(navigating.to !== null);
  let foundRole = $derived(roleAt(activeFlag.roles, 0));

  /* A control that sits on this page rather than behind a sheet or a route. The list is on
     screen while somebody is searching and the areas are not, so the jump waits for the areas
     to arrive again, then scrolls to the control and puts focus on it. */
  const JUMP_TARGET: Record<SettingsJump, string> = {
    palette: '.palette-grid',
    theme: '[data-segmented="theme"]',
    language: '[data-segmented="language"]',
    appIcon: '[data-launcher-icon-shape]',
    resetAppearance: '[data-reset-appearance]'
  };
  let pendingJump: SettingsJump | null = null;
  /* The disguise sheet belongs to its row, which is on screen only with the areas, so its
     result brings the areas back first and raises the sheet once they have arrived. */
  let pendingDisguise = false;
  function areasArrived() {
    if (pendingDisguise) {
      pendingDisguise = false;
      disguiseSheet = true;
    }
    const jump = pendingJump;
    pendingJump = null;
    if (!jump) return;
    const target = document.querySelector<HTMLElement>(JUMP_TARGET[jump]);
    if (!target) return;
    target.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    (target.matches('button') ? target : target.querySelector<HTMLElement>('[role="radio"][tabindex="0"], [role="radio"][aria-checked="true"], [role="radio"]'))?.focus({ preventScroll: true });
  }

  function openFound(destination: SettingsDestination) {
    const target = destination.target;
    if ('sheet' in target && target.sheet === 'disguiseApp') {
      pendingDisguise = true;
      query = '';
    } else if ('sheet' in target) {
      sheetOpeners[target.sheet]();
    } else if ('jump' in target) {
      pendingJump = target.jump;
      query = '';
    }
  }
  /* The row's subtitle names the ticked scales rather than counting them.
     PR-001 chose names over "3 scales" when the row had a preset name to
     beat; with the preset gone the names are all there is to say, and they
     are also the only way to see the set without opening the sheet. */
  let tickedNames = $derived(vocabulary.activeDimensions.map((d) => d.name).join(', '));
  let backupAge = $derived(backupAgeDays(prefs.lastBackupAt));
  /* The Export row's reading, which the erase sheet's backup row repeats. */
  let backupLine = $derived(
    backupAge != null ? m.settings_backup_age({ days: m.n_days({ count: backupAge }) }) : m.settings_backup_none()
  );

  /* Reminders are not mirrored (ADR-0004 lists what is), and this row shows a
     count of the enabled ones - which only the Android build displays at all. */
  let reminders = liveList((j) => j.reminders.getReminders());
  let activeReminders = $derived((reminders.rows).filter((r) => r.enabled).length);
  let cycleEpisodes = liveQuery((j) => j.regimen.getEpisodes());
  let featureStates = liveQuery((j) => j.areaStates.getAreaStates());
  let featureError = $state('');
  function moduleEnabled(row: HubRow): boolean {
    return !rowHidden(row, featureStates.value ?? {});
  }
  async function changeModule(row: HubRow, enabled: boolean) {
    featureError = '';
    try {
      await journal.areaStates.setAreasHidden(featureAreas(row), !enabled);
    } catch {
      featureError = m.write_failed();
    }
  }
  let cycleShown = $derived(cycleTrackingVisible(cycleEpisodes.value ?? [], Date.now(), prefs.cycleTrackingChoice));
  let genitalEffectsOn = $derived(
    vocabulary.effectCategories.find((category) => category.key === 'genital')?.enabled ?? false
  );
  let sexualEffectsOn = $derived(
    vocabulary.effectCategories.find((category) => category.key === 'sexual')?.enabled ?? false
  );

  /* The lock row's reading, the same line the Security screen's mode row
     carries: which mode, and when it asks again where there is anything
     to ask. */
  let lockLine = $derived.by(() => {
    if (!bootState.accessMode) return undefined;
    const name = accessModeTitle(bootState.accessMode);
    return accessModeHasSecret(bootState.accessMode, !isWeb) ? `${name} · ${lockAfterSub[prefs.lockAfter]()}` : name;
  });

  let scalesSheet = $state(false);
  let featuresSheet = $state(false);

  /* Written straight through rather than held and applied on close: the
     sheet has no confirm and never has, so a tick is the change. Assigned
     as a new array because the preference store's proxy writes on
     assignment, and mutating the stored list in place would leave SQLite
     holding the old one. */
  function toggleScale(key: string) {
    prefs.activeScales = prefs.activeScales.includes(key)
      ? prefs.activeScales.filter((k) => k !== key)
      : [...prefs.activeScales, key];
  }
  let aboutSheet = $state(false);
  /* The report opens from About, after About has left: the same hand-over as Tag groups
     to Manage tags, so two sheets never run their motion at once. The facts are read
     before About closes, so the report arrives whole rather than filling in. */
  let reportSheet = $state(false);
  let reportFacts = $state<ReportFacts | null>(null);
  let reportAfterAbout = false;
  async function openReport() {
    reportFacts = await currentReportFacts();
    reportAfterAbout = true;
    aboutSheet = false;
  }
  /* What changed hands over the same way; its sheet is the layout's, shared with Today's
     "Updated to" toast. */
  let whatChangedAfterAbout = false;
  function openWhatChanged() {
    whatChangedAfterAbout = true;
    aboutSheet = false;
  }
  function aboutClosed() {
    if (whatChangedAfterAbout) {
      whatChangedAfterAbout = false;
      ui.whatChangedOpen = true;
    }
    if (!reportAfterAbout) return;
    reportAfterAbout = false;
    reportSheet = true;
  }
  let moodSheet = $state(false);
  let a11ySheet = $state(false);
  let tagGroupsSheet = $state(false);
  /* Manage tags is a screen behind the Tag groups sheet. Going there with
     the sheet still up ran two exits at once: the scrim vanished in one
     frame and the sheet's group list faded over the new screen's identical
     list. The sheet closes first, the way it always
     closes, and the screen changes once its exit is over. */
  let afterTagGroups: string | null = null;
  function leaveTagGroupsFor(event: MouseEvent, href: string) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    afterTagGroups = href;
    tagGroupsSheet = false;
  }
  function tagGroupsClosed() {
    const href = afterTagGroups;
    afterTagGroups = null;
    if (href) void goto(href);
  }
  let eraseSheet = $state(false);
  let disguiseSheet = $state(false);
  /* What opening each sheet is. A sheet that is only a flag is set here; About's two hand-overs
     are not, because their rows close About first and the sheet arrives once it has gone. */
  const sheetOpeners: Record<SettingsSheet, () => void> = {
    mood: () => (moodSheet = true),
    accessibility: () => (a11ySheet = true),
    scales: () => (scalesSheet = true),
    tagGroups: () => (tagGroupsSheet = true),
    features: () => (featuresSheet = true),
    modes: () => (ui.raisedManager = 'modes'),
    disguiseApp: () => (disguiseSheet = true),
    erase: () => (eraseSheet = true),
    about: () => (aboutSheet = true),
    report: () => void openReportDirect(),
    whatChanged: () => (ui.whatChangedOpen = true)
  };
  /* The report from a search result: About is not open, so there is nothing to wait for. */
  async function openReportDirect() {
    reportFacts = await currentReportFacts();
    reportSheet = true;
  }
  let erasing = $state(false);
  let eraseError = $state('');
  /* The button's words and the failure line both change in place: the old
     and new share one grid cell and crossfade, so neither is cut. */
  const swapFade = (_node: Element) => fadeOnly(crossfadeDuration());

  /* The gates' reset, reached from here too: a journal in a mode with no gate -
     device-bound on the web, Unlocked on Android - had no way to be erased inside the app
     at all. resetApp reloads into setup, which states the result; it only returns here if
     the wipe failed. */
  async function confirmErase() {
    erasing = true;
    eraseError = '';
    try {
      await resetApp('erased');
    } catch (e) {
      console.error('the app reset failed', e);
      erasing = false;
      eraseError = m.reset_failed();
    }
  }

  /* The readings on the rows that open a sheet: what each is
     set to, so the hub says it without the sheet being opened. */
  let moodName = $derived(MOOD_PRESETS.find(([key]) => key === prefs.moodPreset)?.[1]());
  let a11yOn = $derived(
    [
      prefs.a11yTextSize !== 'normal' && m.a11y_text_size_reading({ size: TEXT_SIZE_PERCENT[prefs.a11yTextSize] }),
      prefs.a11yLegibilityBoost && m.a11y_legibility_boost(),
      prefs.a11yMotionReduce && m.a11y_motion_reduce_override()
    ]
      .filter(Boolean)
      .join(', ')
  );
  let enabledTagGroups = $derived(
    vocabulary.tagGroups
      .filter((g) => g.enabled)
      .map((g) => g.name)
      .join(', ')
  );

  async function setLanguage(v: string) {
    await setPreferenceDurably('language', v as typeof prefs.language);
    activateLanguagePreference();
  }

  function pickPalette(key: string) {
    if (prefs.palette !== key || isAppearancePending('palette')) changePalette(() => { prefs.palette = key; });
  }

  /* Reset appearance. One change, so one bloom when the palette or the theme moves; the rest
     (mood colours, the accessibility pack) land in the same frame. The toast carries the way
     back for as long as the toast lives, and undoing says that it worked as well. */
  function applyAppearance(next: AppearanceSnapshot) {
    const commit = () => writeAppearance(prefs, next);
    if (prefs.palette !== next.palette || prefs.theme !== next.theme) changePalette(commit);
    else commit();
  }

  function resetAppearance() {
    const before = readAppearance(prefs);
    if (!appearanceDiffers(before)) {
      toast(m.settings_reset_appearance_already(), { kind: 'saved' });
      return;
    }
    applyAppearance(appearanceDefaults());
    toast(m.settings_reset_appearance_done(), {
      kind: 'saved',
      actionLabel: m.delete_undo(),
      duration: 8000,
      onAction: () => {
        applyAppearance(before);
        toast(m.settings_reset_appearance_undone(), { kind: 'saved' });
      }
    });
  }

  function pickMoodPreset(key: string) {
    prefs.moodPreset = key;
  }


  const SITE_URL = 'https://engender.app/';
  let guideUrl = $derived(`${SITE_URL}${getLocale()}/guide/`);
  // The landing site publishes the repository's canonical policy in both languages.
  const SOURCE_URL = 'https://github.com/engender-app/engender';
  let privacyUrl = $derived(`${SITE_URL}${getLocale()}/privacy/`);

</script>

<div class="screen">
  <!-- Rule 7's third case, chrome. The title was hidden here until the field existed: a
       visible "Settings" sitting on the page directly above "Appearance" was two headers
       stacked, which a title on a block of the flag's colour is not - it is the shape every
       deep screen in the app already draws, and this screen was the one arriving with no
       top at all.

       Back to Today, since the phone's gear is in Today's foot, and through smartBack for
       the rail and for every deep link that reaches here. On the 1024px shell the control
       is dropped by components.css: from a fifth row at the rail's foot there is nothing
       for it to point at. -->
  <ScreenHeader title={m.nav_settings()} back="/" chrome class="settings-sun-header">
    {#snippet blindContent()}
      {#key activeFlag.dark}<FlagSun />{/key}
    {/snippet}
  </ScreenHeader>

  <!-- What changed's unread dot, said as well as shown (whatChanged/unread.ts). -->
  {#snippet unreadDot()}<span class="unread-dot" data-what-changed-dot={whatChangedUnread()} aria-hidden="true"></span>{#if whatChangedUnread()}<span class="visually-hidden">{m.what_changed_unread()}</span>{/if}{/snippet}

  <!-- The field sits on the page rather than in the header's field: the header here is the
       block with the breathing sun behind it, and a box on the sun is a box on a moving ground.
       The cross is ours for the reasons the hub's is (screens.css, `.search-box`). -->
  <div class="search-box settings-search">
    <Icon name="search" size={20} />
    <input
      class="search-input"
      bind:this={box}
      name="settings-q"
      type="search"
      placeholder={m.settings_find_placeholder()}
      aria-label={m.settings_find_placeholder()}
      autocomplete="off"
      autocapitalize="none"
      spellcheck="false"
      enterkeyhint="search"
      data-settings-search
      bind:value={query}
    />
    {#if searching}
      <button
        class="field-search-clear press"
        data-settings-search-clear
        aria-label={m.hub_search_clear()}
        transition:collapse={{ skip: leaving }}
        onclick={() => {
          query = '';
          box?.focus();
        }}
      >
        <Icon name="x" size={20} />
      </button>
    {/if}
  </div>

  <!-- The count is announced rather than seen: a live region in the document before its
       content changes, so the change is read out. With nothing found the notice says it, so
       the line is then only for the reader that cannot see it. -->
  <p class="settings-count" aria-live="polite">
    {#if searching}
      <span class="settings-count-line" class:visually-hidden={!found.length} transition:disclose={{ skip: leaving }}>{m.results_count({ count: found.length })}</span>
    {/if}
  </p>

  {#if searching}
    <div class="screen-part" data-settings-results transition:collapse={{ skip: leaving }}>
      {#if found.length}
        <div transition:disclose={{ skip: leaving }}>
          <ListCard role={foundRole}>
            {#each found as destination (destination.key)}
              {@const target = destination.target}
              <div class="rows-divide" transition:disclose={{ skip: leaving }}>
                <ListRow
                  key={`find-${destination.key}`}
                  icon={destination.icon}
                  title={destination.title()}
                  subtitle={destination.where()}
                  href={'href' in target ? target.href : undefined}
                  target={'external' in target ? '_blank' : undefined}
                  rel={'external' in target ? 'noreferrer' : undefined}
                  chevron={'href' in target && !('external' in target)}
                  onclick={'href' in target ? undefined : () => openFound(destination)}
                  data-settings-find={destination.key}
                >
                  {#snippet trailing()}
                    {#if 'external' in target}<Icon name="external" size={20} />{:else if !('href' in target)}<Icon name="chevronDown" size={20} />{/if}
                  {/snippet}
                </ListRow>
              </div>
            {/each}
          </ListCard>
        </div>
      {:else}
        <div transition:disclose={{ skip: leaving }}>
          <Notice icon="search" key="settings-search-none" title={m.no_results()} text={m.settings_find_none_body()} />
        </div>
      {/if}
    </div>
  {:else}
    <div class="screen-part" data-settings-index onintroend={areasArrived} transition:collapse={{ skip: leaving }}>
    <!-- Five named areas, every one open. They were three
         accordions, which hid most of the screen behind a tap and still ran
         to 3735px open at 390. Rows now carry a second line only where it is
         a reading - a value, a count, a state - and anything that is more
         than one control opens as a sheet from a row of its own, so the hub
         is a list of names and what each is set to. -->
    <SectionHeading text={m.settings_appearance()} />
    <!-- On the page rather than in a card, and with no dropdown in front of
         it: a flag is a block of its own (rule 13), the grid is the one setup
         draws (screens.css), and the card's padding left each flag too narrow
         for its name. The frame travels between flags (paletteRing). -->
    <div class="palette-grid" role="radiogroup" use:rovingRadio use:paletteRing aria-label={m.colour_palette()}>
      <span class="palette-selection-ring" aria-hidden="true"></span>
      {#each PALETTES as [key, label] (key)}
        <button
          class="palette-swatch press"
          class:is-active={prefs.palette === key}
          role="radio"
          aria-label={spokenPaletteName(label())}
          aria-checked={prefs.palette === key}
          data-palette-pick={key}
          onclick={() => pickPalette(key)}
        >
          <span class="swatch-preview" data-swatch={key}></span>
          <span class="swatch-name">{label()}</span>
        </button>
      {/each}
    </div>
    <ListCard role="chrome">
      <div class="kit-row settings-unit-row" style="cursor:default">
        <span class="kit-row-ico"><Icon name="sun" size={22} /></span>
        <span class="kit-row-text">
          <span class="kit-row-title">{m.theme()}</span>
        </span>
        <span class="kit-row-trail">
          <Segmented
            name={m.theme()}
            key="theme"
            compact
            options={[
              { value: 'system', label: m.theme_system() },
              { value: 'light', label: m.theme_light() },
              { value: 'dark', label: m.theme_dark() },
            ]}
            value={prefs.theme}
            onChange={(v) => {
              if (prefs.theme !== v || isAppearancePending('theme')) changeTheme(() => { prefs.theme = v as typeof prefs.theme; });
            }}
          />
        </span>
      </div>
      {#if platform() === 'android'}
        <div class="kit-row settings-unit-row" data-launcher-icon-shape>
          <span class="kit-row-ico settings-icon-preview">
            <LauncherIconPreview />
          </span>
          <span class="kit-row-text"><span class="kit-row-title">{m.settings_app_icon()}</span></span>
          <span class="kit-row-trail">
            <Segmented
              name={m.settings_app_icon()}
              key="launcher-icon-shape"
              compact
              options={[
                { value: 'current', label: m.settings_icon_current() },
                { value: 'round', label: m.settings_icon_round() }
              ]}
              value={prefs.launcherIconShape}
              onChange={(shape) => { prefs.launcherIconShape = shape as typeof prefs.launcherIconShape; }}
            />
          </span>
        </div>
      {/if}
      <ListRow key="mood-colours" icon="mood" title={m.mood_colours()} subtitle={moodName} fadeSwap chevron={false} onclick={() => (moodSheet = true)}>
        {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
      </ListRow>
      <!-- On the row, like the theme above it, rather than a row that opens a sheet holding
           the same three choices. -->
      <div class="kit-row settings-unit-row" style="cursor:default">
        <span class="kit-row-ico"><Icon name="globe" size={22} /></span>
        <span class="kit-row-text">
          <span class="kit-row-title">{m.language()}</span>
        </span>
        <span class="kit-row-trail">
          <Segmented
            name={m.language()}
            key="language"
            compact
            options={[
              { value: 'system', label: m.theme_system() },
              ...locales.map((code) => ({ value: code, label: endonym(code) })),
            ]}
            value={prefs.language}
            selectOnArrow={false}
            onChange={setLanguage}
          />
        </span>
      </div>
      <ListRow key="accessibility" icon="access" title={m.settings_accessibility_pack()} subtitle={a11yOn || m.settings_row_off()} fadeSwap chevron={false} onclick={() => (a11ySheet = true)}>
        {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
      </ListRow>
      <ListRow key="reset-appearance" icon="repeat" title={m.settings_reset_appearance()} chevron={false} onclick={resetAppearance} data-reset-appearance />
    </ListCard>

    <SectionHeading text={m.settings_tracking()} />
    <!-- What an entry asks and how it reads back. `data-settings-list` stays on
         this area: the walkthrough waits on it as the screen's own settle. -->
    <div data-settings-list>
      <ListCard role="chrome">
        <ListRow
          key="scales"
          icon="scales"
          title={m.gender_scales()}
          subtitle={tickedNames || m.scales_none_ticked()}
          chevron={false}
          onclick={() => (scalesSheet = true)}
        >
          <!-- SH-103: chevronDown ("opens in place") rather than chevronRight
               ("navigates away"), so a sheet-opening row no longer looks
               identical to the href rows around it. -->
          {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
        </ListRow>
        <ListRow key="tag-groups" icon="tag" title={m.tag_groups()} subtitle={enabledTagGroups || m.settings_row_off()} chevron={false} onclick={() => (tagGroupsSheet = true)}>
          {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
        </ListRow>
        <ListRow key="features" icon="eye" title={m.features_to_show()} chevron={false} onclick={() => (featuresSheet = true)}>
          {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
        </ListRow>
      </ListCard>
    </div>

    <SectionHeading text={m.settings_reminders()} />
    <!-- The app speaking up, and the words it uses when it does. -->
    <ListCard role="chrome">
      {#if !isWeb}
        <ListRow
          key="reminders"
          icon="bell"
          title={m.reminders()}
          subtitle={m.settings_reminders_sub({ count: String(activeReminders), state: prefs.checkInEnabled ? m.on() : m.off() })}
          href="/settings/reminders"
          chevron={false}
        >
          {#snippet trailing()}<Icon name="chevronRight" size={20} />{/snippet}
        </ListRow>
      {/if}
      <!-- One screen over the unprompted registry: what may show on Today and what may buzz
           the phone are two questions about the same list. `badge` rather than a second bell
           beside the reminders row, and not `zap`, which is battery optimisation in
           Permissions. -->
      <ListRow key="notifications" icon="badge" title={notificationsTitle()} href="/settings/notifications" />
    </ListCard>

    <SectionHeading text={m.settings_lists()} />
    <!-- The reference areas (ADR-0084): each is spent on other screens - the
         entry editor's chips, the body map, the bands behind the milestone
         rail - and created only here. Modes raise as a
         sheet without navigating away from this list. -->
    <ListCard role="chrome">
      <ListRow key="presentations" icon="palette" title={m.presentations_title()} chevron={false} onclick={() => (ui.raisedManager = 'modes')}>
        {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
      </ListRow>
      <ListRow key="body-regions" icon="figure" title={m.body_regions_group()} href="/settings/body-regions" />
      <ListRow key="eras" icon="era" title={m.eras_title()} href="/settings/eras" />
    </ListCard>

    <SectionHeading text={m.settings_privacy()} />
    <ListCard role="chrome">
      <ListRow key="security" icon="lock" title={m.settings_lock_row()} subtitle={lockLine} href="/settings/security" />
      <DisguiseSetting bind:open={disguiseSheet} />
      <ListRow
        key="export"
        icon="download"
        title={m.exp_title()}
        subtitle={backupLine}
        href="/settings/export"
      />
      <!-- Beside the lock: the list is the
           no-network claim made concrete, and setup's step promises this row
           is here. -->
      <ListRow key="permissions" icon="toggle" title={m.perms_screen_title()} href="/settings/permissions" />
      <ListRow key="trash" icon="trash" title={m.trash_title()} href="/settings/trash" />
      <ListRow key="journal-book" icon="book" title={m.journal_book_title()} href="/settings/journal-book" />
      <ListRow
        key="erase"
        icon="alert"
        title={m.erase_row()}
        chevron={false}
        onclick={() => (eraseSheet = true)}
      >
        {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
      </ListRow>
    </ListCard>

    <!-- No heading: these rows are about the app rather than a setting. -->
    <ListCard role="chrome">
      <ListRow key="support" icon="heart" title={m.support_row()} href="{SITE_URL}support" target="_blank" rel="noreferrer" chevron={false}>
        {#snippet trailing()}<Icon name="external" size={20} />{/snippet}
      </ListRow>
      <ListRow key="about" icon="info" title={m.about()} chevron={false} onclick={() => (aboutSheet = true)}>
        {#snippet trailing()}{@render unreadDot()}<Icon name="chevronDown" size={20} />{/snippet}
      </ListRow>
    </ListCard>

    <p class="muted small" style="text-align:center;margin-top:var(--space-5);max-inline-size:none">
      <span translate="no">{m.app_name()}</span>
    </p>
    </div>
  {/if}

  <Sheet bind:open={scalesSheet} title={m.gender_scales()}>
    <h3>{m.gender_scales()}</h3>
    <p class="muted small" style="margin-bottom:var(--space-3)">{m.scales_note()}</p>
    <!-- The same list the first run draws, built once. This one carries the
         way to a custom scale, because Settings is a place somebody can be
         sent away from and come back to. -->
    <ScaleChecklist ticked={prefs.activeScales} onToggle={toggleScale} addHref="/settings/dimension" />
  </Sheet>

  <Sheet bind:open={featuresSheet} title={m.features_to_show()}>
    <h3 id="settings-features-title">{m.features_to_show()}</h3>
    <p class="muted small">{m.features_to_show_sub()}</p>
    <div data-feature-visibility role="group" aria-labelledby="settings-features-title">
      {#if featureStates.value !== undefined}
        <FeatureVisibilityList {moduleEnabled} onModuleChange={changeModule} />
      {/if}
      <h4>{m.feature_filters_title()}</h4>
      <!-- Labels rather than divs, so a tap anywhere on a row reaches its
           switch, the way the first run's checkbox rows take one. A label
           is not a control itself: the switch stays the one thing focused
           and announced, under its own aria-label. -->
      <ListCard role="chrome">
        <label class="kit-row" data-genital-effects-toggle>
          <span class="kit-row-ico"><Icon name="sprout" size={22} /></span>
          <span class="kit-row-text">
            <span class="kit-row-title">{m.feature_genital_effects()}</span>
            <span class="kit-row-sub">{m.feature_genital_effects_sub()}</span>
          </span>
          <span class="kit-row-trail">
            <Switch
              checked={genitalEffectsOn}
              label={m.feature_genital_effects()}
              onChange={(on) => void journal.effectCategories.setCategoryEnabled('genital', on)}
            />
          </span>
        </label>
        <label class="kit-row" data-sexual-effects-toggle>
          <span class="kit-row-ico"><Icon name="heart" size={22} /></span>
          <span class="kit-row-text">
            <span class="kit-row-title">{m.feature_sexual_effects()}</span>
            <span class="kit-row-sub">{m.feature_sexual_effects_sub()}</span>
          </span>
          <span class="kit-row-trail">
            <Switch
              checked={sexualEffectsOn}
              label={m.feature_sexual_effects()}
              onChange={(on) => void journal.effectCategories.setCategoryEnabled('sexual', on)}
            />
          </span>
        </label>
        <label class="kit-row" data-cycle-tracking-toggle>
          <span class="kit-row-ico"><Icon name="calendar" size={22} /></span>
          <span class="kit-row-text">
            <span class="kit-row-title">{m.cycle_tracking_toggle_title()}</span>
            <span class="kit-row-sub">{m.feature_cycle_tracking_sub()}</span>
            {#if prefs.cycleTrackingChoice === null}
              <span class="kit-row-sub" data-cycle-explanation transition:collapse>{m.cycle_tracking_toggle_sub()}</span>
            {/if}
          </span>
          <span class="kit-row-trail">
            <Switch
              checked={cycleShown}
              disabled={prefs.cycleTrackingChoice === null && cycleEpisodes.value === undefined}
              label={m.cycle_tracking_toggle_title()}
              onChange={(v) => {
                prefs.cycleTrackingChoice = v;
              }}
            />
          </span>
        </label>
      </ListCard>
    </div>
    {#if featureError}<p role="alert">{featureError}</p>{/if}
    <button class="btn btn-ghost" data-features-close onclick={() => (featuresSheet = false)}>{m.close()}</button>
  </Sheet>

  <Sheet bind:open={eraseSheet} title={m.erase_row()}>
    <h3>{m.erase_row()}</h3>
    <!-- The gates' confirmation (JournalGate, SessionUnlock), said from
         inside a journal that opens: the loss stated first, what an archive
         brings back, and how old the last one is, with the way to make one
         before anything goes. -->
    <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
      <Icon name="alert" size={20} />
      <div class="notice-body">
        <span class="notice-title">{m.erase_no_undo()}</span>
        {m.reset_offer_archive_password()}
      </div>
    </div>
    <ListCard role="chrome">
      <ListRow
        key="erase-backup"
        icon="download"
        title={m.erase_backup_first()}
        subtitle={backupLine}
        href="/settings/export"
      />
    </ListCard>
    <!-- Held at one line whether or not a wipe has failed; a longer
         sentence grows it through resize rather than pushing the buttons
         down in one frame. -->
    <p class="erase-status small" role="alert" data-erase-failed use:resize>
      {#key eraseError}<span transition:swapFade>{eraseError}</span>{/key}
    </p>
    <div class="stack-3">
      <button class="btn btn-danger" data-confirm-reset disabled={erasing} onclick={confirmErase}>
        <!-- Both labels sit in the cell unseen, so the button keeps the
             width of the longer one, and the shown one crossfades. -->
        <span class="swap-cell">
          <span class="swap-sizer" aria-hidden="true">{m.reset_confirm()}</span>
          <span class="swap-sizer" aria-hidden="true">{m.reset_running()}</span>
          {#key erasing}<span transition:swapFade>{erasing ? m.reset_running() : m.reset_confirm()}</span>{/key}
        </span>
      </button>
      <button class="btn btn-ghost" disabled={erasing} onclick={() => (eraseSheet = false)}>
        <span>{m.erase_keep()}</span>
      </button>
    </div>
  </Sheet>

  <Sheet bind:open={moodSheet} title={m.mood_colours()}>
    <h3>{m.mood_colours()}</h3>
    <div class="mood-preset-grid" role="radiogroup" use:rovingRadio aria-label={m.mood_colours()}>
      {#each MOOD_PRESETS as [key, label] (key)}
        <button
          class="palette-swatch press"
          class:is-active={prefs.moodPreset === key}
          role="radio"
          aria-checked={prefs.moodPreset === key}
          data-mood-preset-pick={key}
          onclick={() => pickMoodPreset(key)}
        >
          <span class="swatch-preview" data-mood-swatch={key}></span>
          <span class="swatch-name">{label()}</span>
        </button>
      {/each}
    </div>
  </Sheet>

  <Sheet bind:open={a11ySheet} title={m.settings_accessibility_pack()}>
    <h3>{m.settings_accessibility_pack()}</h3>
    <div class="stack-3">
      <div class="stack-3">
        <span class="kit-row-title" id="text-size-name">{m.a11y_text_size()}</span>
        <TextSizeChoice
          aria-labelledby="text-size-name"
          value={prefs.a11yTextSize}
          onChange={(v) => {
            prefs.a11yTextSize = v;
          }}
        />
      </div>
      <div class="spread">
        <span class="kit-row-text">
          <span class="kit-row-title">{m.a11y_legibility_boost()}</span>
        </span>
        <Switch
          checked={prefs.a11yLegibilityBoost}
          label={m.a11y_legibility_boost()}
          onChange={(v) => {
            prefs.a11yLegibilityBoost = v;
          }}
        />
      </div>
      <div class="spread">
        <span class="kit-row-text">
          <span class="kit-row-title">{m.a11y_motion_reduce_override()}</span>
          <span class="kit-row-sub">{m.a11y_motion_reduce_override_sub()}</span>
        </span>
        <Switch
          checked={prefs.a11yMotionReduce}
          label={m.a11y_motion_reduce_override()}
          onChange={(v) => {
            prefs.a11yMotionReduce = v;
          }}
        />
      </div>
    </div>
  </Sheet>

  <Sheet bind:open={tagGroupsSheet} title={m.tag_groups()} onClosed={tagGroupsClosed}>
    <h3>{m.tag_groups()}</h3>
    <div class="stack-3">
      {#each vocabulary.tagGroups as g (g.key)}
        <div class="spread">
          <span class="kit-row-title">{g.name}</span>
          <Switch checked={g.enabled} label={m.settings_taggroup_switch({ group: g.name })} onChange={(v) => journal.tags.setGroupEnabled(g.key, v)} />
        </div>
      {/each}
      <a class="manage-tags-link" href="/settings/tags" onclick={(event) => leaveTagGroupsFor(event, '/settings/tags')}>{m.manage_tags()} <Icon name="chevronRight" size={16} /></a>
    </div>
  </Sheet>

  <Sheet bind:open={aboutSheet} title={m.about()} onClosed={aboutClosed}>
    <div class="about-content">
      <header class="about-identity">
        <!-- The logotype, in the flag this person picked: the white tile and its black edge
             beside the name, in the proportions app.css's.lockup sets, scaled to 32px. The
             tile's edge is not optional anywhere the drawing has an outside. The unlocked
             About sheet keeps both the mark and app name. -->
        <h2 class="lockup about-lockup" translate="no">
          <Mark size={40} crop="tile" /><span class="lockup-word">{m.app_name()}</span>
        </h2>
        <p class="about-version">
          {m.version()}
          <span translate="no" data-app-version>{__APP_VERSION__}</span>
        </p>
      </header>

      <p class="about-license">{m.about_license()}</p>

      <div class="about-credits">
        <p class="about-attribution">{m.about_attribution()}</p>
        <p class="about-thanks">{m.about_thanks()}</p>
      </div>

      <!-- A list rather than the two buttons it was: five ways out of a sheet read as rows,
           the shape About screens settle on (Spotify's Third-party licences, Shop's
           Licenses), and a grid of five leaves one button alone on its last line. The four
           that leave the app say so at their trailing edge, where the one that stays in it
           keeps the chevron every Settings row carries. -->
      {#snippet external()}<Icon name="external" size={20} />{/snippet}
      <nav class="about-links" aria-label={m.about()}>
        <ListCard role="chrome">
          <ListRow key="about-guide" icon="book" title={m.about_guide_link()} href={guideUrl} target="_blank" rel="noreferrer" chevron={false} trailing={external} />
          <ListRow key="about-site" icon="globe" title={m.about_site_link()} href={SITE_URL} target="_blank" rel="noreferrer" chevron={false} trailing={external} />
          <ListRow key="about-privacy" icon="shield" title={m.about_privacy_link()} href={privacyUrl} target="_blank" rel="noreferrer" chevron={false} trailing={external} data-about-link="privacy" />
          <ListRow key="about-source" icon="code" title={m.about_source_link()} href={SOURCE_URL} target="_blank" rel="noreferrer" chevron={false} trailing={external} data-about-link="source" />
          <ListRow key="about-licences" icon="note" title={m.licences_title()} href="/settings/licences" data-about-link="licences" />
        </ListCard>
      </nav>

      <CheckForUpdatesRow />

      <ListCard role="chrome">
        {#if hasNotes}
          <ListRow key="about-what-changed" icon="sparkle" title={m.what_changed()} chevron={false} onclick={openWhatChanged} data-about-what-changed>
            {#snippet trailing()}{@render unreadDot()}<Icon name="chevronDown" size={20} />{/snippet}
          </ListRow>
        {/if}
        <ListRow key="about-report" icon="envelope" title={m.problem_report()} chevron={false} onclick={openReport} data-about-report>
          {#snippet trailing()}<Icon name="chevronDown" size={20} />{/snippet}
        </ListRow>
      </ListCard>
    </div>
  </Sheet>

  <ProblemReportSheet bind:open={reportSheet} facts={reportFacts} />
</div>

<style>
  .settings-count {
    font-size: var(--text-sm);
    color: var(--text-2);
    margin: 0;
  }
  :global(.screen) > .settings-count {
    margin-bottom: 0;
  }
  .settings-count-line {
    display: block;
    margin-bottom: var(--space-5);
  }

  @container app (max-width: 239px) {
    [data-feature-visibility] .kit-row-ico {
      display: none;
    }
  }

  /* Keep the full breathing sun clear of Settings' bottom edge. */
  :global(.screen > .settings-sun-header:has(.sun) > .screen-field) {
    min-height: calc(175px * var(--sun-scale, 1) * var(--sun-breathe-scale));
  }

  /* The one row on the hub that destroys something says so in its type,
     the way .btn-danger does. Its icon square stays the block of the page
     every chrome row draws. */
  :global([data-list-row='erase'] .kit-row-title) {
    color: var(--danger);
  }

  /* Room for the one sentence a failed wipe leaves, held whether or not
     there is one so the buttons under it never move. */
  .swap-cell {
    display: inline-grid;
  }
  .swap-cell > * {
    grid-area: 1 / 1;
  }
  .swap-sizer {
    visibility: hidden;
  }

  .erase-status {
    display: grid;
    min-height: 1.25rem;
    margin: var(--space-2) 0;
    color: var(--danger);
  }
  .erase-status > * {
    grid-area: 1 / 1;
  }

  .settings-icon-preview {
    background: transparent;
    border: 0;
  }
  .about-content {
    display: grid;
    gap: var(--space-4);
  }

  .about-identity {
    display: grid;
    gap: var(--space-2);
    padding: var(--space-4);
    border: 1px solid var(--outline);
    border-radius: var(--r-block);
    background: color-mix(in oklab, var(--accent) 9%, var(--surface));
  }

  .about-lockup {
    margin: 0;
    font-size: 2rem;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }

  .about-version {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-2);
    margin: 0;
    color: var(--text-2);
    font-size: var(--text-sm);
  }

  [data-app-version] {
    padding: 2px var(--space-2);
    border-radius: var(--r-block);
    background: var(--surface-2);
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }

  .about-credits {
    display: grid;
    gap: var(--space-1);
  }

  .about-thanks {
    margin: 0;
    color: var(--text-2);
    font-size: var(--text-xs);
    line-height: 1.5;
  }

  .about-license,
  .about-attribution {
    margin: 0;
    color: var(--text-2);
    font-size: var(--text-sm);
    line-height: 1.55;
  }

  /* The frame that travels between flags: the chosen block's own 3px
     --text frame (screens.css), lifted off the block and moved, so a pick
     reads as the one frame going somewhere rather than one going out and
     another coming in. paletteRing sizes it to the block. */
  .palette-selection-ring {
    position: absolute;
    top: 0;
    left: 0;
    border: 3px solid var(--text);
    border-radius: var(--r-block);
    box-sizing: border-box;
    pointer-events: none;
    opacity: 0;
    z-index: 1;
  }

  .palette-selection-ring:global(.is-placed) {
    opacity: 1;
    transition: transform var(--dur-slow) var(--ease-in-out);
  }

  :global(html[data-palette-transition]) .palette-selection-ring {
    transition: none;
  }

  :global(.palette-grid:has(.palette-selection-ring.is-placed) .palette-swatch.is-active .swatch-preview) {
    outline-color: transparent;
  }
</style>
