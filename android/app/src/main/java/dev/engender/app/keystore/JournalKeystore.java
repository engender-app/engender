package dev.engender.app.keystore;

import android.app.KeyguardManager;
import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.system.Os;
import android.system.OsConstants;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileDescriptor;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.spec.MGF1ParameterSpec;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;

/** Wraps the journal's 32-byte data key with an Android Keystore key pair.
 *
 * <p>The public key can create the wrap without a prompt on first run.
 * The private key stays in Keystore. For a wrap bound to the device lock,
 * API 30 and later authorize the specific {@link Cipher}. Earlier APIs
 * authorize a short window after a successful device credential prompt.
 * {@code AndroidEncryptionClaimTest} checks the at-rest protection.
 *
 * <p>Removing the device lock invalidates its key. The app reports
 * {@code BiometricOutcomes.KEY_INVALIDATED}. If the person saved a recovery
 * key, NativeKeyGate can open the separate recovery wrap. Keep a screen
 * lock and export Archives to preserve recovery options.
 */
public final class JournalKeystore {

    public enum Variant {
        GATED("engender-journal-key", "journal-key.wrapped", true),
        UNLOCKED("engender-unlocked-key", "journal-unlocked-key.wrapped", false);

        public final String alias;
        public final String filename;
        public final boolean authRequired;

        Variant(String alias, String filename, boolean authRequired) {
            this.alias = alias;
            this.filename = filename;
            this.authRequired = authRequired;
        }
    }

    /** The legacy / gated alias, preserved for existing installations and tests. */
    public static final String ALIAS = Variant.GATED.alias;
    public static final String UNLOCKED_ALIAS = Variant.UNLOCKED.alias;

    /** The wrapped data key, in app-private storage beside the database. */
    public static final String WRAPPED_KEY_FILE = Variant.GATED.filename;
    public static final String UNLOCKED_WRAPPED_KEY_FILE = Variant.UNLOCKED.filename;

    /** The data key: 32 bytes, handed to SQLCipher raw. */
    private static final int DATA_KEY_BYTES = 32;

    /** How long a successful prompt authorizes the key for, below API 30.
        Long enough for the unwrap that follows it immediately, short enough
        that a phone put down authorized is not a phone left open. */
    private static final int AUTH_VALIDITY_SECONDS = 10;

    /** See {@link #biometricsChanged()}. */
    static final String BIOMETRIC_CANARY_ALIAS = "engender-biometric-canary";
    private static final String CANARY_TRANSFORMATION = "AES/GCM/NoPadding";

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";

    interface DirectorySync { void sync(File directory) throws Exception; }

    private final Context context;
    private final DirectorySync directorySync;

    public JournalKeystore(Context context) {
        this(context, JournalKeystore::syncDirectory);
    }

    JournalKeystore(Context context, DirectorySync directorySync) {
        this.context = context.getApplicationContext();
        this.directorySync = directorySync;
    }

    /** Whether a lock screen exists at all. Without one the platform refuses
        to make a key bound to it, so this is asked before creating rather
        than caught after. */
    public boolean deviceIsSecure() {
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard != null && keyguard.isDeviceSecure();
    }

    /** True when this device holds a key for the given variant. */
    public boolean hasVariant(Variant variant) throws Exception {
        return wrappedKeyExists(variant) && keystoreEntryExists(variant);
    }

    /** True when this device already holds a Journal key in either variant. */
    public boolean hasKey() throws Exception {
        return activeVariant() != null;
    }

    /** Returns the active variant. Gated wins over unlocked if both exist
        (for instance, after an interrupted mode switch), maintaining the
        property that a crash never downgrades to a weaker mode. */
    public Variant activeVariant() throws Exception {
        if (hasVariant(Variant.GATED)) return Variant.GATED;
        if (hasVariant(Variant.UNLOCKED)) return Variant.UNLOCKED;
        return null;
    }

    /** First run: mints a data key and wraps it under the gated variant. */
    public byte[] create() throws Exception {
        return create(Variant.GATED);
    }

