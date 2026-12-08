package dev.engender.app.keystore;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.UserNotAuthenticatedException;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import androidx.lifecycle.Lifecycle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;

import java.security.UnrecoverableKeyException;
import java.util.Arrays;

import javax.crypto.Cipher;

/**
 * The bridge to Android Keystore and the biometric prompt, as five calls
 * that {@code src/lib/lock/native-key.ts} reads.
 *
 * <p>Every answer is an outcome string from {@link BiometricOutcomes}, and a
 * data key rides along only with {@code authenticated}. Nothing here decides
 * whether the Journal opens - the Keystore decided that by unwrapping or by
 * refusing to - so a bug in this file cannot produce a key it was not given.
 * What it can do is describe a refusal wrongly, which is why the states are
 * kept apart rather than collapsed into "it didn't work".
 *
 * <p>The prompt does not quietly fall through to the device credential when
 * there is no usable biometric. The ticket is explicit that unavailable and
 * unenrolled must not result in an unlocked Journal, so those come back as
 * themselves and the screen offers the credential as something the person
 * chooses - {@code deviceCredential} on the next call - rather than as a
 * slide the app made on their behalf.
 */
@CapacitorPlugin(name = "Keystore")
public class KeystorePlugin extends Plugin {

    private static final String TAG = "Keystore";

    private JournalKeystore keystore;
    private CredentialWrapStore credentialWraps;

    @Override
    public void load() {
        keystore = new JournalKeystore(getContext());
        credentialWraps = new CredentialWrapStore(getContext());
    }

    @PluginMethod
    public void readCredential(PluginCall call) {
        try { call.resolve(credentialRecord()); }
        catch (Exception e) { call.reject(message(e), e); }
    }

    @PluginMethod
    public void writeCredential(PluginCall call) {
        try {
            credentialWraps.write(call.getString("serialized"));
            call.resolve();
        } catch (Exception e) { call.reject(message(e), e); }
    }

    @PluginMethod
    public void adoptCredential(PluginCall call) {
        try {
            credentialWraps.adopt(call.getString("serialized"));
            call.resolve(credentialRecord());
        } catch (Exception e) { call.reject(message(e), e); }
    }

    @PluginMethod
    public void removeCredential(PluginCall call) {
        try { credentialWraps.remove(); call.resolve(); }
        catch (Exception e) { call.reject(message(e), e); }
    }

    private JSObject credentialRecord() throws Exception {
        JSObject result = new JSObject();
        String stored = credentialWraps.read();
        result.put("initialized", stored != null);
        if (stored != null && !"null".equals(stored)) result.put("serialized", stored);
        return result;
    }

