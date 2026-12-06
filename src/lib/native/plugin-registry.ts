import { registerPlugin } from '@capacitor/core';

export const nativePluginOwners = {
  sqlite: 'data/sqlite/android-driver',
  keystore: 'lock/keystore-bridge',
  pinBinding: 'data/pin-binding-bridge',
  photos: 'data/photos/android-bridge',
  reminders: 'reminders/android-bridge',
  autoExport: 'data/archive/android-auto-export-bridge',
  fileDelivery: 'data/archive/android-file-delivery-bridge',
  disguise: 'disguise/android-bridge',
  lockTiming: 'lock/lock-timing-bridge',
  screenCapture: 'lock/screen-capture-bridge',
  deviceReset: 'data/android-device-reset-bridge',
  print: 'print/android-bridge',
  sensitiveClipboard: 'data/recovery-key-clipboard-bridge',
  permissions: 'permissions/android-bridge',
  statusBar: 'native/status-bar-bridge',
  stepBack: 'native/step-back-bridge',
  nativeCrash: 'native/native-crash-bridge',
  widgetLook: 'native/widget-look',
  // Official @capacitor/app plugin, not one of ours - imported directly
  // from that package rather than through registerNativePlugin() below,
  // but still asserted at startup like every other required plugin
  // (NAV-002).
  backNavigation: 'native/back-navigation',
} as const;

type NativePluginOwner = (typeof nativePluginOwners)[keyof typeof nativePluginOwners];

interface NativePluginRegistryEntry {
  name: string;
  owner: NativePluginOwner;
}


const nativePluginRegistry = [
  { name: 'Sqlite', owner: nativePluginOwners.sqlite },
  { name: 'Keystore', owner: nativePluginOwners.keystore },
  { name: 'PinBinding', owner: nativePluginOwners.pinBinding },
  { name: 'Photos', owner: nativePluginOwners.photos },
  { name: 'Reminders', owner: nativePluginOwners.reminders },
  { name: 'AutoExport', owner: nativePluginOwners.autoExport },
  { name: 'FileDelivery', owner: nativePluginOwners.fileDelivery },
  { name: 'Disguise', owner: nativePluginOwners.disguise },
  { name: 'LockTiming', owner: nativePluginOwners.lockTiming },
  { name: 'ScreenCapture', owner: nativePluginOwners.screenCapture },
  { name: 'DeviceReset', owner: nativePluginOwners.deviceReset },
  { name: 'Print', owner: nativePluginOwners.print },
  { name: 'SensitiveClipboard', owner: nativePluginOwners.sensitiveClipboard },
  { name: 'Permissions', owner: nativePluginOwners.permissions },
  { name: 'StatusBarAppearance', owner: nativePluginOwners.statusBar },
  { name: 'StepBack', owner: nativePluginOwners.stepBack },
  { name: 'NativeCrash', owner: nativePluginOwners.nativeCrash },
  { name: 'WidgetLook', owner: nativePluginOwners.widgetLook },
  { name: 'App', owner: nativePluginOwners.backNavigation },
] as const satisfies readonly NativePluginRegistryEntry[];

/* requiredNativePluginNames stays exported for its own test, and cross-checked in
   android-back-navigation-wiring.test.ts. */
export const requiredNativePluginNames = nativePluginRegistry.map((entry) => entry.name);

const pluginNameByOwner = new Map<NativePluginOwner, string>(
  nativePluginRegistry.map((entry) => [entry.owner, entry.name])
);

export function registerNativePlugin<Bridge>(owner: NativePluginOwner): Bridge {
  const pluginName = pluginNameByOwner.get(owner);
  if (!pluginName) {
    throw new Error(`[native-plugins] Unknown plugin owner: ${owner}`);
  }
  return registerPlugin<Bridge>(pluginName);
}

/* assertRequiredNativePluginsRegistered stays exported only for its own test. */
export function assertRequiredNativePluginsRegistered(
  plugins: Record<string, unknown> | null | undefined
): void {
  const pluginMap = plugins ?? {};
  const missing = requiredNativePluginNames.filter((pluginName) => !pluginMap[pluginName]);
  if (!missing.length) return;
  throw new Error(
    `[native-plugins] Missing required Capacitor plugins at startup: ${missing.join(', ')}.`
  );
}

export function assertAndroidRuntimePluginRegistry(): void {
  if (typeof window === 'undefined') return;
  const capacitor = (window as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  assertRequiredNativePluginsRegistered(capacitor?.Plugins);
}