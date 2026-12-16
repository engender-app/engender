<script lang="ts">
  import { intlLocale } from '#lib/data/dates.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { runExport, type ExportPath } from '#lib/data/archive/backup.ts';
  import { PLAIN_AREA_KEYS, PLAIN_CSV_AREAS, plainScopeCounts, type BookArea, type PlainScope } from '#lib/data/archive/plain.ts';
  import { customInclusiveRange, dateInputValueFromEpochDay, epochDayFromDateInputValue, ongoingWindowRange, todayEpochDay } from '#lib/data/epochDay.ts';
  import { JOURNAL_BOOK_DEFAULT_INCLUSION, JOURNAL_BOOK_INCLUSION_KEYS } from '#lib/data/journal/journalBook.ts';
  import type { ArchiveJournal } from '#lib/data/archive/payload.ts';
  import PlainScopePicker from '#lib/components/PlainScopePicker.svelte';
  import SecretInput from '#lib/components/SecretInput.svelte';
  import { runNativeAutoExport } from '#lib/data/archive/native-auto-export.ts';
  import { nativeAutoExport, type AutoExportStatus, type FolderSyncOutcome } from '#lib/data/archive/native-auto-export-bridge.ts';
  import { backupAgeDays, backupStanding } from '#lib/data/backupHealth.ts';
  import { preferencesAttached, prefs } from '#lib/data/prefs/store.svelte.ts';
  import { disclose, resize } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, fadeOnly, scrollBehavior } from '#lib/motion/tokens.ts';
  import { archivePasswordProblem } from '#lib/data/archive/password.ts';
  import { changeBackupPassword, checkBackupNow, journalBackupPasswordDoor } from '#lib/data/archive/backup-password.ts';
  import { askFolderAccess, folderAccess, type FolderAccess } from '#lib/data/archive/web-folder-backup.ts';
  import {
    folderPickerAvailable,
    loadBackupDestination,
    loadFolderSync,
    pickBackupFolder,
    saveBackupDestination,
    setFolderSyncEnabled,
    type WebBackupDestination
  } from '#lib/data/archive/web-backup-destination.ts';
  import { backUpToWebFolder, checkWebBackupNow, onWebBackupChange } from '#lib/data/archive/web-backup-scheduler.ts';
  import { MIN_PASSPHRASE_LENGTH } from '#lib/data/journal-passphrase.ts';
  import { exportFailureMessage, importFailureMessage, verifyFailureMessage } from '#lib/data/vocabulary/archiveErrorLabels.ts';
  import type { PickedArchive } from '#lib/data/archive/pick.ts';
  import {
    pickForRestore,
    restoreGuard,
    runRestore,
    runVerify,
    type RestoreFailureKind
  } from '#lib/data/journal/restoreFlow.ts';
  import type { DaylioPreview } from '#lib/data/archive/daylio.ts';
  import { DaylioBackupError, type DaylioBackupPreview, type DaylioSkipKind } from '#lib/data/archive/daylioBackup.ts';
  import { normalizePhoto } from '#lib/data/photos/normalize.ts';
  import { recognizeSource, type ArchiveSource } from '#lib/data/archive/sources.ts';
  import { IMPORT_FILE_SIZE_CEILING_BYTES } from '#lib/data/archive/zipReader.ts';
  import { checkDaylioCsvFileSize, ImportTooLargeError } from '#lib/data/archive/daylioInputBudget.ts';
  import type { ArchiveImportLogRecord } from '#lib/data/archive/payload.ts';
  import { chooseFiles } from '#lib/data/fileDialog.ts';
  import { dimensionName, moodName, tagLabel } from '#lib/data/vocabulary/labels.ts';
  import { journalBookPartName } from '#lib/data/vocabulary/journalBookLabels.ts';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import Icon from '#lib/components/Icon.svelte';
  import Progress from '#lib/components/Progress.svelte';
  import { createProgress } from '#lib/components/progress.svelte.ts';
  import type { RestoreProgress } from '#lib/data/journal/restore.ts';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import Segmented from '#lib/components/Segmented.svelte';
  import { rovingRadio } from '#lib/components/rovingRadio.ts';
  import Sheet from '#lib/components/Sheet.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { isNative } from '#lib/platform.ts';
  import { onMount } from 'svelte';
  import { periodicCheck } from '#lib/data/backgroundSchedulers.ts';

  let native = $derived(isNative());
  /* The web build's folder block: Chrome and Edge, which have the folder picker. Elsewhere
     the block is absent and the manual export above is the backup (ADR-0063). */
  const webFolder = !isNative() && folderPickerAvailable();
  const webPasswordDoor = journalBackupPasswordDoor(journal.archive);
  let backupAge = $derived(backupAgeDays(prefs.lastBackupAt));
  let standing = $derived(backupStanding(prefs.lastBackupAt));
  /* The last-backup mark comes and goes on this screen: a first export puts
     a tick where there was none, a fresh one replaces the stale mark. Both
     fade in place rather than cut in one frame. The leaving one is out of
     the accessibility tree from its first frame, so a screen reader never
     reads "Time for a new backup" beside "today" while it fades. */
  const markFade = (_node: Element) => fadeOnly(crossfadeDuration());
  const markLeave = (node: Element) => {
    node.setAttribute('aria-hidden', 'true');
    return fadeOnly(crossfadeDuration());
  };
  let verifiedAge = $derived(backupAgeDays(prefs.lastVerifiedAt));

  let expPass = $state('');
  let impPass = $state('');
  let impMode = $state<'merge' | 'replace'>('merge');
  /* Replace asks first. It used to run straight from the Import button with a muted note as
     its only warning, the one action in the app that throws a whole journal away on a
     single tap. Merge only adds, so it still runs at once. */
  let replaceSheet = $state(false);
  /* Set by the sheet's "Make a backup first" row, and read once the sheet
     has gone: the screen is locked while it is up, so the scroll to the
     export password has to wait for it to leave. */
  let backupAfterSheet = false;
  /* The erase sheet's backup row says the same (Settings), in the same
     words. */
  let backupLine = $derived(
    backupAge != null ? m.settings_backup_age({ days: m.n_days({ count: backupAge }) }) : m.settings_backup_none()
  );
  const IMPORT_MODES = [
    { value: 'merge', title: m.imp_mode_merge, sub: m.imp_merge_note },
    { value: 'replace', title: m.imp_mode_replace, sub: m.imp_mode_replace_sub }
  ] as const;
  let picked = $state<PickedArchive | null>(null);
  let importing = $state(false);
  let verifying = $state(false);
  let impError = $state('');
  /* Walkthrough handle for which catalogued sentence impError holds, so the
     suite can tell import failures apart without matching on the wording
     itself (ADR: the walkthrough grips handles, never wording). The kinds
     are restoreFlow.ts's, which is where the guards and the archive's own
     five now sit in one union; '' is this screen's "nothing has gone wrong
     yet" and belongs to the field rather than to the flow. */
  let impErrorKind = $state<RestoreFailureKind | ''>('');
  let plainSheet = $state<'csv' | 'json' | null>(null);
  /* The plain sheet's choice between the whole journal, as it always was, and a slice of it.
     It starts on the whole and on the journal book's own defaults for what a slice holds, so
     the one-tap export is still one tap. */
  let sliceOn = $state(false);
  let sliceStart = $state('');
  let sliceEnd = $state('');
  let sliceAreas = $state<Partial<Record<BookArea, boolean>>>({});
  /* The journal the sheet counts a slice from, read once the first time a slice is asked for. */
  let sliceJournal = $state.raw<ArchiveJournal | null>(null);
  const sliceAvailable = $derived(plainSheet === 'csv' ? PLAIN_CSV_AREAS : PLAIN_AREA_KEYS);
  const sliceRange = $derived(customInclusiveRange(epochDayFromDateInputValue(sliceStart), epochDayFromDateInputValue(sliceEnd)));
  const sliceScope = $derived<PlainScope | null>(
    sliceOn && sliceRange
      ? { range: sliceRange, areas: JOURNAL_BOOK_INCLUSION_KEYS.filter((k): k is BookArea => sliceAvailable.includes(k as BookArea) && !!sliceAreas[k as BookArea]) }
      : null
  );
  const sliceCounts = $derived(sliceJournal && sliceScope ? plainScopeCounts(sliceJournal, sliceScope) : null);
  const sliceNothing = $derived(sliceOn && (!sliceScope || sliceCounts === null || sliceScope.areas.length === 0 || (sliceCounts !== null && sliceScope.areas.every((a) => sliceCounts[a] === 0))));
  $effect(() => {
    if (!sliceOn || sliceJournal) return;
    let live = true;
    journal.archive.snapshot().then((s) => { if (live) sliceJournal = s.journal; });
    return () => { live = false; };
  });
  /* Opened afresh each time, on the whole journal: a slice chosen for one file does not
     quietly narrow the next. */
  function resetSlice() {
    const day = todayEpochDay();
    const window = ongoingWindowRange(day, 365);
    sliceOn = false;
    sliceStart = dateInputValueFromEpochDay(window.start);
    sliceEnd = dateInputValueFromEpochDay(day);
    sliceAreas = Object.fromEntries(JOURNAL_BOOK_INCLUSION_KEYS.map((k) => [k, JOURNAL_BOOK_DEFAULT_INCLUSION[k]]));
    sliceJournal = null;
  }
  function openPlain(format: 'csv' | 'json') {
    resetSlice();
    plainSheet = format;
  }
  /* How a journal gets to another device: the steps, and what a backup leaves behind. */
  let moveSheet = $state(false);
  /* One Daylio sheet for both of Daylio's files. Which preview is set says
     which file was picked: a CSV export or a .daylio backup. */
  let daylioSheet = $state(false);
  let daylioName = $state('');
  let daylioError = $state('');
  let daylioPreview = $state.raw<DaylioPreview | null>(null);
  let daylioImporting = $state(false);
  let backupPreview = $state.raw<DaylioBackupPreview | null>(null);
  let backupImporting = $state(false);
  let importLog = $state.raw<ArchiveImportLogRecord[]>([]);
  let exportWarningOpen = $state(false);
  /* Which export is under way, or null. Not a boolean: the encrypted
     button says what it is doing, and it is not encrypting when the CSV
     is what someone asked for. */
  let running = $state<ExportPath | null>(null);
  let autoDestination = $state<string | null>(null);
  let autoDestinationUri = $state<string | null>(null);
  let autoLastSuccessAt = $state<number | null>(null);
  let autoLastFailureAt = $state<number | null>(null);
  let autoLastFailureReason = $state<string | null>(null);
  let autoHasPassword = $state(false);
  let autoBusy = $state(false);
  /* The first status read has landed, and a frame has passed since. The block's status
     waits for the first (nothing is painted that the read then replaces) and opens in place
     only after the second, so a block that opens already set up lays it out at once. */
  let autoLoaded = $state(false);
  let autoSettled = $state(false);
  /* The status and "Back up now" lead the block only once there is something to back up;
     until then the settings that make a backup possible come first. */
  const autoReady = $derived(autoLoaded && autoDestinationUri !== null && autoHasPassword && prefs.autoExportEnabled);

  /* Five bars for six operations.
     Import and verify share one because they share their two buttons and
     cannot run at once; everything else has its own place on the screen.
     Each carries a label beside it because these operations move between
     stages a percentage alone would not explain - "72%" of copying photos
     and "72%" of writing rows are the same number about different work. */
  const exportProgress = createProgress();
  let exportLabel = $state('');
  const autoProgress = createProgress();
  let autoLabel = $state('');
  const importProgress = createProgress();
  let importLabel = $state('');
  const daylioProgress = createProgress();
  const backupProgress = createProgress();
  let backupLabel = $state('');

  /** One restore's two stages as a sentence and a fraction, shared by the
      two operations that go through restore.ts with files to write. The
      first stage's wording is the caller's, because what arrives is not
      the same thing twice: an archive's photos are copied in, a Daylio
      backup's are re-encoded on the way (archive.ts). The second stage is
      rows either way, so it is not a parameter. */
  const restoreWatcher =
    (
      run: ReturnType<typeof createProgress>,
      setLabel: (label: string) => void,
      whileWritingFiles: () => string
    ) =>
    (progress: RestoreProgress) => {
      setLabel(progress.stage === 'files' ? whileWritingFiles() : m.imp_running_rows());
      run.report(progress.done, progress.total);
    };

  const done: Record<ExportPath, () => string> = {
    encrypted: m.exp_done_encrypted,
    csv: m.exp_done_csv,
    json: m.exp_done_json
  };

  /* The floor lives in archive/password.ts and the wording lives here, sharing the journal
     passphrase's too-short line. An empty field is allowed: the warning then says the file
     opens for anyone instead of asking to keep a password. Its wording is fixed when the
     sheet opens, so typing behind a closing sheet does not rewrite it. */
  let exportWithoutPassword = $state(false);

  function openExportWarning() {
    const problem = archivePasswordProblem(expPass);
    if (problem === 'too-short') {
      toast(m.pp_too_short({ min: String(MIN_PASSPHRASE_LENGTH) }));
      return;
    }
    exportWithoutPassword = problem === 'missing';
    exportWarningOpen = true;
  }

  function stampText(at: number | null): string {
    if (at == null) return m.exp_last_backup_never();
    return new Date(at).toLocaleString(intlLocale());
  }

  let autoSnapshotAt = $state<number | null>(null);
  let autoStagedAt = $state<number | null>(null);
  let autoDeferredAt = $state<number | null>(null);
  /* Folder sync: this device's own switch, and how the last archive from another device
     ended. */
  let autoFolderSync = $state(false);
  let autoFolderOutcome = $state<FolderSyncOutcome | null>(null);
  let autoFolderAt = $state<number | null>(null);
  /* Which wording the line under the switch shows, and whether the switch
     shows at all. Both wait for the first status read, so nothing is painted
     that the read then replaces: the switch takes its state while hidden,
     with its own transition off, and fades in a frame later rather than
     sliding from off to on as the screen arrives. */
  let autoFolderLoaded = $state(false);
  /* On the web, a switch that is on while the browser no longer grants the folder says so
     here: sync cannot look until a click allows the folder again. */
  const folderSyncState = $derived.by(() =>
    !autoFolderLoaded ? null
      : autoFolderSync && webLost ? 'needs-access'
      : autoFolderOutcome == null || autoFolderAt == null ? 'never'
      : autoFolderOutcome === 'merged' || autoFolderOutcome === 'wrong-password' || autoFolderOutcome === 'no-space'
        ? autoFolderOutcome
      : 'failed'
  );
  const folderWhen = $derived(stampText(autoFolderAt));
  const autoFolderLine = $derived(
    !autoLoaded ? '' : (autoDestination ?? (autoDestinationUri ? m.exp_auto_destination_chosen() : m.exp_auto_destination_missing()))
  );

  function applyAutoStatus(status: AutoExportStatus) {
    prefs.autoExportEnabled = status.enabled;
    prefs.autoExportSchedule = status.schedule;
    autoDestination = status.destinationLabel;
    autoDestinationUri = status.destinationUri;
    autoHasPassword = status.hasPassword;
    autoLastSuccessAt = status.lastSuccessAt;
    autoSnapshotAt = status.lastSnapshotAt ?? null;
    autoStagedAt = status.stagedSnapshotAt ?? null;
    autoDeferredAt = status.deferredAt ?? null;
    autoLastFailureAt = status.lastFailureAt;
    autoLastFailureReason = status.lastFailureReason;
    applyFolderSync(status.folderSync ?? false, status.folderLastOutcome ?? null, status.folderLastAt ?? null);
  }

  /* The switch takes its state while hidden, then fades in a frame later (autoFolderLoaded). */
  function applyFolderSync(enabled: boolean, outcome: FolderSyncOutcome | null, at: number | null) {
    autoFolderSync = enabled;
    autoFolderOutcome = outcome;
    autoFolderAt = at;
    if (!autoFolderLoaded) requestAnimationFrame(() => requestAnimationFrame(() => (autoFolderLoaded = true)));
    if (!autoLoaded) {
      autoLoaded = true;
      requestAnimationFrame(() => (autoSettled = true));
    }
  }

  async function refreshAutoStatus() {
    if (!native) return;
    try {
      applyAutoStatus(await nativeAutoExport.status());
    } catch (error) {
      console.error('could not read auto-export status', error);
      toast(m.exp_auto_config_failed());
    }
  }

  async function configureAutoExport(enabled: boolean, schedule: 'weekly' | 'monthly') {
    if (!native) return;
    autoBusy = true;
    try {
      const status = await nativeAutoExport.configure({ enabled, schedule });
      applyAutoStatus(status);
      if (enabled && !status.enabled && !status.destinationUri) toast(m.exp_auto_pick_destination_first());
    } catch (error) {
      console.error('could not configure auto-export', error);
      toast(m.exp_auto_config_failed());
    } finally {
      autoBusy = false;
    }
  }

  /* The backup password is set and changed here and nowhere else. It used to be taken from
     the export field by the switch and by "Back up now", silently, so a typo became the
     password of every later backup. Now it is typed twice in its own sheet and says when it
     has worked. */
  let passwordSheet = $state(false);
  let newBackupPass = $state('');
  let repeatBackupPass = $state('');
  let passwordError = $state('');
  let passwordErrorAt = $state<'new' | 'repeat' | null>(null);
  let passwordSaving = $state(false);
  /* Turning the schedule on with no password opens the sheet first, and the
     switch goes on only once a password is saved. */
  let enableAfterPassword = false;

  let sheetChanging = $state(false);

  function openPasswordSheet(enableAfter = false) {
    sheetChanging = autoHasPassword;
    newBackupPass = '';
    repeatBackupPass = '';
    passwordError = '';
    passwordErrorAt = null;
    enableAfterPassword = enableAfter;
    passwordSheet = true;
  }

  function clearPasswordError() {
    passwordError = '';
    passwordErrorAt = null;
  }

  async function saveBackupPassword(event: SubmitEvent) {
    event.preventDefault();
    if (passwordSaving) return;
    passwordSaving = true;
    try {
      const result = await changeBackupPassword(newBackupPass, repeatBackupPass, webFolder ? webPasswordDoor : undefined);
      if (result !== 'saved') {
        passwordErrorAt = result === 'mismatch' ? 'repeat' : 'new';
        passwordError =
          result === 'missing'
            ? m.exp_password_first()
            : result === 'too-short'
              ? m.pp_too_short({ min: String(MIN_PASSPHRASE_LENGTH) })
              : m.exp_backup_password_mismatch();
        return;
      }
      autoHasPassword = true;
      passwordSheet = false;
      if (webFolder) checkWebBackupNow();
      toast(sheetChanging ? m.exp_backup_password_changed_toast() : m.exp_backup_password_saved_toast());
      if (enableAfterPassword) {
        prefs.autoExportEnabled = true;
        await configureAutoExport(true, prefs.autoExportSchedule);
      }
    } catch (error) {
      console.error('could not store the backup password', error);
      passwordErrorAt = null;
      passwordError = m.exp_auto_config_failed();
    } finally {
      passwordSaving = false;
      enableAfterPassword = false;
    }
  }

  async function setAutoEnabled(enabled: boolean) {
    if (enabled && !autoHasPassword) {
      // The switch stays off until the sheet has a password behind it.
      prefs.autoExportEnabled = false;
      openPasswordSheet(true);
      return;
    }
    prefs.autoExportEnabled = enabled;
    await configureAutoExport(enabled, prefs.autoExportSchedule);
  }

  async function setFolderSync(enabled: boolean) {
    if (webFolder) return setWebFolderSync(enabled);
    if (!native) return;
    autoFolderSync = enabled;
    try {
      applyAutoStatus(await nativeAutoExport.configureFolderSync({ enabled }));
    } catch (error) {
      console.error('could not configure folder sync', error);
      autoFolderSync = !enabled;
      toast(m.exp_auto_config_failed());
    }
  }

  async function setAutoSchedule(value: string) {
    const schedule = value === 'monthly' ? 'monthly' : 'weekly';
    prefs.autoExportSchedule = schedule;
    await configureAutoExport(prefs.autoExportEnabled, schedule);
  }

  async function pickAutoDestination() {
    if (!native || autoBusy) return;
    autoBusy = true;
    try {
      const result = await nativeAutoExport.pickDestination();
      if (!result.picked) return;
      await refreshAutoStatus();
      toast(m.exp_auto_destination_saved());
    } catch (error) {
      console.error('could not pick auto-export destination', error);
      toast(m.exp_auto_config_failed());
    } finally {
      autoBusy = false;
    }
  }

  /* Not autoBusy: the check is one bridge call, and a refusal would flash
     the button to "Backing up…" and back for a backup that never started. */
  let checkingPassword = false;

  async function backupNowToDestination() {
    if (!native || autoBusy || checkingPassword) return;
    checkingPassword = true;
    try {
      /* The saved password is what the backup is sealed with. A password in the export
         field is only compared with it: a mismatch is refused, never saved over it. */
      const check = await checkBackupNow(expPass);
      if (!check.ok) {
        if (check.problem === 'no-password') openPasswordSheet();
        else toast(m.exp_backup_password_wrong(), { kind: 'failed' });
        return;
      }
    } catch (error) {
      console.error('could not check the backup password', error);
      toast(m.exp_auto_failed());
      return;
    } finally {
      checkingPassword = false;
    }

    autoBusy = true;
    /* Not exp_auto_running(): the button above already says that while it
       is disabled, and a bar repeating its button says nothing the button
       has not. It names the half that is running instead. */
    autoLabel = m.exp_running_packing();
    const stop = new AbortController();
    autoProgress.start({ onCancel: () => stop.abort() });
    try {
      const snapshot = await journal.archive.snapshot();
      const snapshotAt = Date.now();
      const result = await runNativeAutoExport(
        {
          snapshot,
          snapshotAt,
          preferences: prefs
        },
        {
          recordBackup: (at) => {
            prefs.lastBackupAt = at;
            prefs.backupNoticeDismissedAt = null;
          },
          recordVerified: (at) => {
            prefs.lastVerifiedAt = at;
          },
          watch: {
            signal: stop.signal,
            onProgress: (done, total) => {
              /* Count packed entries. The bridge transfer and SAF write have no
                 measurable unit, so switch to the indeterminate sweep
                 and name the stage. */
              if (done === total) {
                autoLabel = m.exp_auto_running_writing();
                autoProgress.report(0, 0);
                return;
              }
              autoProgress.report(done, total);
            }
          }
        }
      );

      if (result.outcome === 'ok') {
        await autoProgress.finish();
        toast(m.exp_auto_saved_toast());
      } else if (result.outcome === 'needs-destination') {
        autoProgress.abandon();
        toast(m.exp_auto_reselect_needed());
      } else if (result.outcome === 'cancelled') {
        // Stopping is an answer, not a failure: nothing reached the folder.
        autoProgress.abandon();
        toast(m.exp_cancelled());
      } else if (result.outcome === 'staged') {
        autoProgress.abandon();
      } else {
        autoProgress.abandon();
        console.error('auto-export failed', result.reason);
        toast(m.exp_auto_failed());
      }
      await refreshAutoStatus();
    } catch (error) {
      autoProgress.abandon();
      console.error('auto-export failed', error);
      toast(m.exp_auto_failed());
    } finally {
      autoBusy = false;
    }
  }

  /* The web build's folder, and what the browser grants for it now. Both are read, never
     asked for: only a click may bring up the browser's prompt (the folder rule). Until the
     first read lands, `webLoaded` holds every state line at nothing, so no wording is
     painted that the read then replaces. */
  let webDestination = $state.raw<WebBackupDestination | null>(null);
  let webAccess = $state<FolderAccess | null>(null);
  let webLoaded = $state(false);
  const webLost = $derived(webDestination !== null && webAccess === 'lost');
  // As on Android (autoReady): the status leads once a folder and a password exist.
  const webReady = $derived(webLoaded && webDestination !== null && autoHasPassword);
  let webSettled = $state(false);
  const webFolderLine = $derived(!webLoaded ? '' : (webDestination?.folder.name ?? m.exp_auto_destination_missing()));
  const webSuccessLine = $derived(
    !webLoaded ? '' : m.exp_auto_last_success({ when: stampText(webDestination?.lastSuccessAt ?? null) })
  );
  /* A backup that did not land, with its time, until one does. A blocked one shows only
     while access is still lost: once it is back, the next check writes it. */
  const webFailedAt = $derived(webDestination?.lastFailure?.kind === 'failed' ? webDestination.lastFailure.at : null);
  const webWaitingSince = $derived(
    webDestination?.lastFailure?.kind === 'lost-access' ? webDestination.lastFailure.at : null
  );

  async function refreshWebFolder() {
    if (!webFolder) return;
    try {
      const [destination, hasPassword, sync] = await Promise.all([
        loadBackupDestination(),
        journal.archive.hasBackupPassword(),
        loadFolderSync()
      ]);
      webDestination = destination;
      webAccess = destination ? await folderAccess(destination.folder) : null;
      autoHasPassword = hasPassword;
      applyFolderSync(sync.enabled, sync.last?.outcome ?? null, sync.last?.at ?? null);
    } catch (error) {
      console.error('could not read the backup folder', error);
    } finally {
      if (!webLoaded) requestAnimationFrame(() => (webSettled = true));
      webLoaded = true;
    }
  }

  async function pickWebFolder() {
    if (autoBusy) return;
    autoBusy = true;
    try {
      const folder = await pickBackupFolder();
      if (!folder) return;
      webDestination = await saveBackupDestination(folder);
      webAccess = await folderAccess(folder);
      toast(m.exp_auto_destination_saved());
      // A new folder has no backup yet, so one is due as soon as there is a password.
      checkWebBackupNow();
    } catch (error) {
      console.error('could not pick the backup folder', error);
      toast(m.exp_auto_config_failed());
    } finally {
      autoBusy = false;
    }
  }

  /* The lost-access state's button: the same folder, asked for again from this click. On a
     later visit in a tab this is where the browser offers "Allow on every visit". */
  async function allowWebFolderAgain() {
    if (!webDestination || autoBusy) return;
    webAccess = await askFolderAccess(webDestination.folder);
    // A backup that was waiting for the folder runs now rather than at the next check.
    if (webAccess === 'granted') checkWebBackupNow();
  }

  /* Nothing runs at the switch: the next open looks, as on Android. */
  async function setWebFolderSync(enabled: boolean) {
    autoFolderSync = enabled;
    try {
      await setFolderSyncEnabled(enabled);
    } catch (error) {
      console.error('could not configure folder sync', error);
      autoFolderSync = !enabled;
      toast(m.exp_auto_config_failed());
    }
  }

  function setWebSchedule(value: string) {
    prefs.autoExportSchedule = value === 'monthly' ? 'monthly' : 'weekly';
  }

  async function backupNowToWebFolder() {
    if (autoBusy || checkingPassword) return;
    const destination = webDestination;
    if (!destination) {
      toast(m.exp_auto_pick_destination_first());
      return;
    }
    checkingPassword = true;
    try {
      /* A click, so it may ask for the folder again. Asked first, before any journal read,
         because the browser's prompt needs this click's activation, which lasts seconds. */
      webAccess = await folderAccess(destination.folder);
      if (webAccess === 'lost') webAccess = await askFolderAccess(destination.folder);
      if (webAccess === 'lost') return;
      // The same two rules as Android: the saved password seals it, the field only checks.
      const check = await checkBackupNow(expPass, webPasswordDoor);
      if (!check.ok) {
        if (check.problem === 'no-password') openPasswordSheet();
        else toast(m.exp_backup_password_wrong(), { kind: 'failed' });
        return;
      }
    } catch (error) {
      console.error('could not check the backup password', error);
      toast(m.exp_auto_failed());
      return;
    } finally {
      checkingPassword = false;
    }

    autoBusy = true;
    autoLabel = m.exp_running_packing();
    const stop = new AbortController();
    autoProgress.start({ onCancel: () => stop.abort() });
    try {
      const { result, destination: next } = await backUpToWebFolder(destination, {
        watch: {
          signal: stop.signal,
          onProgress: (done, total) => {
            // Packed; what is left is writing and reading it back, which has no count.
            if (done === total) {
              autoLabel = m.exp_auto_running_writing();
              autoProgress.report(0, 0);
              return;
            }
            autoProgress.report(done, total);
          }
        }
      });
      webDestination = next;
      if (result.outcome === 'ok') {
        await autoProgress.finish();
        toast(m.exp_auto_saved_toast());
      } else if (result.outcome === 'lost-access') {
        autoProgress.abandon();
        webAccess = 'lost';
        toast(m.exp_web_access_lost(), { kind: 'failed' });
      } else if (result.outcome === 'cancelled') {
        autoProgress.abandon();
        toast(m.exp_cancelled());
      } else {
        autoProgress.abandon();
        console.error('the folder backup failed', result.reason);
        toast(m.exp_auto_failed());
      }
    } catch (error) {
      autoProgress.abandon();
      console.error('the folder backup failed', error);
      toast(m.exp_auto_failed());
    } finally {
      autoBusy = false;
    }
  }

  onMount(() => {
    const statusCheck = periodicCheck(() => void (webFolder ? refreshWebFolder() : refreshAutoStatus()));
    if (native || webFolder) statusCheck.start();
    // A scheduled backup that lands, fails or waits while this screen is open shows at once.
    const unsubscribe = webFolder ? onWebBackupChange(() => void refreshWebFolder()) : () => {};
    void refreshImportLog();
    return () => {
      statusCheck.stop();
      unsubscribe();
    };
  });

  async function refreshImportLog() {
    importLog = await journal.archive.importLog();
  }

  /* Keyed by the registry's own source names (archive/sources.ts); a
     source not in this map falls back to its own key rather than going
     unlabelled, the same tolerance the counts below give an unknown
     kind. */
  const IMPORT_LOG_SOURCE_LABEL: Record<string, () => string> = {
    daylio: m.imp_log_source_daylio,
    'daylio-backup': m.imp_log_source_daylio_backup
  };

  const IMPORT_LOG_KIND_LABEL: Record<string, (n: number) => string> = {
    entries: (n) => m.n_entries({ count: n }),
    tags: (n) => m.imp_log_n_tags({ count: n }),
    milestones: (n) => m.imp_log_n_milestones({ count: n }),
    attachments: (n) => m.imp_log_n_attachments({ count: n })
  };

  function importLogSourceLabel(source: string): string {
    return IMPORT_LOG_SOURCE_LABEL[source]?.() ?? source;
  }

  /* Zeros are left out rather than listed. The record keeps them - it is
     the whole answer to what an import did - but a line reading "3
     entries, 0 milestones, 0 tags, 0 photos and voice notes" spends four
     phrases saying one thing, and an import that added nothing at all says
     so in two words instead of four zeroes. */
  function importLogCountsText(counts: Record<string, number>): string {
    const listed = Object.entries(counts)
      .filter(([, n]) => n > 0)
      .map(([kind, n]) => IMPORT_LOG_KIND_LABEL[kind]?.(n) ?? `${n} ${kind}`);
    return listed.length > 0 ? listed.join(', ') : m.imp_log_nothing();
  }

  /* One function behind all three exports, so the backup timestamp is
     stamped once for every path there is (F21) rather than at three call
     sites where the next one added would forget.

     Deriving the archive key takes about a second by design (ADR-0013) and
     the photos are read one at a time after it, so this is the one button
     in the app that has to say it is working. */
  async function exportNow(path: ExportPath, scope?: PlainScope) {
    if (running) return;
    running = path;
    exportLabel = m.exp_running_packing();
    const stop = new AbortController();
    /* Cancellable on the encrypted path alone, and not because the other
       two are dangerous to stop - nothing an export does touches the
       journal - but because there is nothing there to stop.
       journalCsv and journalJson build one string before the body is ever
       pulled, so a stop button on them would refuse the only work they do
       after it was already done. */
    exportProgress.start(path === 'encrypted' ? { onCancel: () => stop.abort() } : undefined);
    try {
      // No "still opening" branch: a call through data/live's handle queues until
      // the database is open, and every screen reaches it that way.
      const delivery = await runExport(
        path,
        {
          snapshot: await journal.archive.snapshot(),
          preferences: prefs,
          password: expPass,
          // Built-ins are stored as keys and worded at display time
          // (labels.ts), and a CSV is read by a person.
          naming: { dimensionName, tagLabel, areaName: journalBookPartName },
          scope
        },
        {
          recordBackup: (at) => {
            prefs.lastBackupAt = at;
            // The journal is freshly backed up, so the Home notice starts
            // over: dismissing it once does not silence it forever.
            prefs.backupNoticeDismissedAt = null;
          },
          watch: { signal: stop.signal, onProgress: (done, total) => exportProgress.report(done, total) }
        }
      );

      if (delivery === 'cancelled') {
        exportProgress.abandon();
        toast(m.exp_cancelled());
        return;
      }
      // Before the toast, so the bar finishes its sentence rather than
      // being talked over by the answer.
      await exportProgress.finish();
      const what = done[path]();
      toast(delivery === 'shared' ? m.exp_done_shared({ what }) : m.exp_done_downloaded({ what }));
    } catch (error) {
      exportProgress.abandon();
      if (stop.signal.aborted) {
        toast(m.exp_cancelled());
        return;
      }
      console.error(`the ${path} export failed`, error);
      toast(exportFailureMessage(error));
    } finally {
      running = null;
    }
  }

  function confirmExport() {
    exportWarningOpen = false;
    exportNow('encrypted');
  }

  /* The plain export happens here and nowhere else: the two buttons on the
     screen only open the warning, so there is no path to an unencrypted
     copy of someone's journal that has not been through it (F22). */
  function confirmPlain() {
    const path = plainSheet;
    const scope = sliceScope ?? undefined;
    if (sliceOn && !scope) return;
    plainSheet = null;
    if (path) exportNow(path, scope);
  }

  async function choose() {
    try {
      const chosen = await pickForRestore();
      if (!chosen) return; // backed out
      if ('ok' in chosen) {
        impErrorKind = chosen.kind;
        impError = importFailureMessage(chosen.kind);
        return;
      }
      picked = chosen.picked;
      impError = '';
      impErrorKind = '';
    } catch {
      toast(m.picker_failed());
    }
  }

  /* A missing file or password is refused before anything asks: a sheet
     asking whether to replace the journal, only to say afterwards that no
     file was chosen, has the order backwards. */
  function requestImport() {
    if (impMode === 'replace' && restoreGuard(picked, impPass) === null) replaceSheet = true;
    else void doImport();
  }

  function confirmReplace() {
    replaceSheet = false;
    void doImport();
  }

  function backUpFirst() {
    backupAfterSheet = true;
    replaceSheet = false;
  }

  /* Down to the export password, which is where a backup starts, and into
     it, so the next thing typed is that password. */
  function afterReplaceSheet() {
    if (!backupAfterSheet) return;
    backupAfterSheet = false;
    const field = document.getElementById('exp-pass');
    if (!field) return;
    field.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    field.focus({ preventScroll: true });
  }

  /* The import, run by restoreFlow.ts so the welcome step's restore and this
     one are the same act. What is left here is what this screen
     says about it. */
  async function doImport() {
    impError = '';
    impErrorKind = '';
    importing = true;
    /* No stop button, on either mode: Replace discards this
       device's journal before installing the archive's and Merge writes as
       it reads, so an abort part way through has no defined rollback
       anywhere in the code. The bar says how far along it is and nothing
       else. */
    importLabel = m.imp_running_files();
    importProgress.start();
    const onProgress = restoreWatcher(importProgress, (label) => (importLabel = label), m.imp_running_files);
    const result = await runRestore(picked, impPass, impMode, onProgress);
    if (result.ok) {
      await importProgress.finish();
      toast(impMode === 'replace' ? m.imp_replaced_toast() : m.imp_merged_toast());
    } else {
      importProgress.abandon();
      impErrorKind = result.kind;
      impError = importFailureMessage(result.kind);
    }
    importing = false;
  }

  /* The backup health drill: the same picked file and password
     as import, but only decrypting, parsing and validating it - nothing here
     is written to. */
  async function doVerify() {
    impError = '';
    impErrorKind = '';
    verifying = true;
    // Not cancellable either, though nothing is written: a half-drained
    // archive proves nothing, and a drill that can be stopped early is a
    // drill somebody can believe they passed.
    importLabel = m.verify_running_files();
    importProgress.start();
    const result = await runVerify(picked, impPass, (done, total) => importProgress.report(done, total));
    if (result.ok) {
      await importProgress.finish();
      prefs.lastVerifiedAt = Date.now();
      toast(m.verify_ok_toast());
    } else {
      importProgress.abandon();
      impErrorKind = result.kind;
      impError = verifyFailureMessage(result.kind);
    }
    verifying = false;
  }

  function openDaylio() {
    daylioName = '';
    daylioPreview = null;
    backupPreview = null;
    daylioError = '';
    daylioSheet = true;
  }

  async function chooseDaylio() {
    let source: ArchiveSource['name'] | undefined;
    try {
      // Some Android file providers type a .daylio file as
      // application/octet-stream rather than zip, and Capacitor's picker
      // greys out a file that matches no accept entry at all -
      // application/zip alone made that file unselectable.
      const [file] = await chooseFiles('.csv,text/csv,.daylio,application/zip,application/octet-stream');
      if (!file) return;
      daylioName = file.name;
      daylioPreview = null;
      backupPreview = null;
      daylioError = '';

      // Checked before the file is buffered at all: a corrupted or hostile
      // member's declared size is zipReader.ts's job, but the file's own
      // size on disk is cheaper to refuse before a single byte is read.
      if (file.size === 0) {
        daylioError = m.dlb_file_empty();
        return;
      }
      if (file.size > IMPORT_FILE_SIZE_CEILING_BYTES) {
        daylioError = m.dlb_file_too_large();
        return;
      }

      // The file says what it is, not its name (archive/sources.ts). A CSV
      // shows by its header, so the first bytes are enough, and its own
      // 32 MiB limit is checked before the whole file is read. A backup
      // shows only by its ZIP directory, which sits at the end.
      const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
      let bytes: Uint8Array | null = null;
      if (recognizeSource(head)?.name === 'daylio') {
        source = 'daylio';
      } else {
        bytes = new Uint8Array(await file.arrayBuffer());
        source = recognizeSource(bytes)?.name;
      }
      const { tagLabels } = await import('#lib/data/vocabulary/import-labels.ts');
      if (source === 'daylio') {
        checkDaylioCsvFileSize(file.size);
        daylioPreview = await journal.archive.previewDaylioImport(await file.text(), { tagLabels });
        if (daylioPreview.unmappedMoodLabels.length > 0) {
          daylioError = m.daylio_unmapped({ labels: daylioPreview.unmappedMoodLabels.join(', ') });
        }
      } else if (source === 'daylio-backup' && bytes) {
        backupPreview = await journal.archive.previewDaylioBackupImport(bytes, { tagLabels });
        if (backupPreview.unmappedMoodNames.length > 0) {
          daylioError = m.dlb_unmapped({ names: backupPreview.unmappedMoodNames.join(', ') });
        }
      } else {
        daylioError = m.daylio_unreadable();
      }
    } catch (error) {
      console.error('the Daylio preview failed', error);
      daylioPreview = null;
      backupPreview = null;
      /* The parse detail is a console diagnostic, like importFailure's,
         and the error's own `kind` is what this branches on. One kind gets
         its own sentence: an iPhone backup is a different schema rather
         than a damaged file, and telling somebody their file is unreadable
         when the real answer is "not this platform" sends them looking for
         a fix that does not exist. A ceiling refusal is its own case too,
         ahead of the rest: it isn't a corrupt container. */
      const backup = source === 'daylio-backup';
      if (error instanceof ImportTooLargeError) {
        daylioError = backup ? m.dlb_too_large() : m.daylio_too_large();
      } else if (error instanceof DaylioBackupError && error.kind === 'platform') {
        daylioError = m.dlb_not_android();
      } else {
        daylioError = backup ? m.dlb_unreadable() : m.daylio_unreadable();
      }
    }
  }

  async function importDaylio() {
    if (!daylioPreview || daylioPreview.unmappedMoodLabels.length > 0 || daylioImporting) return;
    daylioImporting = true;
    daylioError = '';
    /* A CSV export carries no photos, so this is one stage and one label
       and it may well finish inside the bar's show delay - which is the
       case that delay is for. */
    daylioProgress.start();
    try {
      const result = await journal.archive.commitDaylioImport(daylioPreview, (progress) =>
        daylioProgress.report(progress.done, progress.total)
      );
      // Before the sheet closes, so the bar is not cut off by the sheet it
      // is sitting in going away.
      await daylioProgress.finish();
      daylioSheet = false;
      toast(m.daylio_imported_toast({ entries: String(result.entriesAdded), tags: String(result.tagsAdded) }));
      void refreshImportLog();
    } catch (error) {
      daylioProgress.abandon();
      console.error('the Daylio import failed', error);
      daylioError = m.dlb_failed();
    } finally {
      daylioImporting = false;
    }
  }

  /** What the preview counts, in the order the sheet lists them. Rows with
      nothing in them are not rendered: at 390px, a row per collection
      whether or not the file held any is a wall to read past, and every
      line left standing is work the commit will really do. */
  const arrivingRows = (preview: DaylioBackupPreview): { label: string; value: string }[] =>
    [
      { label: m.dlb_entries(), count: preview.entryCount, value: String(preview.entryCount) },
      { label: m.milestones(), count: preview.milestoneCount, value: String(preview.milestoneCount) },
      {
        /* Counted on the new tags alone, though it reports both: a matched
           tag is one this journal already has, so a file whose every
           activity is already a tag here is adding nothing and this row
           would otherwise be the only thing standing under "Arriving". */
        label: m.tags_label(),
        count: preview.newTagCount,
        value: m.dlb_tag_counts({ matched: String(preview.matchedTagCount), new: String(preview.newTagCount) })
      },
      { label: m.dlb_scales(), count: preview.dimensionCount, value: String(preview.dimensionCount) },
      {
        label: m.dlb_attachments(),
        count: preview.photoCount + preview.audioCount,
        value: String(preview.photoCount + preview.audioCount)
      }
    ].filter((row) => row.count > 0);

  const SKIP_LABELS: Record<DaylioSkipKind, () => string> = {
    goals: m.dlb_skip_goals,
    statistics: m.dlb_skip_statistics,
    achievements: m.dlb_skip_achievements,
    preferences: m.dlb_skip_preferences,
    reminders: m.dlb_skip_reminders,
    templates: m.dlb_skip_templates,
    icons: m.dlb_skip_icons,
    anniversaries: m.dlb_skip_anniversaries,
    scales: m.dlb_skip_scales,
    assets: m.dlb_skip_assets,
    unnamed: m.dlb_skip_unnamed
  };

  const nothingArriving = (preview: DaylioBackupPreview): boolean => arrivingRows(preview).length === 0;

  async function importBackup() {
    if (!backupPreview || backupPreview.unmappedMoodNames.length > 0 || backupImporting) return;
    backupImporting = true;
    daylioError = '';
    backupLabel = m.dlb_running_assets();
    backupProgress.start();
    try {
      // Its own first-stage wording, because the backup re-encodes every
      // photo it carries rather than just writing it (archive.ts).
      const result = await journal.archive.commitDaylioBackupImport(
        backupPreview,
        normalizePhoto,
        restoreWatcher(backupProgress, (label) => (backupLabel = label), m.dlb_running_assets)
      );
      await backupProgress.finish();
      daylioSheet = false;
      await refreshImportLog();
      toast(
        m.dlb_imported_toast({
          entries: String(result.entriesAdded),
          milestones: String(result.milestonesAdded),
          attachments: String(result.attachmentsAdded)
        })
      );
    } catch (error) {
      backupProgress.abandon();
      console.error('the Daylio backup import failed', error);
      daylioError = m.dlb_failed();
    } finally {
      backupImporting = false;
    }
  }