    /** A first run against every later one. */
    @PluginMethod
    public void status(PluginCall call) {
        try {
            JSObject result = new JSObject();
            JournalKeystore.Variant active = keystore.activeVariant();
            result.put("hasKey", active != null);
            if (active != null) {
                result.put("authRequired", active.authRequired);
            }
            call.resolve(result);
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /**
     * Mints and wraps the Journal's data key. Silent: the public half of the
     * Keystore pair needs no authentication (JournalKeystore's header says
     * why), so a first run does not open with a prompt about a Journal that
     * does not exist yet.
     */
    @PluginMethod
    public void create(PluginCall call) {
        boolean authRequired = Boolean.TRUE.equals(call.getBoolean("authRequired", true));
        if (!checkDeviceSecure(call, authRequired)) return;
        try {
            JournalKeystore.Variant variant =
                authRequired ? JournalKeystore.Variant.GATED : JournalKeystore.Variant.UNLOCKED;
            call.resolve(outcome("created", keystore.create(variant)));
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /**
     * Wraps an existing data key under the chosen Keystore variant without
     * re-encrypting the database. Erases the opposite variant once the new
     * wrap succeeds.
     */
    @PluginMethod
    public void wrap(PluginCall call) {
        String hexKey = call.getString("hexKey");
        if (hexKey == null || hexKey.length() != 64) {
            call.reject("hexKey must be a 64-character hex string");
            return;
        }
        boolean authRequired = Boolean.TRUE.equals(call.getBoolean("authRequired", true));
        if (!checkDeviceSecure(call, authRequired)) return;
        try {
            byte[] dataKey = fromHex(hexKey);
            JournalKeystore.Variant variant =
                authRequired ? JournalKeystore.Variant.GATED : JournalKeystore.Variant.UNLOCKED;
            try {
                keystore.wrap(variant, dataKey);
                JournalKeystore.Variant opposite =
                    authRequired ? JournalKeystore.Variant.UNLOCKED : JournalKeystore.Variant.GATED;
                keystore.erase(opposite);
                call.resolve(outcome("wrapped", null));
            } finally {
                Arrays.fill(dataKey, (byte) 0);
            }
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /**
     * Prompts, then unwraps behind it (for gated keys), or unwraps directly
     * with no prompt (for unlocked keys).
     *
     * <p>{@code deviceCredential} is the way forward the screen offers after
     * an unavailable or unenrolled sensor: the same unwrap, authorized by the
     * device's own PIN, pattern or password instead of by a finger.
     */
    @PluginMethod
    public void unlock(PluginCall call) {
        try {
            JournalKeystore.Variant active = keystore.activeVariant();
            if (active == JournalKeystore.Variant.UNLOCKED) {
                try {
                    byte[] dataKey = keystore.unwrapUnlocked();
                    call.resolve(outcome(BiometricOutcomes.AUTHENTICATED, dataKey));
                } catch (Exception e) {
                    Log.e(TAG, "unlocked unwrap failed", e);
                    call.resolve(outcome(BiometricOutcomes.FAILED, null));
                }
                return;
            }
        } catch (Exception e) {
            call.reject(message(e), e);
            return;
        }

        FragmentActivity activity = activityOrReject(call);
        if (activity == null) return;

        boolean deviceCredential = Boolean.TRUE.equals(call.getBoolean("deviceCredential", false));
        boolean changed = biometricsChanged();
        if (changed && !deviceCredential) {
            call.resolve(outcome(BiometricOutcomes.BIOMETRICS_CHANGED, null));
            return;
        }
        pendingBiometricChange = changed;
        int authenticators = authenticatorsFor(deviceCredential, changed);

        if (reportedUnavailable(call, authenticators)) return;

        /* Built before the prompt, so that a key the platform has thrown away
           is reported as that rather than after somebody authenticates for
           nothing. Below API 30 the key is time-bound, so building the cipher
           is itself an operation that needs authorizing and has to wait -
           null here means "prompt first, build after". */
        Cipher cipher;
        try {
            cipher = keystore.unwrapCipher();
        } catch (UserNotAuthenticatedException notYet) {
            cipher = null;
        } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException gone) {
            call.resolve(outcome(BiometricOutcomes.KEY_INVALIDATED, null));
            return;
        } catch (Exception e) {
            call.reject(message(e), e);
            return;
        }

        prompt(activity, call, cipher, authenticators, deviceCredential, this::unwrapInto);
    }

    /**
     * The same prompt with no key behind it, for the app-lock screen reached
     * mid-session.
     *
     * <p>Nothing cryptographic happens here, and nothing should: by then the
     * data key is already unwrapped and in memory, and app lock is a
     * casual-access gate rather than an encryption credential.
     * What this answers is whether the platform recognises the person holding
     * the phone, which is the question the PIN pad beside it asks too.
     */
    @PluginMethod
    public void confirm(PluginCall call) {
        FragmentActivity activity = activityOrReject(call);
        if (activity == null) return;

        boolean deviceCredential = Boolean.TRUE.equals(call.getBoolean("deviceCredential", false));
        boolean changed = biometricsChanged();
        if (changed && !deviceCredential) {
            call.resolve(outcome(BiometricOutcomes.BIOMETRICS_CHANGED, null));
            return;
        }
        int authenticators = authenticatorsFor(deviceCredential, changed);
        if (reportedUnavailable(call, authenticators)) return;

        prompt(
            activity,
            call,
            null,
            authenticators,
            deviceCredential,
            (answered, result) -> answered.resolve(outcome(BiometricOutcomes.AUTHENTICATED, null)));
    }

    /**
     * Counts the fingers enrolled now as the person's own again. Refused unless the screen lock
     * has just opened the journal after a change; the offer that asks for it is the person's call.
     */
    @PluginMethod
    public void rearmBiometrics(PluginCall call) {
        if (!rearmAllowed) {
            call.resolve(outcome(BiometricOutcomes.FAILED, null));
            return;
        }
        try {
            boolean armed = keystore.armBiometricCanary();
            rearmAllowed = false;
            call.resolve(outcome(armed ? "armed" : BiometricOutcomes.UNENROLLED, null));
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /** The reset path, and the half of it that is not in OPFS. */
    @PluginMethod
    public void erase(PluginCall call) {
        try {
            keystore.erase();
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /* --- the prompt -------------------------------------------------------- */

    private boolean credentialPending;

    /** The unwrap now in flight is one only the screen lock may authorize, because the canary
        says fingers may have changed. */
    private boolean pendingBiometricChange;

    /** The screen lock has opened the journal after such a change: the one moment the canary
        may be armed again, and only once. */
    private boolean rearmAllowed;

    /** After a fingerprint was enrolled the sensor does not count, so the prompt is the
        screen lock alone: a new finger must not pass the prompt the unlock uses. */
    private static int authenticatorsFor(boolean deviceCredential, boolean biometricsChanged) {
        if (biometricsChanged) return BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        return deviceCredential
            ? BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL
            : BiometricManager.Authenticators.BIOMETRIC_STRONG;
    }

    /** Fails closed: with a strong biometric enrolled, anything but a readable canary is a change. */
    private boolean biometricsChanged() {
        boolean enrolled =
            BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                == BiometricManager.BIOMETRIC_SUCCESS;
        try {
            return keystore.canaryVerdict(enrolled) == BiometricOutcomes.Canary.CHANGED;
        } catch (Exception e) {
            Log.e(TAG, "could not read the biometric canary", e);
            return enrolled;
        }
    }

    /** What a successful prompt does next. The two callers differ only here. */
    private interface OnAuthenticated {
        void run(PluginCall call, BiometricPrompt.AuthenticationResult result);
    }

    private void unwrapInto(PluginCall call, BiometricPrompt.AuthenticationResult result) {
        try {
            /* The cipher the prompt authorized, where the platform can carry
               one; otherwise one built now, inside the window the prompt has
               just opened. */
            Cipher authorized =
                result != null && result.getCryptoObject() != null
                    ? result.getCryptoObject().getCipher()
                    : keystore.unwrapCipher();
            JSObject answer = outcome(BiometricOutcomes.AUTHENTICATED, keystore.unwrap(authorized));
            if (pendingBiometricChange) {
                answer.put("biometricsChanged", true);
                rearmAllowed = true;
            }
            call.resolve(answer);
        } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException gone) {
            call.resolve(outcome(BiometricOutcomes.KEY_INVALIDATED, null));
        } catch (Exception e) {
            /* Authenticated, and the unwrap failed anyway. Not a key, and not
               a lie about why: a plain failure leaves the retry on offer, and
               the exception goes where an exception belongs. */
            Log.e(TAG, "the unwrap failed after a successful prompt", e);
            call.resolve(outcome(BiometricOutcomes.FAILED, null));
        }
    }

    private void prompt(
        FragmentActivity activity,
        PluginCall call,
        Cipher cipher,
        int authenticators,
        boolean deviceCredential,
        OnAuthenticated onAuthenticated) {

        /* API 28/29 reject strong-plus-credential prompts. Credential crypto
           prompts require API 30. */
        if (deviceCredential && Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            activity.runOnUiThread(() -> {
                if (cancelInactivePrompt(activity, call)) return;
                if (credentialPending) {
                    call.resolve(outcome(BiometricOutcomes.FAILED, null));
                    return;
                }
                KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
                Intent intent = keyguard.createConfirmDeviceCredentialIntent(text(call, "title"), text(call, "subtitle"));
                if (intent == null) {
                    call.resolve(outcome(BiometricOutcomes.NO_DEVICE_CREDENTIAL, null));
                    return;
                }
                credentialPending = true;
                try {
                    startActivityForResult(call, intent, "deviceCredentialResult");
                } catch (Exception error) {
                    credentialPending = false;
                    call.reject(message(error), error);
                }
            });
            return;
        }

        BiometricPrompt.PromptInfo.Builder info =
            new BiometricPrompt.PromptInfo.Builder()
                .setTitle(text(call, "title"))
                .setSubtitle(text(call, "subtitle"))
                .setAllowedAuthenticators(authenticators);
        /* The platform requires a negative button unless the device
           credential is allowed, and forbids one when it is. */
        if (!deviceCredential) info.setNegativeButtonText(text(call, "cancel"));

        BiometricPrompt.AuthenticationCallback callback =
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    onAuthenticated.run(call, result);
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    call.resolve(outcome(BiometricOutcomes.forPromptError(errorCode), null));
                }

                /* onAuthenticationFailed is deliberately not overridden. It
                   fires per unrecognised finger while the prompt stays up and
                   the platform keeps asking; resolving there would answer the
                   call while Android's own dialog was still on screen. An
                   admitted prompt ends in one of the two above. */
            };

        activity.runOnUiThread(
            () -> {
                if (cancelInactivePrompt(activity, call)) return;
                try {
                    BiometricPrompt biometricPrompt =
                        new BiometricPrompt(activity, ContextCompat.getMainExecutor(getContext()), callback);
                    if (cipher != null) {
                        biometricPrompt.authenticate(info.build(), new BiometricPrompt.CryptoObject(cipher));
                    } else {
                        biometricPrompt.authenticate(info.build());
                    }
                } catch (Exception error) {
                    call.reject(message(error), error);
                }
            });
    }

    /** Checked on the UI thread beside the launch: androidx 1.1 silently
     * returns after fragment state is saved, without invoking its callback.
     * A cancelled answer lets the gate release busy and offer its retry. */
    private boolean cancelInactivePrompt(FragmentActivity activity, PluginCall call) {
        if (activity.isFinishing() || activity.isDestroyed()
            || activity.getSupportFragmentManager().isStateSaved()
            || !activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
            call.resolve(outcome(BiometricOutcomes.CANCELLED, null));
            return true;
        }
        return false;
    }

    @ActivityCallback
    private void deviceCredentialResult(PluginCall call, ActivityResult result) {
        credentialPending = false;
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(outcome(BiometricOutcomes.CANCELLED, null));
        } else if ("confirm".equals(call.getMethodName())) {
            call.resolve(outcome(BiometricOutcomes.AUTHENTICATED, null));
        } else {
            unwrapInto(call, null);
        }
    }

    /**
     * Answers the call and returns true when there is no point showing a
     * prompt - no sensor, or nothing enrolled on it. Asked before a dialog is
     * built, so those two states are reported without one appearing.
     */
    private boolean reportedUnavailable(PluginCall call, int authenticators) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R
            && (authenticators & BiometricManager.Authenticators.DEVICE_CREDENTIAL) != 0) {
            KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
            if (keyguard.isDeviceSecure()) return false;
            call.resolve(outcome(BiometricOutcomes.NO_DEVICE_CREDENTIAL, null));
            return true;
        }
        int availability = BiometricManager.from(getContext()).canAuthenticate(authenticators);
        if (availability == BiometricManager.BIOMETRIC_SUCCESS) return false;
        call.resolve(outcome(BiometricOutcomes.forAvailability(availability), null));
        return true;
    }

    private FragmentActivity activityOrReject(PluginCall call) {
        FragmentActivity activity = (FragmentActivity) getActivity();
        if (activity == null) call.reject("there is no activity to show the prompt on");
        return activity;
    }

    private boolean checkDeviceSecure(PluginCall call, boolean authRequired) {
        if (authRequired && !keystore.deviceIsSecure()) {
            /* Asked rather than caught: the platform's own refusal to bind a
               key to a lock screen that is not there arrives as an
               IllegalStateException, which says nothing a person can act on. */
            call.resolve(outcome(BiometricOutcomes.NO_DEVICE_CREDENTIAL, null));
            return false;
        }
        return true;
    }

    /* --- answers ----------------------------------------------------------- */

    /** One answer shape for every path: an outcome, and a key only with a
        success. The key leaves as hex, which is what SQLCipher's raw-key open
        takes and what native-driver.ts hands back to it unchanged. */
    private static JSObject outcome(String outcome, byte[] dataKey) {
        JSObject result = new JSObject();
        result.put("outcome", outcome);
        if (dataKey != null) {
            try { result.put("hexKey", hex(dataKey)); }
            finally { Arrays.fill(dataKey, (byte) 0); }
        }
        return result;
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }

    private static byte[] fromHex(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }

    /** Prompt copy comes from the catalogue through the bridge, so the dialog
        Android draws is in the language the app is in. */
    private static String text(PluginCall call, String key) {
        String value = call.getString(key);
        return value == null ? "" : value;
    }

    private static String message(Exception e) {
        String detail = e.getMessage();
        return detail == null || detail.isEmpty() ? e.getClass().getName() : detail;
    }
}
