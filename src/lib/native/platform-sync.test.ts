import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// vitest.config.ts has no SvelteKit plugin, so the `$lib` alias
// platform-sync.ts uses for buildAndroidReminderPayload does not resolve here.
// payload.test.ts already pins its copy semantics; this mock keeps that
// resolution-only, an identity pass-through so assembleReminderSyncPayload's
// own tests below still check what it decides to pass in.
vi.mock('$lib/reminders/payload', () => ({
  buildAndroidReminderPayload: (input: unknown) => input
}));

import {
  assembleReminderSyncPayload,
  coalescing,
  schedulableReminders,
  type PlatformSyncDeps
} from './platform-sync';
import { PREFERENCE_DEFAULTS } from '../data/prefs/catalogue';

const TEXTS = {
  channelReminders: 'Reminders',
  channelCheckIn: 'Check-in',
  checkInTitle: 'Daily check-in',
  checkInBody: 'How are you today?',
  checkInMoods: ['awful', 'bad', 'meh', 'good', 'great'],
  doseTaken: 'Taken',
  doseDone: 'Done',
  doseSkip: 'Skip',
  doseNoted: 'Noted'
};

/* The registry's reminder switches and the quiet window, at the settings a
   journal that has never opened /settings/notifications is on: every case
   below that is not about them says so once rather than restating five
   fields. */
const ALL_ON = {
  remindersEnabled: true,
  wearElapsedEnabled: true,
  /* No area is hidden or finished - the tests that are about the cascade
     say so themselves. */
  areaStates: {},
  todayEpochDay: 20309,
  quietHours: { enabled: false, start: '22:00', end: '07:00' }
};

const REMINDER = {
  id: 'r-1',
  title: 'Estradiol patch',
  time: '20:00',
  recurrence: 'EVERY_N_DAYS' as const,
  interval: 3,
  anchorEpochDay: 20300,
  epochDay: null,
  enabled: true,
  autoSource: null,
  drug: null
};

describe('assembleReminderSyncPayload', () => {
  test('takes the latest entry day from the most recent entry', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [],
      recentEntries: [{ epochDay: 20309 }],
      checkInEnabled: false,
      checkInTime: '21:30',
      hideNotificationTitles: false,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS
    });

    expect(payload.latestEntryEpochDay).toBe(20309);
  });

  test('is null when there is no entry yet', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [],
      recentEntries: [],
      checkInEnabled: false,
      checkInTime: '21:30',
      hideNotificationTitles: false,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS
    });

    expect(payload.latestEntryEpochDay).toBeNull();
  });

  test('carries the check-in pause without changing the check-in preference', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [REMINDER],
      recentEntries: [],
      checkInEnabled: true,
      checkInTime: '21:30',
      checkInPausedThrough: 20311,
      hideNotificationTitles: false,
      ...ALL_ON,
      texts: TEXTS
    });

    expect(payload.checkInEnabled).toBe(true);
    expect(payload.checkInPausedThrough).toBe(20311);
  });

  test('checkInEnabled stays false when it was already off, regardless of a pause', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [REMINDER],
      recentEntries: [],
      checkInEnabled: false,
      checkInTime: '21:30',
      hideNotificationTitles: false,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS
    });

    expect(payload.checkInEnabled).toBe(false);
  });

  test('a fresh install hides reminder titles', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [REMINDER],
      recentEntries: [],
      checkInEnabled: true,
      checkInTime: '21:30',
      hideNotificationTitles: PREFERENCE_DEFAULTS.hideNotificationTitles,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS
    });

    expect(payload.hideNotificationTitles).toBe(true);
  });

  test('an install that has explicitly turned titles back on keeps that choice', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [REMINDER],
      recentEntries: [],
      checkInEnabled: true,
      checkInTime: '21:30',
      hideNotificationTitles: false,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS
    });

    expect(payload.hideNotificationTitles).toBe(false);
  });
});

describe('what a reminder notification says', () => {
  /* A medication reminder says what it reminds about. The words come from
     doseReminderLabel.ts; this is that they reach the native side, which shows `title` and
     `text` as they arrive. */
  test('each reminder carries the title and text its notification shows', () => {
    const payload = assembleReminderSyncPayload({
      reminders: [{ ...REMINDER, title: 'Sertraline', drug: 'Sertraline' }],
      recentEntries: [],
      checkInEnabled: false,
      checkInTime: '21:30',
      hideNotificationTitles: false,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS,
      notificationWords: (reminder) => ({ title: `${reminder.title} 50 mg, oral`, text: `Dose 2 of 2 a day · ${reminder.time}` })
    });
    expect(payload.reminders[0]).toMatchObject({ id: 'r-1', title: 'Sertraline 50 mg, oral', text: 'Dose 2 of 2 a day · 20:00', drug: 'Sertraline' });
  });
});

