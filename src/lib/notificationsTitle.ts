/* On the web the notices screen holds in-app switches only, because a phone
   notification needs the Android app, so it is named for what it does there.
   Android keeps "Notices and notifications". */
import { m } from '#lib/paraglide/messages.js';
import { isNative } from '#lib/platform.ts';

export function notificationsTitle(): string {
  return isNative() ? m.notif_title() : m.notif_title_web();
}

/** The toast that points back at that screen by name. */
export function noticeTurnedOffToast(): string {
  return isNative() ? m.notice_turned_off_toast() : m.notice_turned_off_toast_web();
}