</script>

<div class="screen">
  <ScreenHeader title={m.exp_title()} back="/settings" />

  <!-- Both ages are preferences outside the boot set, so on a cold
       navigation straight here they read null until SQLite opens: the card
       said "never" with a tick for a persona backed up 34 days ago, then
       lost a line and shoved everything under it up 19px in one frame.
The rows stand from the first frame and only their
       values wait, a one-line bar in each, so a one-line age lands without
       moving anything; the two-line "never" grows the card through
       `resize`. -->
  <div class="kit-panel" data-kit-surface style="margin-bottom:var(--space-4)" use:resize>
    <div class="spread">
      <span class="kit-row-text">
        <span class="kit-row-title">{m.exp_last_backup()}</span>
        <!-- Handle for the walkthrough, like data-plain on the export buttons:
             the backup age is what the plain-export flow checks moved to today,
             and reaching it by layout broke silently once this card grew rows. -->
        <span class="kit-row-sub" data-backup-age>
          {#if !preferencesAttached()}
            {@render pendingValue()}
          {:else}
            {backupAge == null
              ? m.exp_last_backup_never()
              : backupAge === 0
                ? m.today_status()
                : m.days_ago({ days: m.n_days({ count: backupAge }) })}
          {/if}
        </span>
      </span>
      <!-- One slot that is always there, so a mark arriving or leaving never
           moves the row; the two marks share its cell while they cross. -->
      <span class="backup-mark-slot">
        {#if !preferencesAttached()}
          <!-- Neither mark until the age is known: the tick was the half of the
               wrong answer that looked most sure of itself. -->
        {:else if standing === 'stale'}
          <!-- The age beside it already says how long ago; the mark only says that it is
               long enough to act on. It used to be a badge reading "Over 30 days ago" under
               "34 days ago". -->
          <span class="notice-warn backup-stale-mark" data-backup-stale role="img" aria-label={m.exp_stale_mark_aria()} in:markFade out:markLeave><Icon name="alert" size={18} /></span>
        {:else if standing === 'recent'}
          <span class="backup-tick" data-backup-tick in:markFade out:markLeave><Icon name="check" size={20} /></span>
        {/if}
        <!-- Never exported draws no mark: the tick stood beside "No export recorded on this
             device" because that journal is not stale either. -->
      </span>
    </div>
    <div class="hr" style="margin:var(--space-3) 0"></div>
    <div class="spread">
      <span class="kit-row-text">
        <span class="kit-row-title">{m.exp_last_verified()}</span>
        <span class="kit-row-sub">
          {#if !preferencesAttached()}
            {@render pendingValue()}
          {:else}
            {verifiedAge == null
              ? m.exp_last_verified_never()
              : verifiedAge === 0
                ? m.today_status()
                : m.days_ago({ days: m.n_days({ count: verifiedAge }) })}
          {/if}
        </span>
      </span>
      <Icon name="shield" size={20} />
    </div>
  </div>

  {#snippet pendingValue()}
    <!-- The kit's own skeleton bar, held to the subtitle's line box (12px bar,
         4px either side) so the value that replaces it takes the same height. -->
    <span class="skeleton skeleton-line is-short" style="margin:4px 0" aria-hidden="true"></span>
  {/snippet}

  {#if importLog.length > 0}
    <SectionHeading text={m.imp_log_section()} />
    <!-- The card is gone, so the hairline a list begins and ends with
          is the list card's own, and the separator
         between two rows is `.kit-row + .kit-row`'s rather than an `.hr`
         written out per row. -->
    <ListCard role="chrome">
      {#each importLog as record (record.id)}
        <ListRow
          static
          data-import-log-row
          title={importLogSourceLabel(record.source)}
          subtitle={m.imp_log_row_sub({ counts: importLogCountsText(record.counts), when: stampText(record.importedAt) })}
        />
      {/each}
    </ListCard>
  {/if}

  <SectionHeading text={m.exp_encrypted_section()} />
  <p class="small" style="margin-bottom:var(--space-3)">{m.exp_encrypted_body()}</p>
  <!-- autocomplete off here and on import: an archive's password is not this site's login,
       and a password manager should not offer to save it as one. -->
  <Field label={m.backup_password_label()} id="exp-pass">
    {#snippet children(id)}
      <SecretInput class="input" {id} name="exp-pass" placeholder={m.exp_password_placeholder()}
        autocomplete="off" bind:value={expPass} />
    {/snippet}
  </Field>
  <button class="btn btn-primary" data-export onclick={openExportWarning} disabled={running !== null}>
    <Icon name={native ? 'share' : 'download'} size={20} />
    <span>{running === 'encrypted' ? m.encrypting() : native ? m.exp_run_share() : m.exp_run_download()}</span>
  </button>
  <!-- The encrypted path only. journalCsv and journalJson build their
       whole string synchronously before the body is ever pulled, so
       there is nothing for a bar to count and, worse, nothing for it to
       paint: the show-delay timer cannot fire inside a block that never
       yields, so a bar there would appear only once the work it was
       reporting had finished. The two plain buttons stay disabled and
       say so, which is the honest amount this screen knows about them. -->
  {#if running === 'encrypted'}
    <Progress run={exportProgress} label={exportLabel} handle="export" />
  {/if}
  <!-- Moving is this export restored during the other device's setup, and nothing on
       this screen said so. A row in a list card, like Daylio's under Import. -->
  <ListCard role="chrome">
    <ListRow icon="route" title={m.exp_move_title()} onclick={() => (moveSheet = true)} data-move-device />
  </ListCard>

  {#if native}
    <!-- The card had been the only thing saying where this area began, and
         it follows another area rather than the screen's own header, so
         unboxed it needs the heading (rule 4, and the entry editor's
         precedent). The switch row's title moves up into it rather than
         being said twice; the switch keeps it as its accessible name. -->
    <SectionHeading text={m.exp_auto_title()} />
    <div class="spread">
      <span class="small muted">{m.exp_auto_sub()}</span>
      <Switch checked={prefs.autoExportEnabled} label={m.exp_auto_title()}
        onChange={setAutoEnabled} />
    </div>

    <!-- What happened first, once backups are on with a folder and a password: the last
         backup and "Back up now". Until then the settings below are what to do first. -->
    {#if autoReady}
      <div class="backup-status" data-backup-status-block transition:disclose={{ skip: !autoSettled }}>
        <div role="status" aria-live="polite" aria-atomic="true" data-auto-backup-status>
          <p class="backup-when">{m.exp_auto_last_success({ when: stampText(autoLastSuccessAt) })}</p>
          {#if autoSnapshotAt != null}
            <p class="backup-note">{m.exp_auto_snapshot({ when: stampText(autoSnapshotAt) })}</p>
          {/if}
          {#if autoDeferredAt != null}
            <p class="backup-note">{m.exp_auto_deferred()}</p>
          {:else if autoStagedAt != null}
            <p class="backup-note">{m.exp_auto_staged({ when: stampText(autoStagedAt) })}</p>
          {/if}
          {#if autoLastFailureAt !== null}
            <p class="backup-note">{m.exp_auto_last_failure({ when: stampText(autoLastFailureAt) })}</p>
            {#if autoLastFailureReason}
              <p class="backup-note">{m.exp_auto_failed()}</p>
            {/if}
          {/if}
        </div>
        <button class="btn btn-soft btn-block" type="button" onclick={backupNowToDestination} disabled={autoBusy}>
          <span>{autoBusy ? m.exp_auto_running() : m.exp_auto_backup_now()}</span>
        </button>
        <Progress run={autoProgress} label={autoLabel} handle="auto-export" />
      </div>
    {/if}

    <!-- The settings as labelled fields. The folder field is the picker and holds the
         folder's name; held until the first read, as the password field is. -->
    <div class="field" class:is-held={!autoLoaded}>
      <span class="field-label" id="auto-folder-label">{m.exp_auto_destination_label()}</span>
      <button class="input pick press-wide" type="button" onclick={pickAutoDestination} disabled={autoBusy}
        id="auto-folder-pick" aria-labelledby="auto-folder-label auto-folder-pick" data-auto-pick-folder>
        <Icon name="documents" size={18} />
        <span class="pick-value keyed" class:is-missing={autoLoaded && autoDestinationUri === null}>
          {#key autoFolderLine}
            <span in:markFade|global out:markLeave|global>{autoFolderLine || '\u00a0'}</span>
          {/key}
        </span>
        <span class="pick-action swap">
          <span class:is-on={!autoDestinationUri} aria-hidden={!!autoDestinationUri}>{m.exp_auto_choose_destination()}</span>
          <span class:is-on={!!autoDestinationUri} aria-hidden={!autoDestinationUri}>{m.exp_auto_change_destination()}</span>
        </span>
      </button>
      <p class="pick-hint">{m.exp_auto_destination_note()}</p>
    </div>

    {@render passwordField('auto', autoLoaded)}

    <div class="field" class:is-held={!autoLoaded}>
      <span class="field-label">{m.exp_schedule()}</span>
      <div>
        <Segmented name={m.exp_schedule()}
          options={[{ value: 'weekly', label: m.exp_schedule_weekly() }, { value: 'monthly', label: m.exp_schedule_monthly() }]}
          value={prefs.autoExportSchedule}
          onChange={setAutoSchedule} />
      </div>
      <p class="pick-hint">{m.exp_auto_native_limits()}</p>
    </div>

    {@render folderSyncRows()}
  {/if}

  {#if webFolder}
    <!-- The web build's half of the block above, in Chrome and Edge, laid out the same way:
         the status first once a folder and a password exist, then the settings as fields.
         Every line whose wording depends on a read waits for it (`webLoaded`) and crossfades
         in, so nothing is painted that the read then replaces. -->
    <SectionHeading text={m.exp_web_title()} />

    <!-- The lost-access state. It opens its own height, so the rows under it move in the same
         frames, and closes the same way once access is back. -->
    {#if webLost}
      <div class="notice notice-warn web-access-lost" role="status" data-web-access-lost transition:disclose>
        <Icon name="alert" size={20} />
        <div class="notice-body stack-3">
          <p>{m.exp_web_access_lost()}</p>
          <p class="small">{m.exp_web_access_hint()}</p>
          <div>
            <button class="btn btn-soft" type="button" onclick={allowWebFolderAgain} disabled={autoBusy} data-web-allow-again>
              <span>{m.exp_web_access_allow()}</span>
            </button>
          </div>
        </div>
      </div>
    {/if}

    {#if webReady}
      <div class="backup-status" data-backup-status-block transition:disclose={{ skip: !webSettled }}>
        <div role="status" aria-live="polite" aria-atomic="true" data-auto-backup-status>
          <p class="backup-when keyed" data-web-last-success={webDestination?.lastSuccessAt ?? 'never'}>
            {#key webSuccessLine}
              <span in:markFade|global out:markLeave|global>{webSuccessLine || '\u00a0'}</span>
            {/key}
          </p>
          <!-- Each opens its own height, apart from the lost-access notice above: the notice
               opens on the screen's own read and the schedule records a blocked backup a moment
               later, so a line inside the notice would grow it after its opening had measured it. -->
          {#if webFailedAt !== null}
            <div transition:disclose>
              <p class="backup-note" data-web-last-failure={webFailedAt}>
                {m.exp_auto_last_failure({ when: stampText(webFailedAt) })}
              </p>
            </div>
          {/if}
          {#if webWaitingSince !== null && webLost}
            <div transition:disclose>
              <p class="backup-note" data-web-waiting-since={webWaitingSince}>
                {m.exp_web_backup_waiting({ when: stampText(webWaitingSince) })}
              </p>
            </div>
          {/if}
        </div>
        <button class="btn btn-soft btn-block" type="button" onclick={backupNowToWebFolder} disabled={autoBusy} data-web-backup-now>
          <span>{autoBusy ? m.exp_auto_running() : m.exp_auto_backup_now()}</span>
        </button>
        <Progress run={autoProgress} label={autoLabel} handle="auto-export" />
      </div>
    {/if}

    <div class="field" class:is-held={!webLoaded}>
      <span class="field-label" id="web-folder-label">{m.exp_auto_destination_label()}</span>
      <button class="input pick press-wide" type="button" onclick={pickWebFolder} disabled={autoBusy}
        id="web-folder-pick" aria-labelledby="web-folder-label web-folder-pick" data-web-pick-folder>
        <Icon name="documents" size={18} />
        <!-- Keyed on its wording, so a first read or another folder crossfades in one cell. -->
        <span class="pick-value keyed" class:is-missing={webLoaded && !webDestination}
          data-web-folder={!webLoaded ? 'loading' : webDestination ? 'chosen' : 'missing'}>
          {#key webFolderLine}
            <span in:markFade|global out:markLeave|global>{webFolderLine || '\u00a0'}</span>
          {/key}
        </span>
        <span class="pick-action swap">
          <span class:is-on={!webDestination} aria-hidden={!!webDestination}>{m.exp_auto_choose_destination()}</span>
          <span class:is-on={!!webDestination} aria-hidden={!webDestination}>{m.exp_auto_change_destination()}</span>
        </span>
      </button>
      <p class="pick-hint">{m.exp_auto_destination_note()}</p>
    </div>

    {@render passwordField('web', webLoaded)}

    <div class="field" class:is-held={!webLoaded}>
      <span class="field-label">{m.exp_schedule()}</span>
      <div>
        <Segmented name={m.exp_schedule()}
          options={[{ value: 'weekly', label: m.exp_schedule_weekly() }, { value: 'monthly', label: m.exp_schedule_monthly() }]}
          value={prefs.autoExportSchedule}
          onChange={setWebSchedule} />
      </div>
      <p class="pick-hint" data-web-schedule-note>{m.exp_web_schedule_note()}</p>
    </div>

    {@render folderSyncRows()}
  {/if}

  <SectionHeading text={m.imp_section()} />
  <Field label={m.imp_file_label()} legend>
    {#snippet children()}
      <button class="input" style="text-align:left;color:var(--text-2)" data-pick-file onclick={choose}>
        <Icon name="upload" size={18} />
        <span id="picked-file" style={picked ? 'color:var(--text)' : ''}>
          {picked ? picked.name : m.imp_file_placeholder()}
        </span>
      </button>
    {/snippet}
  </Field>
  <Field label={m.backup_password_label()} id="imp-pass">
    {#snippet children(id)}
      <SecretInput class="input" {id} name="imp-pass" autocomplete="off"
        placeholder={m.imp_password_placeholder()} bind:value={impPass} />
    {/snippet}
  </Field>
  <!-- Two rows with what each one does, not a Segmented: "Replace this
       journal" was cut to "Replace this journa" at 390px, the destructive
       choice the one clipped, and a choice this heavy wants its
       consequence beside it rather than in a note that changes under it.
       LockAfterChoice's shape: every row carries its check, and only the
       chosen one shows it, so a pick fades the mark across. -->
  <Field label={m.imp_how_label()} legend>
    {#snippet children(id)}
      <div role="radiogroup" tabindex="-1" aria-labelledby={id} use:rovingRadio data-import-modes>
        <ListCard role="chrome">
          {#each IMPORT_MODES as mode (mode.value)}
            <ListRow
              key={`import-${mode.value}`}
              title={mode.title()}
              subtitle={mode.sub()}
              chevron={false}
              role="radio"
              aria-checked={impMode === mode.value}
              data-import-mode={mode.value}
              onclick={() => (impMode = mode.value)}
            >
              {#snippet trailing()}
                <span class="mode-mark" class:is-on={impMode === mode.value} aria-hidden="true">
                  <Icon name="check" size={20} />
                </span>
              {/snippet}
            </ListRow>
          {/each}
        </ListCard>
      </div>
    {/snippet}
  </Field>
  {#if impError}
    <div class="notice notice-danger" style="margin-bottom:var(--space-3)" role="alert" data-import-error={impErrorKind}>
      <Icon name="alert" size={20} />
      <div class="notice-body">{impError}</div>
    </div>
  {/if}
  <!-- Stacked, each the column's width: side by side at 390px both labels
       broke onto two lines. Import is the block, the act this section is
       for; checking a backup is the lighter one under it. -->
  <div class="stack-3">
    {#if __PUBLIC_DEMO__}
      {@render demoStopsHere()}
    {:else}
      <button class="btn btn-soft btn-block" data-import onclick={requestImport} disabled={importing || verifying}>
        <span>{importing ? m.imp_running() : m.imp_run()}</span>
      </button>
    {/if}
    <button class="btn btn-ghost btn-block" data-verify onclick={doVerify} disabled={importing || verifying}>
      <Icon name="shield" size={18} />
      <span>{verifying ? m.verify_running() : m.verify_run()}</span>
    </button>
  </div>
  <!-- One bar for the two buttons above it: they are disabled by each
       other, so only one of them is ever running. -->
  <Progress run={importProgress} label={importLabel} handle="import" />
  <!-- One row for both of Daylio's files, in a list card: its hairlines say where the row
       begins and ends, which the `.hr` that used to sit above it was doing. -->
  <div data-import-rows>
    <ListCard role="chrome">
      <ListRow
        icon="book"
        title={m.daylio_row_title()}
        subtitle={m.daylio_row_sub()}
        onclick={openDaylio}
        data-daylio
      />
    </ListCard>
  </div>

  <SectionHeading text={m.plain_section()} />
  <p class="small" style="margin-bottom:var(--space-3)">{m.plain_body()}</p>
  <div class="spread">
    <button class="btn btn-soft" data-plain="csv" disabled={running !== null} onclick={() => openPlain('csv')}><span>{m.plain_csv()}</span></button>
    <button class="btn btn-soft" data-plain="json" disabled={running !== null} onclick={() => openPlain('json')}><span>{m.plain_json()}</span></button>
  </div>

  <Sheet open={exportWarningOpen} title={exportWithoutPassword ? m.exp_nopass_title() : m.exp_warning_title()} onClose={() => (exportWarningOpen = false)}>
    <h3>{exportWithoutPassword ? m.exp_nopass_title() : m.exp_warning_title()}</h3>
    <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
      <Icon name="alert" size={20} />
      <div class="notice-body">
        {exportWithoutPassword ? m.exp_nopass_body() : m.exp_warning_body()}
      </div>
    </div>
    <div class="stack-3">
      {#if __PUBLIC_DEMO__}
        {@render demoStopsHere()}
      {:else}
        <button class="btn btn-danger" data-confirm-export onclick={confirmExport}>
          <span>{exportWithoutPassword ? m.exp_nopass_confirm() : m.exp_warning_confirm()}</span>
        </button>
      {/if}
      <button class="btn btn-ghost" onclick={() => (exportWarningOpen = false)}><span>{m.cancel()}</span></button>
    </div>
  </Sheet>

  <!-- Typed twice, and it says when it worked. The wording is fixed when the sheet opens,
       so saving a first password does not rewrite the title of a sheet that is on its way
       out. -->
  <Sheet bind:open={passwordSheet} title={sheetChanging ? m.exp_backup_password_change_title() : m.exp_backup_password_set_title()}>
    <h3>{sheetChanging ? m.exp_backup_password_change_title() : m.exp_backup_password_set_title()}</h3>
    <p class="small" style="margin-bottom:var(--space-4)">
      {sheetChanging ? m.exp_backup_password_change_body() : m.exp_backup_password_set_body()}
    </p>
    <form onsubmit={saveBackupPassword} data-backup-password-form>
      <Field label={m.exp_backup_password_new()}>
        {#snippet children(id)}
          <SecretInput class="input" {id} name="new-backup-password" autocomplete="off"
            bind:value={newBackupPass} oninput={clearPasswordError} readonly={passwordSaving}
            aria-invalid={passwordErrorAt === 'new'}
            aria-describedby={passwordErrorAt === 'new' ? 'backup-password-error' : undefined}
            data-new-backup-password />
        {/snippet}
      </Field>
      <Field label={m.exp_backup_password_repeat()}>
        {#snippet children(id)}
          <SecretInput class="input" {id} name="repeat-backup-password" autocomplete="off"
            bind:value={repeatBackupPass} oninput={clearPasswordError} readonly={passwordSaving}
            aria-invalid={passwordErrorAt === 'repeat'}
            aria-describedby={passwordErrorAt === 'repeat' ? 'backup-password-error' : undefined}
            data-repeat-backup-password />
        {/snippet}
      </Field>
      <!-- Opens its own height rather than pushing the buttons down in one
           frame, and closes again as soon as either field is edited. -->
      {#if passwordError}
        <p class="small backup-password-error" role="alert" id="backup-password-error" data-backup-password-error transition:disclose>{passwordError}</p>
      {/if}
      <div class="stack-3">
        <button class="btn btn-primary" type="submit" disabled={passwordSaving} data-save-backup-password>
          <span>{m.exp_backup_password_save()}</span>
        </button>
        <button class="btn btn-ghost" type="button" onclick={() => (passwordSheet = false)}><span>{m.cancel()}</span></button>
      </div>
    </form>
  </Sheet>

  <Sheet open={plainSheet !== null} title={m.plain_section()} onClose={() => (plainSheet = null)}>
    {#if plainSheet}
      <h3>{m.plain_sheet_title({ format: plainSheet.toUpperCase() })}</h3>
      <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
        <Icon name="alert" size={20} />
        <div class="notice-body">
          <span class="notice-title">{m.plain_notice_title()}</span>
          {m.plain_notice_body()}
        </div>
      </div>
      <div style="margin-bottom:var(--space-4)">
        <PlainScopePicker
          bind:on={sliceOn}
          bind:start={sliceStart}
          bind:end={sliceEnd}
          bind:areas={sliceAreas}
          available={sliceAvailable}
          today={todayEpochDay()}
          counts={sliceCounts}
          range={sliceRange}
          format={plainSheet}
        />
      </div>
      <div class="stack-3">
        {#if __PUBLIC_DEMO__}
          {@render demoStopsHere()}
        {:else}
          <button class="btn btn-danger" data-confirm-plain disabled={sliceNothing} onclick={confirmPlain}>
            <span>{m.plain_confirm({ format: plainSheet.toUpperCase() })}</span>
          </button>
        {/if}
        <button class="btn btn-ghost" onclick={() => (plainSheet = null)}><span>{m.cancel()}</span></button>
      </div>
    {/if}
  </Sheet>

  <!-- The erase sheet's shape: the loss first, then the way to keep a copy with how old the
       last one is, then the act in danger red and the way out. -->
  <Sheet bind:open={replaceSheet} title={m.imp_replace_sheet_title()} onClosed={afterReplaceSheet}>
    <h3>{m.imp_replace_sheet_title()}</h3>
    <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
      <Icon name="alert" size={20} />
      <div class="notice-body">
        <span class="notice-title">{m.erase_no_undo()}</span>
        {m.imp_replace_note()}
      </div>
    </div>
    <ListCard role="chrome">
      <ListRow
        key="replace-backup"
        icon="download"
        title={m.erase_backup_first()}
        subtitle={backupLine}
        chevron={false}
        onclick={backUpFirst}
      />
    </ListCard>
    <div class="stack-3" style="margin-top:var(--space-4)">
      <button class="btn btn-danger" data-confirm-replace onclick={confirmReplace}>
        <span>{m.imp_replace_confirm()}</span>
      </button>
      <button class="btn btn-ghost" data-keep-journal onclick={() => (replaceSheet = false)}>
        <span>{m.erase_keep()}</span>
      </button>
    </div>
  </Sheet>

  <!-- The third step names setup's own button by its own key, so the two cannot drift
       (move-device-sheet.test.ts also holds the last line to what a backup leaves out). -->
  <Sheet bind:open={moveSheet} title={m.exp_move_title()}>
    <h3>{m.exp_move_title()}</h3>
    <ol class="move-steps" data-move-steps>
      <li>{m.exp_move_step_export()}</li>
      <li>{m.exp_move_step_copy()}</li>
      <li>{m.exp_move_step_restore({ button: m.ob_have_backup() })}</li>
    </ol>
    <p class="small muted" style="margin:var(--space-4) 0">{m.exp_move_left_behind()}</p>
    <button class="btn btn-ghost" data-move-close onclick={() => (moveSheet = false)}><span>{m.close()}</span></button>
  </Sheet>

  <Sheet bind:open={daylioSheet} title={m.daylio_sheet_title()}>
    <h3>{m.daylio_sheet_title()}</h3>
    <Field label={m.daylio_file_label()} legend>
      {#snippet children()}
        <button class="input" style="text-align:left;color:var(--text-2)" data-pick-daylio onclick={chooseDaylio}>
          <Icon name="upload" size={18} />
          <span style={daylioName ? 'color:var(--text)' : ''}>
            {daylioName || m.daylio_file_placeholder()}
          </span>
        </button>
      {/snippet}
    </Field>
    {#if daylioError}
      <div class="notice notice-danger" style="margin-bottom:var(--space-4)" role="alert">
        <Icon name="alert" size={20} />
        <div class="notice-body">{daylioError}</div>
      </div>
    {/if}
    {#if daylioPreview}
      <div class="notice notice-info" style="margin-bottom:var(--space-4)" data-daylio-csv-note>
        <Icon name="info" size={20} />
        <div class="notice-body">{m.daylio_csv_note()}</div>
      </div>
      <div class="kit-panel" data-kit-surface style="margin-bottom:var(--space-4)">
        <div class="rows-divide value-row"><span>{m.daylio_entries_to_add()}</span><strong>{daylioPreview.entryCount}</strong></div>
        <div class="rows-divide value-row">
          <span>{m.daylio_activities_to_tags()}</span>
          <strong>{m.daylio_tag_counts({ matched: String(daylioPreview.matchedTagCount), new: String(daylioPreview.newTagCount) })}</strong>
        </div>
        <div class="rows-divide value-row"><span>{m.daylio_notes_row()}</span><strong>{m.daylio_notes_kept()}</strong></div>
        <div class="hr"></div>
        <p class="small" style="margin-bottom:var(--space-2)"><strong>{m.daylio_mood_mapping()}</strong></p>
        {#if daylioPreview.moodMappings.length > 0}
          {#each daylioPreview.moodMappings as mapping (mapping.label)}
            <div class="rows-divide value-row">
              <span>{mapping.label}</span>
              <strong>{mapping.mood === null ? m.daylio_mood_unmapped() : `${mapping.mood} · ${moodName(mapping.mood)}`}</strong>
            </div>
          {/each}
        {:else}
          <p class="muted small">{m.daylio_no_moods()}</p>
        {/if}
      </div>
      <p class="muted small" style="margin-bottom:var(--space-4)">{m.daylio_always_merge()}</p>
    {/if}
    {#if backupPreview}
      {#if backupPreview.unexpectedVersion !== null}
        <div class="notice notice-info" style="margin-bottom:var(--space-4)">
          <Icon name="info" size={20} />
          <div class="notice-body">{m.dlb_version_note({ version: String(backupPreview.unexpectedVersion) })}</div>
        </div>
      {/if}
      <!-- One card holding three blocks rather than three cards: what is
           arriving, how each mood landed, and what stays behind. The rows
           arrive in sequence on the app's own stagger, which reads down the
           list in the order somebody would check it. -->
      <div class="kit-panel" data-kit-surface style="margin-bottom:var(--space-4)">
        {#if nothingArriving(backupPreview)}
          <p class="muted small" style="margin:0" data-import-nothing-new>{m.dlb_nothing_new()}</p>
        {:else}
          <p class="small" style="margin-bottom:var(--space-2)"><strong>{m.dlb_arriving()}</strong></p>
          {#each arrivingRows(backupPreview) as row, i (row.label)}
            <div class="rows-divide value-row stagger-in" style="--stagger-i:{i}">
              <span>{row.label}</span><strong>{row.value}</strong>
            </div>
          {/each}
        {/if}

        <div class="hr"></div>
        <p class="small" style="margin-bottom:var(--space-2)"><strong>{m.dlb_moods()}</strong></p>
        {#if backupPreview.moods.length > 0}
          <!-- A mood Daylio named itself has no name in the file, so its
               own row is headed by this app's word for that position and
               says the position alone rather than repeating the word. -->
          {#each backupPreview.moods as mood}
            <div class="rows-divide value-row" data-backup-mood>
              <span data-backup-mood-name>{mood.name ?? (mood.mood === null ? m.dlb_mood_unmapped() : moodName(mood.mood))}</span>
              <strong data-backup-mood-position>
                {mood.mood === null
                  ? m.dlb_mood_unmapped()
                  : mood.name === null
                    ? mood.mood
                    : `${mood.mood} · ${moodName(mood.mood)}`}
              </strong>
            </div>
          {/each}
        {:else}
          <p class="muted small">{m.dlb_no_moods()}</p>
        {/if}

        {#if backupPreview.skipped.length > 0}
          <div class="hr"></div>
          <p class="small" style="margin-bottom:var(--space-2)"><strong>{m.dlb_left_behind()}</strong></p>
          {#each backupPreview.skipped as skip (skip.kind)}
            <div class="rows-divide value-row">
              <span>{SKIP_LABELS[skip.kind]()}</span>
              {#if skip.count !== undefined}<strong>{skip.count}</strong>{/if}
            </div>
          {/each}
        {/if}
      </div>
      <p class="muted small" style="margin-bottom:var(--space-4)">{m.daylio_always_merge()}</p>
    {/if}
    <div class="stack-3">
      {#if daylioPreview && __PUBLIC_DEMO__}
        {@render demoStopsHere()}
      {:else if daylioPreview}
        <button class="btn btn-primary" data-confirm-daylio onclick={importDaylio}
          disabled={daylioPreview.unmappedMoodLabels.length > 0 || daylioImporting}>
          <span>{daylioImporting ? m.imp_running() : m.daylio_confirm({ count: daylioPreview.entryCount })}</span>
        </button>
      {/if}
      {#if backupPreview && !nothingArriving(backupPreview) && __PUBLIC_DEMO__}
        {@render demoStopsHere()}
      {:else if backupPreview && !nothingArriving(backupPreview)}
        <button class="btn btn-primary" data-confirm-backup onclick={importBackup}
          disabled={backupPreview.unmappedMoodNames.length > 0 || backupImporting}>
          <span>{backupImporting ? m.imp_running() : m.dlb_confirm()}</span>
        </button>
      {/if}
      <Progress run={daylioProgress} label={m.daylio_running_rows()} handle="daylio" />
      <Progress run={backupProgress} label={backupLabel} handle="daylio-backup" />
      <button class="btn btn-ghost" onclick={() => (daylioSheet = false)}><span>{m.cancel()}</span></button>
    </div>
  </Sheet>
</div>

{#snippet passwordField(id: string, loaded: boolean)}
  <!-- The backup password, the one place it is set or changed: the field holds whether one
       is saved and its action says Set or Change. Every wording is laid out in one cell and
       only its opacity moves, so the field keeps its size when a password is first saved. -->
  <div class="field" class:is-held={!loaded} data-backup-password-row>
    <span class="field-label" id="{id}-password-label">{m.backup_password_label()}</span>
    <button class="input pick press-wide" type="button" onclick={() => openPasswordSheet()} disabled={autoBusy}
      id="{id}-password-pick" aria-labelledby="{id}-password-label {id}-password-pick" data-change-backup-password>
      <Icon name="key" size={18} />
      <span class="pick-value swap" class:is-missing={loaded && !autoHasPassword}
        data-backup-password-state={!loaded ? 'loading' : autoHasPassword ? 'saved' : 'missing'}>
        <span class:is-on={loaded && autoHasPassword} aria-hidden={!loaded || !autoHasPassword}>{m.exp_backup_password_value_saved()}</span>
        <span class:is-on={loaded && !autoHasPassword} aria-hidden={!loaded || autoHasPassword}>{m.exp_backup_password_value_missing()}</span>
      </span>
      <span class="pick-action swap">
        <span class:is-on={!autoHasPassword} aria-hidden={autoHasPassword}>{m.exp_backup_password_set()}</span>
        <span class:is-on={autoHasPassword} aria-hidden={!autoHasPassword}>{m.exp_backup_password_change()}</span>
      </span>
    </button>
    <p class="pick-hint swap">
      <span class:is-on={loaded && autoHasPassword} aria-hidden={!loaded || !autoHasPassword}>{m.exp_backup_password_hint_saved()}</span>
      <span class:is-on={loaded && !autoHasPassword} aria-hidden={!loaded || autoHasPassword}>{m.exp_backup_password_hint_missing()}</span>
    </p>
  </div>
{/snippet}

<!-- The hosted demo shows every one of these screens and stops where a file
     would be written or read into the journal: an invented journal must not
     reach a real one. -->
<!-- Svelte compiles a snippet whether or not anything renders it, so the
     branch inside is what lets a production build drop the demo's line. -->
{#snippet folderSyncRows()}
  <!-- Folder sync, on Android and on the web: the folder above, read back, as the block's
       last field with its switch beside the label. Always laid out, so switching it moves
       nothing on the screen. -->
  <div class="field" data-folder-sync-row>
    <div class="spread">
      <span class="field-label">{m.exp_folder_title()}</span>
      <span class="folder-switch" class:is-loaded={autoFolderLoaded}>
        <Switch checked={autoFolderSync} label={m.exp_folder_title()} onChange={setFolderSync} />
      </span>
    </div>
    <p class="pick-hint">{m.exp_folder_note()}</p>
    <!-- Every wording laid out in one cell and crossfaded, so the first
         status read and a later outcome change no height and swap no text
         in a frame (the backup password line's own pattern). -->
    <p class="pick-hint swap" data-folder-sync-state={folderSyncState ?? 'loading'}>
      <span class:is-on={folderSyncState === 'never'} aria-hidden={folderSyncState !== 'never'}>{m.exp_folder_never()}</span>
      <span class:is-on={folderSyncState === 'merged'} aria-hidden={folderSyncState !== 'merged'}>{m.exp_folder_last_merged({ when: folderWhen })}</span>
      <span class:is-on={folderSyncState === 'wrong-password'} aria-hidden={folderSyncState !== 'wrong-password'}>{m.exp_folder_last_wrong_password({ when: folderWhen })}</span>
      <span class:is-on={folderSyncState === 'failed'} aria-hidden={folderSyncState !== 'failed'}>{m.exp_folder_last_failed({ when: folderWhen })}</span>
      <span class:is-on={folderSyncState === 'no-space'} aria-hidden={folderSyncState !== 'no-space'}>{m.exp_folder_last_no_space({ when: folderWhen })}</span>
      {#if webFolder}
        <span class:is-on={folderSyncState === 'needs-access'} aria-hidden={folderSyncState !== 'needs-access'}>{m.exp_folder_needs_access()}</span>
      {/if}
    </p>
  </div>
{/snippet}

{#snippet demoStopsHere()}
  {#if __PUBLIC_DEMO__}
    <p class="muted small" data-demo-no-export>{m.demo_no_export()}</p>
  {/if}
{/snippet}

<style>
  /* The stale mark's footprint, held whether a mark is in it or not. The
     tick sits at the slot's end edge, where it sat before the slot. */
  .backup-mark-slot {
    display: grid;
    flex: none;
    width: 28px;
    height: 28px;
    align-items: center;
    justify-items: end;
  }
  .backup-mark-slot > * {
    grid-area: 1 / 1;
  }
  .backup-tick {
    display: flex;
  }
  /* The same footprint as the tick it stands in for, on the warning ground. */
  .backup-stale-mark {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: var(--r-block);
  }
  /* From components.css once Settings stopped drawing one:
     this screen is the only reader left. */
  .hr {
    border: none;
    border-top: 1px solid var(--hairline);
    margin: var(--space-4) 0;
  }
  /* Two wordings in one cell: the cell is as big as the longer one either
     way, and changing state crossfades rather than swapping text in a
     frame. */
  .swap {
    display: inline-grid;
  }
  p.swap {
    display: grid;
  }
  /* The resting wording leaves selection and hit-testing once it has faded:
     visibility flips after the fade on the way out and at once on the way
     in. */
  .swap > * {
    grid-area: 1 / 1;
    opacity: 0;
    visibility: hidden;
    transition:
      opacity var(--dur-fast) var(--ease-out),
      visibility 0s linear var(--dur-fast);
  }
  .swap > .is-on {
    opacity: 1;
    visibility: visible;
    transition:
      opacity var(--dur-fast) var(--ease-out),
      visibility 0s;
  }
  /* One cell for a line and the line replacing it, while they cross. */
  .keyed {
    display: grid;
  }
  .keyed > * {
    grid-area: 1 / 1;
  }
  /* The backup blocks' status: the last backup in ink at a content title's weight, any
     note under it in grey, and "Back up now" the column's width under them. */
  .backup-status {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .backup-when {
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
    color: var(--text);
    margin: 0;
  }
  .backup-note {
    font-size: var(--text-sm);
    color: var(--text-2);
    margin: var(--space-1) 0 0;
  }
  /* A setting's field is a button holding the current value, with its action trailing in
     the accent ink. It is as wide as the column, so it presses at the wide depth
     (.press-wide, press.css). */
  .pick {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    text-align: left;
    cursor: pointer;
  }
  .pick-value {
    display: grid;
    flex: 1;
    min-width: 0;
    font-weight: var(--weight-bold);
    overflow-wrap: anywhere;
  }
  .pick-value.is-missing {
    color: var(--text-2);
    font-weight: var(--weight-medium);
  }
  .pick-action {
    color: var(--accent-ink);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .pick-hint {
    font-size: var(--text-sm);
    color: var(--text-2);
    margin: calc(-1 * var(--space-1)) 0 0;
  }
  /* A field whose value waits for the first read is held out of sight until it lands, then
     fades in where it already stands. */
  .field {
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .field.is-held {
    opacity: 0;
  }
  .web-access-lost {
    margin: var(--space-3) 0;
  }
  .folder-switch {
    display: inline-flex;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .folder-switch.is-loaded {
    opacity: 1;
  }
  .folder-switch:not(.is-loaded) :global(*) {
    transition: none;
  }
  .backup-password-error {
    color: var(--danger);
    margin: 0 0 var(--space-4);
  }
  /* InstallSheet's numbered steps. */
  .move-steps {
    margin: 0;
    padding-inline-start: var(--space-5);
  }
  .move-steps li + li {
    margin-top: var(--space-2);
  }
  .mode-mark {
    display: inline-flex;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .mode-mark.is-on {
    opacity: 1;
  }
</style>
