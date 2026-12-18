import { nativePluginOwners, registerNativePlugin } from '#lib/native/plugin-registry.ts';

/** What checkSelfPermission says about the two permissions no other plugin
    reads. "not-required" is deliberately not one of them: both are runtime
    permissions on every SDK level this app supports. */
interface NativePermissionStatus {
  microphone: 'granted' | 'denied';
  camera: 'granted' | 'denied';
}

interface NativePermissionsBridge {
  getStatus(): Promise<NativePermissionStatus>;
  /** The app's own details page in system settings - all Android offers for
      a single refused runtime permission, and the only way back from a
      refused microphone or camera (PermissionsPlugin.java). */
  openAppInfo(): Promise<void>;
}

export const nativePermissions = registerNativePlugin<NativePermissionsBridge>(
  nativePluginOwners.permissions
);
