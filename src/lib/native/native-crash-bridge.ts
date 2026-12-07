/* Capacitor bridge for NativeCrash (android/.../crash/NativeCrash.java): the record the
   Android app leaves when its own process dies. the start's session in
   support/crashRecord.ts loads this on Android only. */
import { nativePluginOwners, registerNativePlugin } from "./plugin-registry";
import type { NativeCrashStore } from "../support/crashRecord";

export const nativeCrash = registerNativePlugin<NativeCrashStore>(
  nativePluginOwners.nativeCrash,
);
