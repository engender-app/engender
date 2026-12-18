/* Capacitor bridge for StepBack. ./step-preview.ts owns the transition. */

import { nativePluginOwners, registerNativePlugin } from '#lib/native/plugin-registry.ts';
import type { StepBackBridge } from './step-preview';

export const androidStepBack = registerNativePlugin<StepBackBridge>(nativePluginOwners.stepBack);
