import { describe, expect, it } from 'vitest';

import {
  assertRequiredNativePluginsRegistered,
  requiredNativePluginNames,
} from './plugin-registry';

describe('android plugin registry', () => {
  it('accepts a complete plugin map', () => {
    const plugins = Object.fromEntries(requiredNativePluginNames.map((name) => [name, {}]));
    expect(() => assertRequiredNativePluginsRegistered(plugins)).not.toThrow();
  });

  it('throws a clear error when a required plugin is missing', () => {
    const plugins = Object.fromEntries(requiredNativePluginNames.map((name) => [name, {}]));
    delete plugins.Photos;

    expect(() => assertRequiredNativePluginsRegistered(plugins)).toThrow(
      'Missing required Capacitor plugins at startup: Photos.'
    );
  });
});