describe('schedulableReminders', () => {
  const WEAR = { ...REMINDER, id: 'r-2', title: 'Binder', autoSource: 'wear:session-1' };
  const STOCK = { ...REMINDER, id: 'r-3', title: 'Estradiol', autoSource: 'stock:estradiol' };
  /** No area hidden or finished, which is what every case below but the last
      two is about. */
  const GATES = { areaStates: {}, todayEpochDay: 20309 };

  test('schedules everything while both switches are on', () => {
    expect(
      schedulableReminders([REMINDER, WEAR, STOCK], { ...GATES, remindersEnabled: true, wearElapsedEnabled: true })
    ).toEqual([REMINDER, WEAR, STOCK]);
  });

  test('schedules nothing at all once reminders are off', () => {
    /* Off is final rather than a snooze, and it is the whole kind: a wear
       prompt is a reminder row, so nothing survives the outer switch. */
    expect(
      schedulableReminders([REMINDER, WEAR, STOCK], { ...GATES, remindersEnabled: false, wearElapsedEnabled: true })
    ).toEqual([]);
  });

  test('drops only the wear prompts when the wear switch alone is off', () => {
    expect(
      schedulableReminders([REMINDER, WEAR, STOCK], { ...GATES, remindersEnabled: true, wearElapsedEnabled: false })
    ).toEqual([REMINDER, STOCK]);
  });

  test('leaves the rows themselves alone, so turning the switch back on restores them', () => {
    /* The filter is over the payload, never over the journal: a person who
       silences reminders for a month keeps every rule exactly as they wrote
       it. */
    const rows = [REMINDER, WEAR];
    schedulableReminders(rows, { ...GATES, remindersEnabled: false, wearElapsedEnabled: false });
    expect(rows).toEqual([REMINDER, WEAR]);
  });

  /* Finishing the wear log silences its prompts the same way the switch
     does, and takes nothing else with it. */
  test('drops the wear prompts once the wear log is finished, switch on or not', () => {
    const finished = {
      areaStates: { wearSessions: { hidden: false, finishedEpochDay: 20000, suspendedEpochDay: null } },
      todayEpochDay: 20309,
      remindersEnabled: true,
      wearElapsedEnabled: true
    };

    expect(schedulableReminders([REMINDER, WEAR, STOCK], finished)).toEqual([REMINDER, STOCK]);
  });

  test('keeps them while the finish day is still ahead', () => {
    const notYet = {
      areaStates: { wearSessions: { hidden: false, finishedEpochDay: 20400, suspendedEpochDay: null } },
      todayEpochDay: 20309,
      remindersEnabled: true,
      wearElapsedEnabled: true
    };

    expect(schedulableReminders([REMINDER, WEAR, STOCK], notYet)).toEqual([REMINDER, WEAR, STOCK]);
  });
});

describe('what the payload carries about the registry', () => {
  const assemble = (over: Record<string, unknown>) =>
    assembleReminderSyncPayload({
      reminders: [REMINDER, { ...REMINDER, id: 'r-2', autoSource: 'wear:session-1' }],
      recentEntries: [],
      checkInEnabled: true,
      checkInTime: '21:30',
      hideNotificationTitles: false,
      ...ALL_ON,
      checkInPausedThrough: null,
      texts: TEXTS,
      ...over
    });

  test('hands the native side an empty schedule when the kind is switched off', () => {
    expect(assemble({ remindersEnabled: false }).reminders).toEqual([]);
  });

  test('carries the quiet window through untouched, for the native side to hold against', () => {
    /* Not applied here: an alarm's fire time is computed from its rule on the
       Java side, before any WebView exists, so the window crosses the bridge
       and QuietHours.java does the holding. */
    const quietHours = { enabled: true, start: '23:00', end: '06:30' };
    expect(assemble({ quietHours }).quietHours).toEqual(quietHours);
  });

  test('leaves the check-in alone when only the wear switch is off', () => {
    // Three switches over one payload, and none of them is a master switch
    // for the other two.
    const payload = assemble({ wearElapsedEnabled: false });
    expect(payload.checkInEnabled).toBe(true);
    expect(payload.reminders.map((r) => r.id)).toEqual(['r-1']);
  });
});

describe('coalescing', () => {
  test('queues a call that arrives while one is already running instead of overlapping or dropping it', async () => {
    let inFlight = 0;
    let concurrentPeak = 0;
    let completed = 0;
    const start = coalescing(
      async () => {
        inFlight++;
        concurrentPeak = Math.max(concurrentPeak, inFlight);
        await Promise.resolve();
        completed++;
        inFlight--;
      },
      () => {}
    );

    start();
    start();
    start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(concurrentPeak).toBe(1);
    expect(completed).toBe(2);
  });

  test('reports a failure through onError without breaking future calls', async () => {
    const errors: unknown[] = [];
    let succeed = false;
    const start = coalescing(
      async () => {
        if (!succeed) throw new Error('boom');
      },
      (error) => errors.push(error)
    );

    start();
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toHaveLength(1);

    succeed = true;
    start();
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toHaveLength(1);
  });
});

