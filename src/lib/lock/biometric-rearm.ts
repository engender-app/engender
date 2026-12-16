/* After a fingerprint was enrolled the gate takes the screen lock only. Once that unlock
   succeeded, this offers the sensor back: turning it on counts the fingers enrolled now as the
   person's own, so it waits for them to press it instead of doing it on its own. */

import { m } from '#lib/paraglide/messages.js';
import { toast } from '../stores/toasts.svelte';
import { motionDuration } from '../motion/tokens';
import { nativeKeystore } from './keystore-bridge';
import { ui } from '../stores/ui.svelte';
import { afterQuickFrames } from '../motion/quickFrames';
import { stillArriving } from '../splash';

/** The offer stays up long enough to read and decide; a lock clears it, and the next
    unlock through the screen lock raises it again. */
const OFFER_MS = 15_000;
/** Raised anyway after this long, if the screen never settles. */
const SETTLE_CAP_MS = 3_000;

/** Raised once the journal is on screen and has stopped arriving: the unlock asks for it as
    the key is taken, while the gate is still on screen, and the offer rose over the gate. */
export function offerBiometricRearm(view: Window | undefined = globalThis.window): void {
  const offer = () =>
    toast(m.ak_biometrics_off(), {
      actionLabel: m.ak_biometrics_turn_on(),
      duration: OFFER_MS,
      kind: 'biometrics-rearm',
      onAction: () => void turnBiometricsOn()
    });
  if (!view) return void offer();
  afterQuickFrames(view, offer, {
    count: 3,
    capMs: SETTLE_CAP_MS,
    busy: () => ui.appOpening || stillArriving(view.document)
  });
}

async function turnBiometricsOn(): Promise<void> {
  const answer = await nativeKeystore.rearmBiometrics().catch(() => null);
  /* After the offer has finished leaving: with both up, the one leaving is pushed up a toast's
     height in a single frame by the one arriving. */
  await new Promise((resolve) => setTimeout(resolve, motionDuration('--dur-med') + 50));
  toast(answer?.outcome === 'armed' ? m.ak_biometrics_on() : answer?.outcome === 'unenrolled' ? m.ak_unenrolled() : m.ak_failed());
}
