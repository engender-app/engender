import { nativePluginOwners, registerNativePlugin } from '#lib/native/plugin-registry.ts';

/** Native mirror of the three preferences that decide what the launcher
    shows: flips which launcher activity-alias is
    enabled, so the icon and label the launcher and recents show follow the
    same preferences the tab title, the tab icon and the web manifest do.
The disguised alias outranks every flag, and only the
    disguise half restarts the app. */
interface NativeDisguiseBridge {
  setLauncherIdentity(options: { disguised: boolean; palette: string; shape: 'current' | 'round' }): Promise<void>;
}

export const nativeDisguiseBridge = registerNativePlugin<NativeDisguiseBridge>(nativePluginOwners.disguise);