function makeDeps(overrides: Partial<PlatformSyncDeps> = {}): PlatformSyncDeps {
  return {
    isNative: () => true,
    isReady: () => true,
    isGateActive: () => false,
    todayEpochDay: () => 20313,
    prefs: {
      checkInEnabled: true,
      checkInTime: '21:30',
      checkInPausedThrough: null,
      hideNotificationTitles: false,
      remindersEnabled: true,
      wearElapsedEnabled: true,
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      disguise: false,
      palette: 'trans',
      launcherIconShape: 'current',
      settingUp: false,
      lockAfter: 'restart',
      allowScreenCapture: false
    },
    journal: {
      reminders: { getReminders: vi.fn().mockResolvedValue([REMINDER]) },
      entries: { recentDays: vi.fn().mockResolvedValue([{ epochDay: 20309 }]) },
      stock: { reconcileRunOutReminders: vi.fn().mockResolvedValue(undefined) },
      doses: {
        reconcileDoseReminders: vi.fn().mockResolvedValue(undefined),
        getSchedules: vi.fn().mockResolvedValue([])
      },
      regimen: { getEpisodes: vi.fn().mockResolvedValue([]) },
      areaStates: { getAreaStates: vi.fn().mockResolvedValue({}) }
    },
    onTablesWritten: vi.fn(),
    nativeReminders: {
      sync: vi.fn().mockResolvedValue(undefined),
      consumeLaunchRoute: vi.fn().mockResolvedValue({ route: null }),
      pendingDoseActions: vi.fn().mockResolvedValue({ actions: [] }),
      clearDoseActions: vi.fn().mockResolvedValue(undefined)
    },
    doseActions: {
      apply: vi.fn(),
      confirm: vi.fn(),
      resolveLaunchRoute: vi.fn(async (route: string) => route)
    },
    nativeDisguiseBridge: { setLauncherIdentity: vi.fn().mockResolvedValue(undefined) },
    androidLockTiming: { setTiming: vi.fn().mockResolvedValue(undefined) },
    androidScreenCapture: { setAllowed: vi.fn().mockResolvedValue(undefined) },
    androidBackButton: {
      addListener: vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
      minimizeApp: vi.fn().mockResolvedValue(undefined)
    },
    reminderTexts: () => TEXTS,
    reminderNotification: (reminder) => ({ title: reminder.title, text: reminder.time }),
    isValidLaunchRoute: () => true,
    currentPathname: () => '/',
    goto: vi.fn(),
    takeSharedPhotos: vi.fn().mockResolvedValue(false),
    replaceRoute: vi.fn(),
    navigationDepth: () => 0,
    ...overrides
  };
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe('startNativePlatformSync / stopNativePlatformSync', () => {
  let windowListeners: Record<string, Array<() => void>>;
  let documentListeners: Record<string, Array<() => void>>;
  // Module state (`subscribedToTableWrites`) is deliberately permanent for the
  // module's lifetime - see platform-sync.ts's own comment on why. That means
  // each test needs its own fresh copy of the module, not the one the top-level
  // `assembleReminderSyncPayload`/`coalescing` tests already imported.
  let platformSync: typeof import('./platform-sync');

  beforeEach(async () => {
    windowListeners = {};
    documentListeners = {};
    vi.stubGlobal('window', {
      location: { pathname: '/' },
      history: { length: 1, back: vi.fn() },
      addEventListener: vi.fn((event: string, listener: () => void) => {
        (windowListeners[event] ??= []).push(listener);
      }),
      removeEventListener: vi.fn((event: string, listener: () => void) => {
        windowListeners[event] = (windowListeners[event] ?? []).filter((l) => l !== listener);
      })
    });
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      addEventListener: vi.fn((event: string, listener: () => void) => {
        (documentListeners[event] ??= []).push(listener);
      }),
      removeEventListener: vi.fn((event: string, listener: () => void) => {
        documentListeners[event] = (documentListeners[event] ?? []).filter((l) => l !== listener);
      })
    });
    vi.resetModules();
    platformSync = await import('./platform-sync');
  });

  afterEach(() => {
    platformSync.stopNativePlatformSync();
    vi.unstubAllGlobals();
  });

  test.each([true, false])('Back backgrounds a gate without changing its deep route (ready: %s)', (ready) => {
    let gated = true;
    const deps = makeDeps({ isReady: () => ready, isGateActive: () => gated, navigationDepth: () => 2 });
    window.location.pathname = '/health/appointments';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    back();
    expect(deps.androidBackButton.minimizeApp).toHaveBeenCalledTimes(1);
    expect(window.history.back).not.toHaveBeenCalled();
    expect(deps.replaceRoute).not.toHaveBeenCalled();
    gated = false;
    back();
    expect(window.history.back).toHaveBeenCalledTimes(1);
  });

  test('Back on a gate closes a sheet open on it, and leaves the app only when none is', async () => {
    let gated = false;
    const deps = makeDeps({ isGateActive: () => gated });
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const { registerOverlay } = await import('../components/overlayLock');
    const dismiss = vi.fn();
    const release = registerOverlay({} as HTMLElement, { dismiss });
    gated = true;
    back();
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
    release();
    back();
    expect(deps.androidBackButton.minimizeApp).toHaveBeenCalledTimes(1);
  });

  /* The release of a back gesture comes in as this same Back. A step back drawn under it is
     committed by its owner; anything that takes the Back first returns the drawing to rest. */
  test('the release of a drawn step back commits it through the owner', async () => {
    const deps = makeDeps({ navigationDepth: () => 1 });
    window.location.pathname = '/entry/new';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const { registerStepBack } = await import('../navigation/stepBack');
    const preview = { begin: vi.fn(() => true), progress: vi.fn(), cancel: vi.fn() };
    const owner = vi.fn(() => true);
    const unregister = registerStepBack(owner, preview);
    back();
    expect(owner).toHaveBeenCalledTimes(1);
    expect(preview.cancel).not.toHaveBeenCalled();
    expect(window.history.back).not.toHaveBeenCalled();
    unregister();
  });

  test('a Back taken by an overlay, the gate or the route returns a drawn step back to rest', async () => {
    let gated = false;
    const deps = makeDeps({ navigationDepth: () => 1, isGateActive: () => gated });
    window.location.pathname = '/entry/new';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const { registerStepBack } = await import('../navigation/stepBack');
    const { registerOverlay } = await import('../components/overlayLock');
    const preview = { begin: vi.fn(() => true), progress: vi.fn(), cancel: vi.fn() };
    const unregister = registerStepBack(() => false, preview);
    const release = registerOverlay({} as HTMLElement, { dismiss: vi.fn() });
    back();
    expect(preview.cancel).toHaveBeenCalledTimes(1);
    release();
    gated = true;
    back();
    expect(preview.cancel).toHaveBeenCalledTimes(2);
    gated = false;
    back();
    expect(preview.cancel).toHaveBeenCalledTimes(3);
    expect(window.history.back).toHaveBeenCalledTimes(1);
    unregister();
  });

  test('the step back bridge is armed off at start and disarmed on stop', async () => {
    const setArmed = vi.fn().mockResolvedValue(undefined);
    const addListener = vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) });
    const deps = makeDeps({ androidStepBack: { setArmed, addListener } as unknown as PlatformSyncDeps['androidStepBack'] });
    platformSync.startNativePlatformSync(deps);
    expect(setArmed).toHaveBeenLastCalledWith({ armed: false });
    expect(addListener.mock.calls.map((c) => c[0]).sort()).toEqual(['backCancelled', 'backProgress', 'backStarted']);
    platformSync.stopNativePlatformSync();
    expect(setArmed).toHaveBeenCalledTimes(2);
  });

  test('does not mirror unhydrated preferences or read the journal before it opens', async () => {
    const deps = makeDeps({ isReady: () => false, isGateActive: () => true });
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(deps.androidBackButton.addListener).toHaveBeenCalledTimes(1);
    expect(deps.nativeDisguiseBridge.setLauncherIdentity).not.toHaveBeenCalled();
    expect(deps.androidLockTiming.setTiming).not.toHaveBeenCalled();
    expect(deps.androidScreenCapture.setAllowed).not.toHaveBeenCalled();
    expect(deps.journal.reminders.getReminders).not.toHaveBeenCalled();
    expect(deps.journal.stock.reconcileRunOutReminders).not.toHaveBeenCalled();
    expect(deps.journal.doses.reconcileDoseReminders).not.toHaveBeenCalled();
    expect(deps.nativeReminders.consumeLaunchRoute).not.toHaveBeenCalled();
    expect(deps.takeSharedPhotos).not.toHaveBeenCalled();
  });

  test('Back closes the nested calendar and sheet before navigating', async () => {
    const deps = makeDeps({ navigationDepth: () => 1 });
    window.location.pathname = '/health/appointments';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const { registerOverlay, registerOverlayRegion } = await import('../components/overlayLock');
    const container = { contains: () => true } as unknown as HTMLElement;
    const dismissSheet = vi.fn();
    const releaseSheet = registerOverlay(container, { dismiss: dismissSheet });
    const dismissCalendar = vi.fn(() => releaseCalendar());
    const releaseCalendar = registerOverlayRegion(container, container, { dismiss: dismissCalendar });

    back();
    expect(dismissCalendar).toHaveBeenCalledTimes(1);
    expect(dismissSheet).not.toHaveBeenCalled();
    expect(window.history.back).not.toHaveBeenCalled();
    back();
    expect(dismissSheet).toHaveBeenCalledTimes(1);
    expect(window.history.back).not.toHaveBeenCalled();
    releaseSheet();
    back();
    expect(window.history.back).toHaveBeenCalledTimes(1);
    expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
  });

  test('Back closes a calendar outside a sheet before minimizing at home', async () => {
    const deps = makeDeps();
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const { registerOverlayRegion } = await import('../components/overlayLock');
    const container = {} as HTMLElement;
    const dismiss = vi.fn(() => release());
    const release = registerOverlayRegion(container, container, { dismiss });
    back();
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
    back();
    expect(deps.androidBackButton.minimizeApp).toHaveBeenCalledTimes(1);
  });

  test('Back stays with a non-dismissible surface and ignores a torn-down listener', async () => {
    const deps = makeDeps();
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const { registerOverlay } = await import('../components/overlayLock');
    const release = registerOverlay({} as HTMLElement);
    back();
    back();
    expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
    release();
    platformSync.stopNativePlatformSync();
    back();
    expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
  });

  test('setup Back delegates to its mounted stepper and Welcome minimizes', async () => {
    const { registerSetupBack } = await import('../onboarding/back');
    const deps = makeDeps();
    window.location.pathname = '/onboarding';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const previous = vi.fn().mockReturnValue(true);
    const unregister = registerSetupBack(previous);
    try {
      back();
      expect(previous).toHaveBeenCalledTimes(1);
      expect(window.history.back).not.toHaveBeenCalled();
      expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
      previous.mockReturnValue(false);
      back();
      expect(deps.androidBackButton.minimizeApp).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  test('a new entry past its first step goes one step back, with or without history behind it', async () => {
    const { registerStepBack } = await import('../navigation/stepBack');
    const deps = makeDeps();
    window.location.pathname = '/entry/new/today';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    const stepped = vi.fn().mockReturnValue(true);
    const unregister = registerStepBack(stepped);
    try {
      back();
      expect(stepped).toHaveBeenCalledTimes(1);
      expect(deps.replaceRoute).not.toHaveBeenCalled();
      expect(window.history.back).not.toHaveBeenCalled();
      // On the first step the owner declines and Back leaves as it always has.
      stepped.mockReturnValue(false);
      back();
      expect(deps.replaceRoute).toHaveBeenCalledExactlyOnceWith('/');
    } finally {
      unregister();
    }
  });

  test('Back replaces a deep link with home when no surface or history remains', () => {
    const deps = makeDeps();
    window.location.pathname = '/health/appointments';
    platformSync.startNativePlatformSync(deps);
    const back = vi.mocked(deps.androidBackButton.addListener).mock.calls[0][1];
    back();
    expect(deps.replaceRoute).toHaveBeenCalledExactlyOnceWith('/');
    expect(window.history.back).not.toHaveBeenCalled();
    expect(deps.androidBackButton.minimizeApp).not.toHaveBeenCalled();
  });

  test('runs the initial reminder sync, stock and dose reminder reconciliation, disguise, lock-timing and screen-capture sync on start', async () => {
    const deps = makeDeps();
    platformSync.startNativePlatformSync(deps);
    await flush();

    expect(deps.nativeReminders.sync).toHaveBeenCalledTimes(1);
    expect(deps.journal.stock.reconcileRunOutReminders).toHaveBeenCalledWith(20313);
    // An episode whose end day came while the app was closed.
    expect(deps.journal.doses.reconcileDoseReminders).toHaveBeenCalledWith(20313);
    expect(deps.nativeDisguiseBridge.setLauncherIdentity).toHaveBeenCalledWith({ disguised: false, palette: 'trans', shape: 'current' });
    expect(deps.androidLockTiming.setTiming).toHaveBeenCalledWith({ timing: 'restart' });
    expect(deps.androidScreenCapture.setAllowed).toHaveBeenCalledWith({ allowed: false });
  });

  test('hands the launcher both halves of its identity, so the icon follows the flag', async () => {
    /* The launcher alias is the palette's unless disguise is on, in which case it is the
       disguised one whatever the flag says. Both values travel on one call rather than two,
       because the native side has to decide between them - a flag cannot quietly outrank a
       disguise by arriving second. */
    const deps = makeDeps({ prefs: { ...makeDeps().prefs, palette: 'nonbinary' } });
    platformSync.startNativePlatformSync(deps);
    await flush();

    expect(deps.nativeDisguiseBridge.setLauncherIdentity).toHaveBeenCalledWith({
      disguised: false,
      palette: 'nonbinary',
      shape: 'current'
    });
  });

  test('sends round shape with the selected palette', async () => {
    const deps = makeDeps({ prefs: { ...makeDeps().prefs, palette: 'nonbinary', launcherIconShape: 'round' } });
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(deps.nativeDisguiseBridge.setLauncherIdentity).toHaveBeenCalledWith({
      disguised: false,
      palette: 'nonbinary',
      shape: 'round'
    });
  });

  test('re-syncs screen-capture when the preference changes', async () => {
    const deps = makeDeps({ prefs: { ...makeDeps().prefs, allowScreenCapture: true } });
    platformSync.startNativePlatformSync(deps);
    await flush();

    expect(deps.androidScreenCapture.setAllowed).toHaveBeenCalledWith({ allowed: true });
  });

  test('subscribes to reminder/entry/pause/area-state and dose/stock writes exactly once, ever', async () => {
    const onTablesWritten = vi.fn();
    const firstDeps = makeDeps({ onTablesWritten });
    platformSync.startNativePlatformSync(firstDeps);
    await flush();
    expect(onTablesWritten).toHaveBeenCalledTimes(2);

    // A restart - as every preference change in +layout.svelte's effect
    // triggers - must not add another subscription: onTablesWritten has no
    // unsubscribe, so a second one would leak for the rest of the session.
    platformSync.stopNativePlatformSync();
    const secondDeps = makeDeps({ onTablesWritten });
    platformSync.startNativePlatformSync(secondDeps);
    await flush();
    expect(onTablesWritten).toHaveBeenCalledTimes(2);
  });

  test('resyncs reminder schedules when a reminder or entry write is announced', async () => {
    const onTablesWritten = vi.fn();
    const deps = makeDeps({ onTablesWritten });
    platformSync.startNativePlatformSync(deps);
    await flush();
    const notifyReminderWrites = onTablesWritten.mock.calls[0][0] as (tables: string[]) => void;

    notifyReminderWrites(['entry']);
    await flush();

    expect(deps.nativeReminders.sync).toHaveBeenCalledTimes(2);
  });

  test('words each notification from the journal\'s regimens and schedules as they are now', async () => {
    const episode = { id: 'ep-1', drug: 'Sertraline' };
    const schedule = { id: 's-1', episodeId: 'ep-1' };
    const reminderNotification = vi.fn((reminder: { title: string; time: string }) => ({ title: `${reminder.title} 50 mg, oral`, text: reminder.time }));
    const deps = makeDeps({ reminderNotification: reminderNotification as unknown as PlatformSyncDeps['reminderNotification'] });
    vi.mocked(deps.journal.regimen.getEpisodes).mockResolvedValue([episode] as never);
    vi.mocked(deps.journal.doses.getSchedules).mockResolvedValue([schedule] as never);
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(reminderNotification).toHaveBeenCalledWith(REMINDER, {
      reminders: [REMINDER],
      episodes: [episode],
      schedules: [schedule],
      todayEpochDay: 20313
    });
    expect(vi.mocked(deps.nativeReminders.sync).mock.calls[0][0].reminders[0]).toMatchObject({ title: 'Estradiol patch 50 mg, oral', text: '20:00' });
  });

  test('hands the native side the check-in pause from the preference', async () => {
    const deps = makeDeps();
    deps.prefs.checkInPausedThrough = 20316;
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(vi.mocked(deps.nativeReminders.sync).mock.calls[0][0].checkInPausedThrough).toBe(20316);
  });

  test('area-state writes cancel finished wear reminders and restore them when tracking resumes', async () => {
    const onTablesWritten = vi.fn();
    const wear = { ...REMINDER, id: 'wear-1', autoSource: 'wear:session-1' };
    const deps = makeDeps({ onTablesWritten });
    vi.mocked(deps.journal.reminders.getReminders).mockResolvedValue([REMINDER, wear]);
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(vi.mocked(deps.nativeReminders.sync).mock.calls[0][0].reminders).toMatchObject([REMINDER, wear]);

    const notifyReminderWrites = onTablesWritten.mock.calls[0][0] as (tables: string[]) => void;
    vi.mocked(deps.journal.areaStates.getAreaStates).mockResolvedValue({
      wearSessions: { hidden: false, finishedEpochDay: 20313, suspendedEpochDay: null }
    });
    notifyReminderWrites(['areaState']);
    await flush();
    expect(deps.nativeReminders.sync).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.nativeReminders.sync).mock.calls[1][0].reminders).toMatchObject([REMINDER]);

    vi.mocked(deps.journal.areaStates.getAreaStates).mockResolvedValue({});
    notifyReminderWrites(['areaState']);
    await flush();
    expect(deps.nativeReminders.sync).toHaveBeenCalledTimes(3);
    expect(vi.mocked(deps.nativeReminders.sync).mock.calls[2][0].reminders).toMatchObject([REMINDER, wear]);
  });

  test('reconciles stock run-out reminders when a dose or stock write is announced', async () => {
    const onTablesWritten = vi.fn();
    const deps = makeDeps({ onTablesWritten });
    platformSync.startNativePlatformSync(deps);
    await flush();
    const notifyStockWrites = onTablesWritten.mock.calls[1][0] as (tables: string[]) => void;

    notifyStockWrites(['stock']);
    await flush();

    expect(deps.journal.stock.reconcileRunOutReminders).toHaveBeenCalledTimes(2);
  });

  test('resyncs on visibility change and consumes a pending launch route', async () => {
    const deps = makeDeps({ isValidLaunchRoute: (route) => route === '/entry/new/today' });
    (deps.nativeReminders.consumeLaunchRoute as ReturnType<typeof vi.fn>).mockResolvedValue({
      route: '/entry/new/today'
    });
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(deps.goto).toHaveBeenCalledWith('/entry/new/today');

    (deps.goto as ReturnType<typeof vi.fn>).mockClear();
    (deps.nativeReminders.sync as ReturnType<typeof vi.fn>).mockClear();
    documentListeners.visibilitychange[0]();
    await flush();

    expect(deps.nativeReminders.sync).toHaveBeenCalledTimes(1);
    expect(deps.goto).toHaveBeenCalledWith('/entry/new/today');
  });

  /* Setup goes to its own steps and back to /onboarding when sent anywhere else, so a
     share or a launch route waits in native until setup is over; the layout restarts
     this module when it is. */
  test('takes no share and opens no launch route while setup is running', async () => {
    const deps = makeDeps({ takeSharedPhotos: vi.fn().mockResolvedValue(true) });
    deps.prefs.settingUp = true;
    (deps.nativeReminders.consumeLaunchRoute as ReturnType<typeof vi.fn>).mockResolvedValue({ route: '/entry/new/today' });
    platformSync.startNativePlatformSync(deps);
    await flush();
    documentListeners.visibilitychange[0]();
    await flush();
    expect(deps.takeSharedPhotos).not.toHaveBeenCalled();
    expect(deps.nativeReminders.consumeLaunchRoute).not.toHaveBeenCalled();
    expect(deps.goto).not.toHaveBeenCalled();
  });

  /* The journal can be ready behind the lock gate. A share waits for the gate to clear,
     so not even a refusal shows over it; the layout restarts this module on unlock. */
  test('takes no share while the gate is up', async () => {
    const deps = makeDeps({ takeSharedPhotos: vi.fn().mockResolvedValue(true), isGateActive: () => true });
    platformSync.startNativePlatformSync(deps);
    await flush();
    documentListeners.visibilitychange[0]();
    await flush();
    expect(deps.takeSharedPhotos).not.toHaveBeenCalled();
    expect(deps.goto).not.toHaveBeenCalled();
  });

  /* Photos shared from another app are taken once the journal is open, never over the
     gate, and Photos asks for their day. On Photos already, the waiting share reaches it
     without a navigation (pendingPick.whenHeld). */
  test('takes a share after unlock and opens Photos for it', async () => {
    const deps = makeDeps({ takeSharedPhotos: vi.fn().mockResolvedValue(true) });
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(deps.goto).toHaveBeenCalledWith('/media/photos');

    (deps.goto as ReturnType<typeof vi.fn>).mockClear();
    const onPhotos = makeDeps({ takeSharedPhotos: vi.fn().mockResolvedValue(true), currentPathname: () => '/media/photos' });
    platformSync.startNativePlatformSync(onPhotos);
    await flush();
    expect(onPhotos.takeSharedPhotos).toHaveBeenCalled();
    expect(onPhotos.goto).not.toHaveBeenCalled();
  });

  test('takes a share the moment native reports it, with the app in front', async () => {
    const deps = makeDeps();
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(deps.goto).not.toHaveBeenCalled();
    (deps.takeSharedPhotos as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (window as unknown as { __launchRouteFromNative: () => void }).__launchRouteFromNative();
    await flush();
    expect(deps.goto).toHaveBeenCalledWith('/media/photos');
  });

  /* A face on the check-in notification, touched while the app is already in front, brings
     no focus or visibility event (the activity never paused), so the route it stored waited
     for the next one. MainActivity.onNewIntent calls this hook instead. */
  test('opens a launch route the moment native reports a new one, with no focus event', async () => {
    const deps = makeDeps({ isValidLaunchRoute: (route) => route === '/entry/new/today?seedMood=3' });
    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(deps.goto).not.toHaveBeenCalled();

    (deps.nativeReminders.consumeLaunchRoute as ReturnType<typeof vi.fn>).mockResolvedValue({
      route: '/entry/new/today?seedMood=3'
    });
    (window as unknown as { __launchRouteFromNative: () => void }).__launchRouteFromNative();
    await flush();
    expect(deps.goto).toHaveBeenCalledWith('/entry/new/today?seedMood=3');

    platformSync.stopNativePlatformSync();
    expect((window as unknown as { __launchRouteFromNative?: () => void }).__launchRouteFromNative).toBeUndefined();
  });

  /* A Taken or Skip tap kept while the journal was locked is written, cleared and said out
     loud once it is open. */
  const tap = (id: string, action: 'taken' | 'skipped') => ({
    id, reminderId: 'r-1', drug: 'Estradiol', action, postedAt: 1, at: 2
  });

  test('applies kept dose taps once the journal is open, clears them and confirms each', async () => {
    const deps = makeDeps();
    (deps.nativeReminders.pendingDoseActions as ReturnType<typeof vi.fn>).mockResolvedValue({
      actions: [tap('a1', 'taken'), tap('a2', 'skipped')]
    });
    (deps.doseActions.apply as ReturnType<typeof vi.fn>).mockImplementation(async (action: { id: string }) => ({
      id: action.id, result: 'logged', doseId: `d-${action.id}`
    }));
    platformSync.startNativePlatformSync(deps);
    await flush();
    await flush();

    expect((deps.doseActions.apply as ReturnType<typeof vi.fn>).mock.calls.map(([a]) => a.id)).toEqual(['a1', 'a2']);
    expect(deps.nativeReminders.clearDoseActions).toHaveBeenCalledWith({ ids: ['a1', 'a2'] });
    expect((deps.doseActions.confirm as ReturnType<typeof vi.fn>).mock.calls.map(([o]) => o.id)).toEqual(['a1', 'a2']);
  });

  test('keeps a dose tap whose write failed, for the next time the app comes back', async () => {
    const deps = makeDeps();
    (deps.nativeReminders.pendingDoseActions as ReturnType<typeof vi.fn>).mockResolvedValue({
      actions: [tap('a1', 'taken'), tap('a2', 'skipped')]
    });
    (deps.doseActions.apply as ReturnType<typeof vi.fn>).mockImplementation(async (action: { id: string }) => {
      if (action.id === 'a1') throw new Error('write failed');
      return { id: action.id, result: 'logged', doseId: 'd' };
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    platformSync.startNativePlatformSync(deps);
    await flush();
    await flush();
    error.mockRestore();

    expect(deps.nativeReminders.clearDoseActions).toHaveBeenCalledWith({ ids: ['a2'] });
    expect((deps.doseActions.confirm as ReturnType<typeof vi.fn>).mock.calls.map(([o]) => o.id)).toEqual(['a2']);
  });

  test('a dose reminder route is resolved to its drug before the app navigates', async () => {
    const deps = makeDeps({ isValidLaunchRoute: () => true });
    (deps.nativeReminders.consumeLaunchRoute as ReturnType<typeof vi.fn>).mockResolvedValue({
      route: '/care/doses?add=1&reminder=r-1'
    });
    (deps.doseActions.resolveLaunchRoute as ReturnType<typeof vi.fn>).mockResolvedValue('/care/doses?add=1&episode=e-1');
    platformSync.startNativePlatformSync(deps);
    await flush();
    await flush();
    expect(deps.goto).toHaveBeenCalledWith('/care/doses?add=1&episode=e-1');
  });

  test('leaves nothing behind after stop: every removable listener it attached is removed', async () => {
    const deps = makeDeps();
    const removeBackButtonHandle = vi.fn().mockResolvedValue(undefined);
    deps.androidBackButton.addListener = vi.fn().mockResolvedValue({ remove: removeBackButtonHandle });

    platformSync.startNativePlatformSync(deps);
    await flush();
    expect(windowListeners.focus).toHaveLength(1);
    expect(documentListeners.visibilitychange).toHaveLength(1);

    platformSync.stopNativePlatformSync();
    await flush();

    expect(windowListeners.focus ?? []).toHaveLength(0);
    expect(documentListeners.visibilitychange ?? []).toHaveLength(0);
    expect(removeBackButtonHandle).toHaveBeenCalledTimes(1);
  });

  test('stopping is a no-op when nothing is active', () => {
    expect(() => platformSync.stopNativePlatformSync()).not.toThrow();
  });

  test('starting again while active stops the previous run first, so nothing doubles up', async () => {
    const firstDeps = makeDeps();
    platformSync.startNativePlatformSync(firstDeps);
    await flush();

    const secondDeps = makeDeps();
    platformSync.startNativePlatformSync(secondDeps);
    await flush();

    expect(windowListeners.focus).toHaveLength(1);
    expect(documentListeners.visibilitychange).toHaveLength(1);

    platformSync.stopNativePlatformSync();
    await flush();
    expect(windowListeners.focus ?? []).toHaveLength(0);
    expect(documentListeners.visibilitychange ?? []).toHaveLength(0);
  });
  test('permanent write listeners and queued work do nothing after stop', async () => {
    const listeners: ((tables: string[]) => void)[] = [];
    const deps = makeDeps({ onTablesWritten: (listener) => listeners.push(listener) });
    let finishRead: (value: typeof REMINDER[]) => void;
    vi.mocked(deps.journal.reminders.getReminders).mockReturnValue(new Promise((resolve) => { finishRead = resolve; }));
    platformSync.startNativePlatformSync(deps);
    listeners.forEach((listener) => listener(['areaState', 'stock']));
    await flush();
    platformSync.stopNativePlatformSync();
    const reconciles = vi.mocked(deps.journal.stock.reconcileRunOutReminders).mock.calls.length;
    finishRead!([REMINDER]);
    await flush();
    listeners.forEach((listener) => listener(['areaState', 'stock']));
    await flush();
    expect(deps.nativeReminders.sync).not.toHaveBeenCalled();
    expect(deps.journal.reminders.getReminders).toHaveBeenCalledTimes(1);
    expect(deps.journal.stock.reconcileRunOutReminders).toHaveBeenCalledTimes(reconciles);
  });

  test('preference bridge failures are caught and reported', async () => {
    const error = new Error('bridge failed');
    const deps = makeDeps();
    vi.mocked(deps.nativeDisguiseBridge.setLauncherIdentity).mockRejectedValue(error);
    vi.mocked(deps.androidLockTiming.setTiming).mockRejectedValue(error);
    vi.mocked(deps.androidScreenCapture.setAllowed).mockRejectedValue(error);
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      platformSync.startNativePlatformSync(deps);
      await flush();
      expect(report).toHaveBeenCalledTimes(3);
      expect(report).toHaveBeenCalledWith(error);
    } finally { report.mockRestore(); }
  });

});
