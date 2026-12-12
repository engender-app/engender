import assert from 'node:assert/strict';
import { test } from 'vitest';
import { startOfDayTimestamp } from './epochDay.ts';
import {
  BACKUP_FIRST_NOTICE_DAYS,
  BACKUP_FIRST_NOTICE_ENTRIES,
  BACKUP_NOTICE_RETURN_DAYS,
  BACKUP_STALE_DAYS,
  backupAgeDays,
  backupIsStale,
  backupNoticeKind,
  backupStanding,
  storageNoticeDismissal,
  storageNoticeShows,
  safariInstallationTarget
} from './backupHealth.ts';

test('a journal never exported has no age, and is not stale either', () => {
  assert.equal(backupAgeDays(null, 20676), null);
  assert.equal(backupIsStale(null, 20676), false);
});

test('staleness turns over after thirty days, not on the thirtieth', () => {
  // Local midnight, not epochDay * 86400000: the second is a UTC instant
  // and lands on the day before in every timezone west of Greenwich.
  const thirty = startOfDayTimestamp(20676 - BACKUP_STALE_DAYS);
  assert.equal(backupAgeDays(thirty, 20676), 30);
  assert.equal(backupIsStale(thirty, 20676), false);
  assert.equal(backupIsStale(startOfDayTimestamp(20676 - BACKUP_STALE_DAYS - 1), 20676), true);
});

/* Not stale is not the same as backed up. Export & import drew its success tick for every
   journal that was not stale, and one never exported is not stale, so "none from this
   device" sat beside a tick. */
test('a journal never exported stands apart from a recent backup and a stale one', () => {
  const today = 20676;
  assert.equal(backupStanding(null, today), 'never');
  assert.equal(backupStanding(startOfDayTimestamp(today), today), 'recent');
  assert.equal(backupStanding(startOfDayTimestamp(today - BACKUP_STALE_DAYS), today), 'recent');
  assert.equal(backupStanding(startOfDayTimestamp(today - BACKUP_STALE_DAYS - 1), today), 'stale');
});

test('a backup made today is nought days old, not one', () => {
  assert.equal(backupAgeDays(startOfDayTimestamp(20676) + 13 * 3_600_000, 20676), 0);
});

/* (U2): the browser's refusal to keep storage used to be a toast over the Welcome screen on
   every cold load. It is a Home notice now, and only while it asks for something the person
   has not done. */
test('other browsers show the storage notice only after persistence refusal and before a first backup', () => {
  const recent = startOfDayTimestamp(20676 - 3);
  assert.equal(storageNoticeShows({ persistDenied: true, dismissed: false, lastBackupAt: null }), true);
  assert.equal(storageNoticeShows({ persistDenied: true, dismissed: false, lastBackupAt: recent }), false);
  assert.equal(storageNoticeShows({ persistDenied: false, dismissed: false, lastBackupAt: null }), false);
  assert.equal(storageNoticeShows({ persistDenied: true, dismissed: true, lastBackupAt: null }), false);
});

/* Review finding: it used to come back once the backup that answered it
   turned thirty days old, which made a one-time explanation a recurring
   reminder beside the stale-backup notice that already is one. */
test('the storage notice does not come back when the backup that answered it goes stale', () => {
  const today = 20676;
  const old = startOfDayTimestamp(today - BACKUP_STALE_DAYS - 1);
  assert.equal(storageNoticeShows({ persistDenied: true, dismissed: false, lastBackupAt: old }), false);
  assert.equal(backupIsStale(old, today), true);
});

const iosSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

test('Safari installation advice is selected independently of the persistence answer', () => {
  for (const [userAgent, target] of [[iosSafari, 'ios'], [macSafari, 'mac']] as const) {
    const safariInstallation = safariInstallationTarget({ userAgent, standalone: false, maxTouchPoints: 0 });
    assert.equal(safariInstallation, target);
    for (const persistDenied of [false, true]) {
      assert.equal(storageNoticeShows({ persistDenied, dismissed: false, lastBackupAt: null, safariInstallation }), true);
      assert.equal(storageNoticeShows({ persistDenied, dismissed: true, lastBackupAt: null, safariInstallation }), false);
      assert.equal(storageNoticeShows({ persistDenied, dismissed: false, lastBackupAt: 123, safariInstallation }), false);
    }
  }
});

test('installed Safari and other browsers receive no Safari installation advice', () => {
  for (const userAgent of [iosSafari, macSafari]) {
    assert.equal(safariInstallationTarget({ userAgent, standalone: true, maxTouchPoints: 0 }), null);
  }
  for (const userAgent of [
    iosSafari.replace('Version/18.0', 'CriOS/130.0'),
    iosSafari.replace('Version/18.0', 'FxiOS/130.0'),
    macSafari.replace('Version/18.0', 'Chrome/130.0'),
    macSafari.replace('Version/18.0', 'Version/16.0'),
    'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0'
  ]) assert.equal(safariInstallationTarget({ userAgent, standalone: false, maxTouchPoints: 0 }), null);
  assert.equal(safariInstallationTarget({ userAgent: macSafari, standalone: false, maxTouchPoints: 5 }), 'ios');
  assert.equal(safariInstallationTarget({ userAgent: iosSafari.replace('Version/18.0', 'Version/16.4'), standalone: false, maxTouchPoints: 5 }), 'ios');
});

