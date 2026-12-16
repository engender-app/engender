import type { Reminder } from '#lib/data/types.ts';
import type { QuietHours } from '#lib/unprompted/quietHours.ts';
import type { NativeReminderSyncPayload, NativeReminderTexts } from './native-bridge';

export function buildAndroidReminderPayload(input: {
  reminders: Reminder[];
  checkInEnabled: boolean;
  checkInTime: string;
  checkInPausedThrough: number | null;
  latestEntryEpochDay: number | null;
  hideNotificationTitles: boolean;
  quietHours: QuietHours;
  texts: NativeReminderTexts;
}): NativeReminderSyncPayload {
  return {
    reminders: input.reminders.map((reminder) => ({ ...reminder })),
    checkInEnabled: input.checkInEnabled,
    checkInTime: input.checkInTime,
    checkInPausedThrough: input.checkInPausedThrough,
    latestEntryEpochDay: input.latestEntryEpochDay,
    hideNotificationTitles: input.hideNotificationTitles,
    quietHours: { ...input.quietHours },
    texts: { ...input.texts }
  };
}
