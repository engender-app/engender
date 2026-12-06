import { registerPlugin } from '@capacitor/core';

export const androidPluginOwners = {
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
  statusBar: 'android/status-bar-bridge',
  stepBack: 'android/step-back-bridge',
  nativeCrash: 'android/native-crash-bridge',
  widgetLook: 'android/widget-look',
  // Official @capacitor/app plugin, not one of ours - imported directly
  // from that package rather than through registerAndroidPlugin() below,
  // but still asserted at startup like every other required plugin
  // (NAV-002).
  backNavigation: 'android/back-navigation',
} as const;

type AndroidPluginOwner = (typeof androidPluginOwners)[keyof typeof androidPluginOwners];

interface AndroidPluginRegistryEntry {
  name: string;
  owner: AndroidPluginOwner;
}

const androidPluginRegistry = [
  { name: 'Sqlite', owner: androidPluginOwners.sqlite },
  { name: 'Keystore', owner: androidPluginOwners.keystore },
  { name: 'PinBinding', owner: androidPluginOwners.pinBinding },
  { name: 'Photos', owner: androidPluginOwners.photos },
  { name: 'Reminders', owner: androidPluginOwners.reminders },
  { name: 'AutoExport', owner: androidPluginOwners.autoExport },
  { name: 'FileDelivery', owner: androidPluginOwners.fileDelivery },
  { name: 'Disguise', owner: androidPluginOwners.disguise },
  { name: 'LockTiming', owner: androidPluginOwners.lockTiming },
  { name: 'ScreenCapture', owner: androidPluginOwners.screenCapture },
  { name: 'DeviceReset', owner: androidPluginOwners.deviceReset },
  { name: 'Print', owner: androidPluginOwners.print },
  { name: 'SensitiveClipboard', owner: androidPluginOwners.sensitiveClipboard },
  { name: 'Permissions', owner: androidPluginOwners.permissions },
  { name: 'StatusBarAppearance', owner: androidPluginOwners.statusBar },
  { name: 'StepBack', owner: androidPluginOwners.stepBack },
  { name: 'NativeCrash', owner: androidPluginOwners.nativeCrash },
  { name: 'WidgetLook', owner: androidPluginOwners.widgetLook },
  { name: 'App', owner: androidPluginOwners.backNavigation },
] as const satisfies readonly AndroidPluginRegistryEntry[];

/* requiredAndroidPluginNames stays exported for its own test, and cross-checked in
   android-back-navigation-wiring.test.ts. */
export const requiredAndroidPluginNames = androidPluginRegistry.map((entry) => entry.name);

const pluginNameByOwner = new Map<AndroidPluginOwner, string>(
  androidPluginRegistry.map((entry) => [entry.owner, entry.name])
);

export function registerAndroidPlugin<Bridge>(owner: AndroidPluginOwner): Bridge {
  const pluginName = pluginNameByOwner.get(owner);
  if (!pluginName) {
    throw new Error(`[android-plugins] Unknown plugin owner: ${owner}`);
  }
  return registerPlugin<Bridge>(pluginName);
}

/* assertRequiredAndroidPluginsRegistered stays exported only for its own test. */
export function assertRequiredAndroidPluginsRegistered(
  plugins: Record<string, unknown> | null | undefined
): void {
  const pluginMap = plugins ?? {};
  const missing = requiredAndroidPluginNames.filter((pluginName) => !pluginMap[pluginName]);
  if (!missing.length) return;
  throw new Error(
    `[android-plugins] Missing required Capacitor plugins at startup: ${missing.join(', ')}.`
  );
}

export function assertAndroidRuntimePluginRegistry(): void {
  if (typeof window === 'undefined') return;
  const capacitor = (window as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  assertRequiredAndroidPluginsRegistered(capacitor?.Plugins);
}