/* One backup notice, two states: no copy yet, or the last copy is old. A journal never exported
   has nothing worth a notice until it holds something to lose; past that, Home says no copy
   exists. */
const today = 20676;
const DAY = 86_400_000;
const now = startOfDayTimestamp(today) + 10 * 3_600_000;
const base = { lastBackupAt: null, dismissedAt: null, entryCount: 0, firstEntryDay: null, today, now };

/* The values are a design choice (ticket 01); a change to one is deliberate, so it fails here. */
test('the notice thresholds and return interval are the agreed values', () => {
  assert.equal(BACKUP_FIRST_NOTICE_ENTRIES, 5);
  assert.equal(BACKUP_FIRST_NOTICE_DAYS, 14);
  assert.equal(BACKUP_NOTICE_RETURN_DAYS, 14);
});

test('a journal with no backup and enough entries shows the first-backup notice; a small one does not', () => {
  assert.equal(backupNoticeKind({ ...base, entryCount: BACKUP_FIRST_NOTICE_ENTRIES, firstEntryDay: today - 2 }), 'first');
  assert.equal(backupNoticeKind({ ...base, entryCount: BACKUP_FIRST_NOTICE_ENTRIES - 1, firstEntryDay: today - 2 }), null);
  assert.equal(backupNoticeKind({ ...base }), null);
});

test('a journal with no backup and a first entry long enough ago shows it, however few entries', () => {
  assert.equal(backupNoticeKind({ ...base, entryCount: 1, firstEntryDay: today - BACKUP_FIRST_NOTICE_DAYS }), 'first');
  assert.equal(backupNoticeKind({ ...base, entryCount: 1, firstEntryDay: today - BACKUP_FIRST_NOTICE_DAYS + 1 }), null);
});

/* A count read that failed reaches Home as no answer (the fold stops waiting for a failed read), so
   the notice must stay away rather than guess either way. */
test('an unanswered or failed count shows nothing rather than guessing', () => {
  assert.equal(backupNoticeKind({ ...base, entryCount: null, firstEntryDay: null }), null);
});

test('a backed-up journal never gets the first-backup notice, and a stale one gets the stale notice', () => {
  const recent = startOfDayTimestamp(today - 3);
  const old = startOfDayTimestamp(today - BACKUP_STALE_DAYS - 1);
  assert.equal(backupNoticeKind({ ...base, lastBackupAt: recent, entryCount: 99, firstEntryDay: today - 200 }), null);
  assert.equal(backupNoticeKind({ ...base, lastBackupAt: old, entryCount: 99, firstEntryDay: today - 200 }), 'stale');
});

/* Dismissing the stale notice was only ever undone by a backup. Where nothing backs up on a
   schedule (Firefox, Safari) one tap silenced it for good. */
for (const [name, lastBackupAt, extra] of [
  ['first-backup', null, { entryCount: 20, firstEntryDay: today - 40 }],
  ['stale-backup', startOfDayTimestamp(today - 60), { entryCount: 20, firstEntryDay: today - 200 }]
] as const) {
  const kind = name === 'first-backup' ? 'first' : 'stale';
  const state = { ...base, ...extra, lastBackupAt };

  test(`the ${name} notice, dismissed, stays away through the interval and comes back after it`, () => {
    const dismissedAt = now - 2 * 3_600_000;
    assert.equal(backupNoticeKind({ ...state, dismissedAt }), null);
    const nearlyBack = now - (BACKUP_NOTICE_RETURN_DAYS * DAY - 1);
    assert.equal(backupNoticeKind({ ...state, dismissedAt: nearlyBack }), null);
    const due = now - BACKUP_NOTICE_RETURN_DAYS * DAY;
    assert.equal(backupNoticeKind({ ...state, dismissedAt: due }), kind);
  });

  test(`the ${name} notice treats a dismissal stamped in the future as expired, not as silence for good`, () => {
    assert.equal(backupNoticeKind({ ...state, dismissedAt: now + 400 * DAY }), kind);
  });
}

test('a successful backup ends the first-backup notice for good', () => {
  const state = { ...base, entryCount: 20, firstEntryDay: today - 40 };
  assert.equal(backupNoticeKind({ ...state, dismissedAt: null }), 'first');
  assert.equal(backupNoticeKind({ ...state, dismissedAt: null, lastBackupAt: now }), null);
  assert.equal(backupNoticeKind({ ...state, dismissedAt: now - 400 * DAY, lastBackupAt: now }), null);
});

/* Dismissing the storage notice used to let the first-backup notice open in its place, one
   frame after the person said "not now" to the same ask. */
test('dismissing the storage notice keeps the backup notice away until its interval passes', () => {
  const state = { ...base, entryCount: 20, firstEntryDay: today - 40 };
  assert.equal(backupNoticeKind({ ...state }), 'first');
  const written = storageNoticeDismissal(now);
  assert.equal(written.storageNoticeDismissed, true);
  assert.equal(backupNoticeKind({ ...state, dismissedAt: written.backupNoticeDismissedAt }), null);
  assert.equal(backupNoticeKind({ ...state, dismissedAt: written.backupNoticeDismissedAt, now: now + BACKUP_NOTICE_RETURN_DAYS * DAY }), 'first');
});