    /** First run with explicit variant choice. */
    public byte[] create(Variant variant) throws Exception {
        byte[] dataKey = new byte[DATA_KEY_BYTES];
        new SecureRandom().nextBytes(dataKey);
        try {
            wrap(variant, dataKey);
            return dataKey;
        } catch (Exception error) {
            Arrays.fill(dataKey, (byte) 0);
            throw error;
        }
    }

    /**
     * Wraps an existing data key under the chosen Keystore variant.
     * Rewraps without re-encrypting the database.
     */
    public void wrap(Variant variant, byte[] dataKey) throws Exception {
        String previousAlias = wrappedKeyExists(variant)
            ? readStoredWrap(variant).alias : null;
        // A previous rename may have returned before its directory sync failed.
        // Make its pointer durable before reusing the alternate wrapping key.
        if (previousAlias != null) directorySync.sync(context.getFilesDir());
        String nextAlias = variant.alias.equals(previousAlias) ? variant.alias + ".replacement" : variant.alias;
        KeyStore keystore = loadKeystore();
        if (keystore.containsAlias(nextAlias)) keystore.deleteEntry(nextAlias);
        boolean committed = false;
        try {
            PublicKey wrappingKey = generateKeyPair(variant, nextAlias);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, wrappingKey, oaepParameters());
            writeWrappedKey(variant, nextAlias, cipher.doFinal(dataKey));
            committed = true;
            directorySync.sync(context.getFilesDir());
        } finally {
            if (!committed && keystore.containsAlias(nextAlias)) keystore.deleteEntry(nextAlias);
        }
        if (previousAlias != null && keystore.containsAlias(previousAlias)) keystore.deleteEntry(previousAlias);
        if (variant.authRequired) armBiometricCanary();
    }

    /**
     * Directly unwrap an unlocked key without requiring any authentication
     * prompt.
     */
    public byte[] unwrapUnlocked() throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, privateKey(Variant.UNLOCKED), oaepParameters());
        return cipher.doFinal(readWrappedKey(Variant.UNLOCKED));
    }

    /**
     * The cipher a successful prompt authorizes, initialized against the
     * stored key.
     *
     * <p>Throws {@code KeyPermanentlyInvalidatedException} when the lock
     * screen the key was bound to is gone, and {@code
     * UserNotAuthenticatedException} below API 30, where initializing a
     * time-bound key is itself an authorized operation. The caller treats
     * the second as "prompt first, then ask again", which is what {@link
     * #authorizesTheCipherItself()} distinguishes.
     */
    public Cipher unwrapCipher() throws Exception {
        Variant active = activeVariant();
        if (active == null) throw new IllegalStateException("there is no Journal key in the keystore");
        return unwrapCipher(active);
    }

    public Cipher unwrapCipher(Variant variant) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, privateKey(variant), oaepParameters());
        return cipher;
    }

    /**
     * What the canary says about the fingers enrolled now, given whether a strong biometric is
     * enrolled at all.
     *
     * <p>The canary is a throwaway AES key that only a strong biometric can authorize and that
     * the platform destroys when one is enrolled. It wraps nothing. Initializing a cipher on it
     * needs no authentication, and fails once a new finger exists, which is the signal the
     * Journal's own key cannot give (see {@link #generateKeyPair}). Fail closed: a missing
     * canary or any error reading it counts as changed, and nothing here ever arms one, so a
     * finger enrolled before the first open after an update, or before any finger was
     * enrolled at binding, cannot become the baseline.
     */
    public BiometricOutcomes.Canary canaryVerdict(boolean strongBiometricEnrolled) throws Exception {
        KeyStore keystore = loadKeystore();
        boolean present = keystore.containsAlias(BIOMETRIC_CANARY_ALIAS);
        boolean usable = false;
        if (present) {
            try {
                Cipher cipher = Cipher.getInstance(CANARY_TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, (SecretKey) keystore.getKey(BIOMETRIC_CANARY_ALIAS, null));
                usable = true;
            } catch (Exception unreadable) {
                // Invalidated by an enrolment, or unreadable for any other reason: both count as changed.
            }
        }
        return BiometricOutcomes.forCanary(strongBiometricEnrolled, present, usable);
    }

    /**
     * Replaces the canary, so the fingers enrolled now count as the person's own. False when the
     * platform will not make one, which it does not while no finger is enrolled.
     */
    @SuppressWarnings("deprecation")
    public boolean armBiometricCanary() throws Exception {
        KeyStore keystore = loadKeystore();
        if (keystore.containsAlias(BIOMETRIC_CANARY_ALIAS)) keystore.deleteEntry(BIOMETRIC_CANARY_ALIAS);
        KeyGenParameterSpec.Builder spec =
            new KeyGenParameterSpec.Builder(BIOMETRIC_CANARY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true);
        if (authorizesTheCipherItself()) {
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        } else {
            spec.setUserAuthenticationValidityDurationSeconds(-1);
        }
        try {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
            generator.init(spec.build());
            generator.generateKey();
            return true;
        } catch (Exception unavailable) {
            return false;
        }
    }

    /** Runs the unwrap, once the cipher is authorized. */
    public byte[] unwrap(Cipher cipher) throws Exception {
        Variant active = activeVariant();
        if (active == null) throw new IllegalStateException("there is no Journal key in the keystore");
        return unwrap(active, cipher);
    }

    public byte[] unwrap(Variant variant, Cipher cipher) throws Exception {
        return cipher.doFinal(readWrappedKey(variant));
    }

    /**
     * Whether the prompt can carry the cipher it authorizes. True from API
     * 30, where {@code CryptoObject} works alongside the device credential;
     * below that the key is authorized for {@link #AUTH_VALIDITY_SECONDS}
     * instead and the cipher is built after the prompt returns.
     */
    public static boolean authorizesTheCipherItself() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
    }

    /**
     * How long an authentication keeps the key usable, where the platform
     * measures that in seconds at all. Zero from API 30, where authorization
     * belongs to one operation and expires with it.
     */
    public static int authorizationWindowSeconds() {
        return authorizesTheCipherItself() ? 0 : AUTH_VALIDITY_SECONDS;
    }

    /**
     * The reset path: both wrapped keys go with the Journal.
     */
    public void erase() throws Exception {
        erase(Variant.GATED);
        erase(Variant.UNLOCKED);
        KeyStore keystore = loadKeystore();
        if (keystore.containsAlias(BIOMETRIC_CANARY_ALIAS)) keystore.deleteEntry(BIOMETRIC_CANARY_ALIAS);
    }

    public void erase(Variant variant) throws Exception {
        File file = wrappedKeyFile(variant);
        for (File wrapped : new File[] { file, new File(file.getPath() + ".new") }) {
            if (wrapped.exists() && !wrapped.delete()) throw new IOException("could not delete " + wrapped);
        }
        KeyStore keystore = loadKeystore();
        for (String alias : new String[] { variant.alias, variant.alias + ".replacement" }) {
            if (keystore.containsAlias(alias)) keystore.deleteEntry(alias);
        }
    }

    /* --- the parts above, in Keystore terms -------------------------------- */

    /* setUserAuthenticationValidityDurationSeconds is deprecated in favour of
       setUserAuthenticationParameters, which is API 30 and above - so the
       deprecated call is the only one there is below 30, and the branch that
       chooses between them is right here. */
    @SuppressWarnings("deprecation")
    private PublicKey generateKeyPair(Variant variant, String alias) throws Exception {
        KeyGenParameterSpec.Builder spec =
            new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
                .setUserAuthenticationRequired(variant.authRequired);

        /* From API 35 the MGF1 digest has to be declared on the key itself
           rather than left to inherit SHA-1; the platform has been moving
           toward refusing the inherited default outright. The digest stays
           SHA-1, for the reason given at oaepParameters(): AndroidKeyStore
           leaves MGF1 at SHA-1 regardless of setDigests, and the public-key
           half in oaepParameters() is pinned to match it. Guarded by API
           level because setMgf1Digests does not exist below it, and an
           existing key predates this call, so it keeps whatever MGF1 digest
           it was made with - unaffected, since this only runs inside
           create(). */
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            spec.setMgf1Digests(KeyProperties.DIGEST_SHA1);
        }

        /* A newly enrolled fingerprint does not destroy this key. The key also accepts the
           device credential, and for such a key the platform ignores the flag: on API 35 a
           finger enrolled after binding still released it with the flag set to true. The
           change is noticed by the biometric canary below instead, and the gate stops
           offering the sensor until the person has unlocked with the screen lock. */
        spec.setInvalidatedByBiometricEnrollment(false);

        if (variant.authRequired) {
            if (authorizesTheCipherItself()) {
                // 0 seconds: authorization does not outlive the operation it was
                // granted for, and the operation is the one in the CryptoObject.
                spec.setUserAuthenticationParameters(
                    0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
            } else {
                spec.setUserAuthenticationValidityDurationSeconds(AUTH_VALIDITY_SECONDS);
            }
        }

        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE);
        generator.initialize(spec.build());
        return generator.generateKeyPair().getPublic();
    }

    private PrivateKey privateKey(Variant variant) throws Exception {
        PrivateKey key = (PrivateKey) loadKeystore().getKey(readStoredWrap(variant).alias, null);
        if (key == null) throw new IllegalStateException("there is no Journal key in the keystore for " + variant.alias);
        return key;
    }

    /**
     * OAEP with SHA-256 throughout, passed explicitly on both sides.
     *
     * <p>Not a detail that can be left to the default: AndroidKeyStore reads
     * the digest from the transformation string but leaves MGF1 on SHA-1,
     * while the default provider used for the public-key half applies SHA-256
     * to both. Wrapping and unwrapping would then disagree about the padding
     * and the unwrap would fail as a decryption error, which on this path
     * reads as a lost Journal.
     */
    private static OAEPParameterSpec oaepParameters() {
        return new OAEPParameterSpec(
            "SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);
    }

    private boolean keystoreEntryExists(Variant variant) throws Exception {
        return loadKeystore().containsAlias(readStoredWrap(variant).alias);
    }

    private static KeyStore loadKeystore() throws Exception {
        KeyStore keystore = KeyStore.getInstance(KEYSTORE);
        keystore.load(null);
        return keystore;
    }

    /* --- the blob ---------------------------------------------------------- */

    /** Exposed so the claim test can read the bytes a thief would read. */
    public File wrappedKeyFile() {
        return wrappedKeyFile(Variant.GATED);
    }

    public File wrappedKeyFile(Variant variant) {
        return new File(context.getFilesDir(), variant.filename);
    }

    private boolean wrappedKeyExists(Variant variant) {
        File file = wrappedKeyFile(variant);
        return file.exists();
    }

    private void writeWrappedKey(Variant variant, String alias, byte[] wrapped) throws Exception {
        byte[] stored = wrapped;
        if (!alias.equals(variant.alias)) {
            stored = new JSONObject().put("alias", alias)
                .put("wrappedKey", Base64.encodeToString(wrapped, Base64.NO_WRAP))
                .toString().getBytes(StandardCharsets.UTF_8);
        }
        File file = wrappedKeyFile(variant);
        File staged = new File(file.getPath() + ".new");
        try {
            try (FileOutputStream out = new FileOutputStream(staged)) {
                out.write(stored);
                out.getFD().sync();
            }
            Files.move(staged.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            if (staged.isFile()) staged.delete();
        }
    }

    private static void syncDirectory(File directory) throws Exception {
        FileDescriptor descriptor = Os.open(directory.getPath(), OsConstants.O_RDONLY, 0);
        try { Os.fsync(descriptor); }
        finally { Os.close(descriptor); }
    }

    private static final class StoredWrap {
        final String alias;
        final byte[] wrapped;
        StoredWrap(String alias, byte[] wrapped) { this.alias = alias; this.wrapped = wrapped; }
    }

    private StoredWrap readStoredWrap(Variant variant) throws Exception {
        byte[] stored = Files.readAllBytes(wrappedKeyFile(variant).toPath());
        // Existing files and the base alias keep their original RSA ciphertext format.
        if (stored.length == 256) return new StoredWrap(variant.alias, stored);
        JSONObject raw = new JSONObject(new String(stored, StandardCharsets.UTF_8));
        String alias = raw.getString("alias");
        if (!alias.equals(variant.alias + ".replacement")) throw new IOException("unknown wrapping key alias");
        return new StoredWrap(alias, Base64.decode(raw.getString("wrappedKey"), Base64.NO_WRAP));
    }

    private byte[] readWrappedKey(Variant variant) throws Exception {
        return readStoredWrap(variant).wrapped;
    }
}
