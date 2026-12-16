import { nativePluginOwners, registerNativePlugin } from '#lib/native/plugin-registry.ts';

interface NativePrintJob {
  /** What the print dialog and the resulting file are named. */
  jobName: string;
}

interface NativePrintBridge {
  print(job: NativePrintJob): Promise<void>;
}

export const nativePrint = registerNativePlugin<NativePrintBridge>(nativePluginOwners.print);
