/* Which scheduled backups this platform has: Android's, or the web build's in a browser with
   the folder picker. One lazy module for the layout's start and the reset's stop, so the
   choice adds nothing to the first load. */

import { isAndroid } from '../../platform';
import { startAutoExportScheduler, stopAutoExportScheduler } from './auto-export-scheduler';
import { startWebBackupScheduler, stopWebBackupScheduler } from './web-backup-scheduler';

export function startScheduledBackups() {
  if (isAndroid()) startAutoExportScheduler();
  else startWebBackupScheduler();
}

export function stopScheduledBackups(): Promise<void> {
  return isAndroid() ? stopAutoExportScheduler() : stopWebBackupScheduler();
}
