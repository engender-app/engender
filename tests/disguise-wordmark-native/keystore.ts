// Only the authentication result is injected; SessionUnlock renders it itself.
export const nativeKeystore = { confirm: async () => ({ outcome: 'unavailable' }) };
