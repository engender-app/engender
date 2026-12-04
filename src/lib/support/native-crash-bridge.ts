/* Capacitor bridge for NativeCrash (android/.../crash/NativeCrash.java): the record the
   Android app leaves when its own process dies. lastCrash.svelte.ts loads this on Android
   only. */
import { androidPluginOwners, registerAndroidPlugin } from '$lib/android/plugin-registry';

export interface NativeCrashBridge {
  read(): Promise<{ record: unknown }>;
  forget(): Promise<void>;
}

export const nativeCrash = registerAndroidPlugin<NativeCrashBridge>(androidPluginOwners.nativeCrash);
