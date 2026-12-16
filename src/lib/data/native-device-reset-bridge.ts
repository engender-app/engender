/* The Android end of the reset's third call.

   The other two - deleting the database and erasing the Keystore entry - are the journal
   itself, and they belong to the plugins that made those things. This one is everything
   else the app left on the device: the reminder, auto-export and lock-timing preference
   files, the alarms scheduled off the first of them, and the Keystore alias the backup
   password is wrapped under. */

import { nativePluginOwners, registerNativePlugin } from '#lib/native/plugin-registry.ts';

interface NativeDeviceResetBridge {
  wipe(): Promise<void>;
  /** The WebView's own storage, which holds no journal but keeps what the page cached. */
  clearWebStorage(): Promise<void>;
}

export const nativeDeviceReset = registerNativePlugin<NativeDeviceResetBridge>(
  nativePluginOwners.deviceReset
);
