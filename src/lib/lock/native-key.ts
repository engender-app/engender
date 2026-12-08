/* Use Android Keystore authentication to unwrap the data key
   (ADR-0018). Return it only when the platform reports
   authenticated and provides 64 hex characters. Every refusal
   gets a way forward from biometric-outcome.ts.

   Removing the bound screen lock destroys its Keystore key.
   Report invalidated so the gate offers reset instead of retry. */

import { interpretAuthentication, type AuthenticationResult } from './biometric-outcome.ts';

/** What Android's own prompt says and asks for. The words come from the
    catalogue through here rather than being written in Java, so the dialog
    Android draws is in the language the app is in. */
export interface UnlockRequest {
  title: string;
  /** A second line under the title. The unlock prompt has none. */
  subtitle?: string;
  /** The prompt's negative button, which Android requires unless the device
      credential is allowed - and forbids when it is. */
  cancel: string;
  /** The `deviceCredential` way forward, taken: authorize the unwrap with
      the device's PIN, pattern or password rather than with a finger. False
      on the first attempt, so an unavailable or unenrolled sensor is
      reported as itself instead of sliding past into a different check. */
  deviceCredential: boolean;
}

export interface KeystoreBridge {
  /** Whether this device already holds a wrapped data key - a first run
      against every later one. `authRequired` is whether the active key
      demands user authentication (true for screen lock gated, false for unlocked). */
  status(): Promise<{ hasKey: boolean; authRequired?: boolean }>;
  /** First run. Mints a random data key, wraps it under the chosen variant,
      and hands the key over without a prompt: the person is already here.
      `noDeviceCredential` when the gated variant is asked for on a device
      without a lock screen. */
  create(options?: { authRequired?: boolean }): Promise<{ outcome: 'created' | 'noDeviceCredential'; hexKey?: string }>;
  /** Wraps an existing 32-byte data key (as 64-char hex) under the chosen
      variant without re-encrypting the journal. */
  wrap(options: { hexKey: string; authRequired?: boolean }): Promise<{ outcome: 'wrapped' | 'noDeviceCredential' }>;
  /** Every later run: the prompt (or direct unwrap if unlocked), then the unwrap behind it. */
  unlock(request: UnlockRequest): Promise<{ outcome: string; hexKey?: string; biometricsChanged?: boolean }>;
  /** The same prompt with no key behind it, for the app-lock screen reached mid-session,
      where the key is already in memory. */
  confirm(request: UnlockRequest): Promise<{ outcome: string }>;
  /** The reset path: both wrapped keys go with the Journal. */
  erase(): Promise<void>;
  /** Counts the fingers enrolled now as the person's own again, after an unlock that went
      through the screen lock because a fingerprint had been enrolled. `unenrolled` when the
      platform has no finger to count. */
  rearmBiometrics(): Promise<{ outcome: 'armed' | 'unenrolled' }>;
}

export type NativeKeyResult =
  /** The Journal can be opened with this. `biometricsChanged`: it took the screen lock because
      a fingerprint was enrolled since binding, and the sensor is still off. */
  | { kind: 'key'; dataKey: Uint8Array<ArrayBuffer>; biometricsChanged?: true }
  | NativeKeyRefusal;

/** Everything that is not a key. This is the half the gate renders, and the
    half that is safe to keep in reactive state - the key itself stays in
    boot's own scope and never lands anywhere a screen can read it. */
export type NativeKeyRefusal =
  /** Not this time. `authentication.wayForward` is what the gate offers. */
  | { kind: 'refused'; authentication: AuthenticationResult }
  /** The wrapped key is unusable for good; only a reset moves on. */
  | { kind: 'invalidated' };

/** 32 bytes as hex, and nothing else - the size ADR-0018's data key is and
    the only thing SQLCipher's raw-key open accepts. */
const KEY_HEX = /^[0-9a-f]{64}$/i;

/** `hasKey`, when the caller already asked the bridge (boot's survey does, moments before
    auto-unlock), saves asking again: a cold launch's bridge results reach JS through the
    Android UI thread, and each extra round trip there can land behind the WebView's first
    frame. The answer means the same either way. */
export async function openNativeDataKey(
  bridge: KeystoreBridge,
  request: UnlockRequest,
  options?: { authRequired?: boolean; hasKey?: boolean; create?: boolean }
): Promise<NativeKeyResult> {
  const hasKey = options?.hasKey ?? (await bridge.status()).hasKey;

  if (!hasKey) {
    // Only explicit setup owns credential creation. A stale unlock must
    // not mint a different data key during a mode change or reset.
    if (!options?.create) return { kind: 'invalidated' };
    const created = await bridge.create({ authRequired: options.authRequired });
    return created.outcome === 'created'
      ? keyOrRefusal(created.hexKey)
      : { kind: 'refused', authentication: interpretAuthentication('noDeviceCredential') };
  }

  const { outcome, hexKey, biometricsChanged } = await bridge.unlock(request);
  if (outcome === 'keyInvalidated') return { kind: 'invalidated' };
  if (outcome !== 'authenticated') return { kind: 'refused', authentication: interpretAuthentication(outcome) };
  const opened = keyOrRefusal(hexKey);
  return opened.kind === 'key' && biometricsChanged ? { ...opened, biometricsChanged: true } : opened;
}

/** The app-lock screen's biometric key. No data key is involved and none should be: by then
    the Journal is open and its key is in memory, and app lock is a casual-access layer
    rather than an encryption credential. Only `authenticated` unlocks; everything else is a
    state the screen can name, with the PIN pad still there behind it either way. */
export async function confirmWithBiometrics(
  bridge: KeystoreBridge,
  request: UnlockRequest
): Promise<AuthenticationResult> {
  const { outcome } = await bridge.confirm(request);
  return interpretAuthentication(outcome);
}

/** The last gate before the key reaches SQLCipher. A missing or malformed
    key is reported as a plain failure - which is true, and leaves a retry
    on offer - rather than passed down to fail as a corrupt database. */
function keyOrRefusal(hexKey: string | undefined): NativeKeyResult {
  if (!hexKey || !KEY_HEX.test(hexKey)) {
    return { kind: 'refused', authentication: interpretAuthentication('failed') };
  }
  return { kind: 'key', dataKey: fromHex(hexKey) };
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
