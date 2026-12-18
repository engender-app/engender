package dev.engender.app.backup;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.database.Cursor;
import android.provider.DocumentsContract;
import dev.engender.app.files.DocumentUris;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.bouncycastle.crypto.generators.Argon2BytesGenerator;
import org.bouncycastle.crypto.params.Argon2Parameters;

import dev.engender.app.R;
import dev.engender.app.JournalApplication;
import dev.engender.app.permissions.PostNotification;

/**
 * Android side of scheduled encrypted backup destination management: a SAF
 * tree the person picks, verified writes into it, and the wrapped backup
 * password the schedule reuses.
 */
@CapacitorPlugin(name = "AutoExport")
public class AutoExportPlugin extends Plugin {
    private static final int DAY_MS = 24 * 60 * 60 * 1000;

    /** Named rather than private because the reset has to prove it cleared
        this file and deleted that alias, and a test that spelled either
        out itself would pass while the app moved. */
    public static final String PREFS = "engender-auto-export";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_SCHEDULE = "schedule";
    private static final String KEY_DESTINATION_URI = "destinationUri";
    private static final String KEY_DESTINATION_LABEL = "destinationLabel";
    private static final String KEY_PASSWORD_NONCE = "passwordNonce";
    private static final String KEY_PASSWORD_CIPHERTEXT = "passwordCiphertext";
    private static final String KEY_VERIFIED_BACKUPS = "verifiedBackups";
    private static final String KEY_LAST_SUCCESS_AT = "lastSuccessAt";
    private static final String KEY_LAST_FAILURE_AT = "lastFailureAt";
    private static final String KEY_LAST_FAILURE_REASON = "lastFailureReason";
    private static final String KEY_FOLDER_SYNC = "folderSync";
    private static final String KEY_FOLDER_MERGED_THROUGH = "folderMergedThrough";
    private static final String KEY_FOLDER_TRIED = "folderTriedAtMergedThrough";
    private static final String KEY_FOLDER_LAST_OUTCOME = "folderLastOutcome";
    private static final String KEY_FOLDER_LAST_AT = "folderLastAt";
    /** The copy of another device's archive a folder sync reads, in the
        cache rather than read through the bridge: the WebView fetches it
        from the local server as bytes (native-file-store.ts). */
    static final String FOLDER_STAGE = "folder-sync.ttbackup";

    private static final String KEYSTORE = "AndroidKeyStore";
    public static final String PASSWORD_ALIAS = "engender-auto-export-password";
    private static final String PASSWORD_CIPHER = "AES/GCM/NoPadding";

    private static final String FAILURE_CHANNEL = "backup_failures";
    private static final int FAILURE_NOTIFICATION_ID = 1601;

    /** The archive profile, pinned here rather than read off the bridge call. A page that
        can reach {@code deriveKey} - it never should, but assumed it could - gets this cost
        or nothing: it cannot ask for a cheaper derivation to grind offline, or a larger one
        to crash the app. The salt stays a call argument because it is per-archive and
        random; the cost is not. */
    private static final int ARCHIVE_KDF_MEMORY_SIZE = 65536;
    private static final int ARCHIVE_KDF_ITERATIONS = 3;
    private static final int ARCHIVE_KDF_PARALLELISM = 1;
    private static final int ARCHIVE_KDF_HASH_LENGTH = 32;

    private StagedBackup pendingBackup;
    private String pendingTransferId;
    private String pendingFileName;
    private long pendingGeneration;
    private long pendingResetEpoch;
    private long pendingDue;
    private long pendingSnapshotAt;
    private boolean pendingScheduled;
    /** The folder archive last staged, for finishFolderArchive to record. */
    private String stagedFolderUri;

    @Override public void load() {
        if (!preferences().getBoolean(KEY_ENABLED, false)) return;
        execute(() -> {
            synchronized (BackupWork.OWNER) {
                try { BackupWork.schedule(getContext()); }
                catch (Exception error) { failure(message(error)); }
            }
        });
    }

    @PluginMethod
    public void status(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            call.resolve(statusObject());
        }
    }

    @PluginMethod
    public void configure(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            Boolean enabledArg = call.getBoolean("enabled");
            String schedule = call.getString("schedule", "weekly");
            if (enabledArg == null) {
                call.reject("configure requires enabled");
                return;
            }
            if (!isSchedule(schedule)) {
                call.reject("invalid schedule");
                return;
            }

            boolean enabled = enabledArg && destinationUri() != null;
            Uri previous = destinationUri();
            try {
                SharedPreferences.Editor update = preferences().edit().putBoolean(KEY_ENABLED, enabled)
                    .putString(KEY_SCHEDULE, schedule)
                    .putLong("backupGeneration", preferences().getLong("backupGeneration", 0) + 1);
                if (!enabledArg) update.remove(KEY_DESTINATION_URI).remove(KEY_DESTINATION_LABEL).remove(KEY_FOLDER_MERGED_THROUGH).remove(KEY_FOLDER_TRIED);
                commitState(preferences(), update);
                BackupWork.schedule(getContext());
                PersistentBackup.clear(getContext());
                if (!enabledArg) releaseDestinationGrant(previous);
                call.resolve(statusObject());
            } catch (Exception error) {
                failure(message(error));
                call.reject(message(error), error);
            }
        }
    }

    @PluginMethod
    public void setPassword(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            String password = call.getString("password");
            if (password == null || password.isEmpty()) {
                call.reject("setPassword requires password");
                return;
            }
            try {
                passwordStore().write(normalizedPassword(password));
                invalidateStage();
                call.resolve();
            } catch (Exception e) {
                call.reject(message(e), e);
            }
        }
    }

    /**
     * Whether a typed password is the saved backup password. "Back up now"
     * asks this instead of saving whatever is in the field, so a typo is
     * refused rather than becoming the password every later backup is sealed
     * with. Answers a boolean; the saved password never crosses the bridge.
     */
    @PluginMethod
    public void checkPassword(PluginCall call) {
        String typed = call.getString("password");
        try {
            String saved = passwordStore().read();
            boolean matches = passwordsMatch(typed, saved);
            JSObject out = new JSObject();
            out.put("matches", matches);
            call.resolve(out);
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /** A password is the same visible text precomposed (NFC) or decomposed (NFD), so what is
        saved and what seals an archive is the NFC form. */
    static String normalizedPassword(String password) {
        return java.text.Normalizer.normalize(password, java.text.Normalizer.Form.NFC);
    }

    /** A typed password is the saved one in either spelling. A password saved before
        normalization stays as it was, so the check normalizes both sides. */
    static boolean passwordsMatch(String typed, String saved) {
        return typed != null && saved != null && java.security.MessageDigest.isEqual(
            normalizedPassword(typed).getBytes(StandardCharsets.UTF_8),
            normalizedPassword(saved).getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Derives an archive encryption key from the saved backup password,
     * without ever exposing the password to the WebView.
     *
     * <p>Argon2id derivation runs native behind the bridge. The scheduler
     * sends a fresh random salt, and receives a single derived key that opens
     * only the archive about to be written. The password remains in
     * Keystore-wrapped storage and never crosses into JavaScript.
     *
     * <p>The derivation cost is not read off the call (G-04): it is the
     * archive profile pinned in {@link #deriveArchiveKey}, regardless of what
     * the caller asks for.
     */
    @PluginMethod
    public void deriveKey(PluginCall call) {
        String saltBase64 = call.getString("salt");
        if (saltBase64 == null || saltBase64.isEmpty()) {
            call.reject("deriveKey requires salt");
            return;
        }

        try {
            String password = passwordStore().read();
            if (password == null) {
                JSObject out = new JSObject();
                out.put("key", JSObject.NULL);
                call.resolve(out);
                return;
            }

            byte[] salt = Base64.decode(saltBase64, Base64.DEFAULT);
            /* {@code raw} opens a backup an older build sealed from the password as saved,
               before normalization. */
            byte[] derived = Boolean.TRUE.equals(call.getBoolean("raw"))
                ? deriveArchiveKeyAsSaved(password, salt)
                : deriveArchiveKey(password, salt);

            JSObject out = new JSObject();
            out.put("key", Base64.encodeToString(derived, Base64.NO_WRAP));
            call.resolve(out);
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /** {@code deriveKey}'s derivation, under the archive profile
        pinned above rather than taken as parameters - there is no argument
        list here for a caller's numbers to occupy. Only the salt, which is
        per-archive and random, still comes from outside. */
    public static byte[] deriveArchiveKey(String password, byte[] salt) {
        return deriveArchiveKeyAsSaved(normalizedPassword(password), salt);
    }

    /** The derivation older builds made, from the password's bytes as saved. */
    public static byte[] deriveArchiveKeyAsSaved(String password, byte[] salt) {
        return deriveArgon2id(
            password, salt, ARCHIVE_KDF_MEMORY_SIZE, ARCHIVE_KDF_ITERATIONS, ARCHIVE_KDF_PARALLELISM, ARCHIVE_KDF_HASH_LENGTH);
    }

    public static byte[] deriveArgon2id(
        String password,
        byte[] salt,
        int memorySize,
        int iterations,
        int parallelism,
        int hashLength
    ) {
        Argon2Parameters params = new Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
            .withVersion(Argon2Parameters.ARGON2_VERSION_13)
            .withIterations(iterations)
            .withMemoryAsKB(memorySize)
            .withParallelism(parallelism)
            .withSalt(salt)
            .build();

        Argon2BytesGenerator generator = new Argon2BytesGenerator();
        generator.init(params);
        byte[] out = new byte[hashLength];
        generator.generateBytes(password.getBytes(StandardCharsets.UTF_8), out);
        return out;
    }

    @PluginMethod
    public void clearPassword(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            try {
                passwordStore().clear();
                invalidateStage();
                commitState(preferences(), preferences().edit().putBoolean(KEY_ENABLED, false));
                BackupWork.schedule(getContext());
                call.resolve();
            } catch (Exception e) {
                call.reject(message(e), e);
            }
        }
    }

    @PluginMethod
    public void pickDestination(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        // An exception let out of a plugin method ends the process.
        try {
            startActivityForResult(call, intent, "pickedDestination");
        } catch (RuntimeException e) {
            call.reject(message(e), e);
        }
    }

    @ActivityCallback
    private void pickedDestination(PluginCall call, ActivityResult result) {
        // No call survives a bridge rebuilt while the picker was open, and
        // answering one on the plugin thread would end the process.
        if (call == null) return;
        execute(() -> {
        synchronized (BackupWork.OWNER) {
            JSObject out = new JSObject();
            if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
                out.put("picked", false);
                out.put("destinationUri", JSObject.NULL);
                out.put("destinationLabel", JSObject.NULL);
                call.resolve(out);
                return;
            }

            Uri uri = result.getData().getData();
            if (uri != null && !DocumentUris.isTree(uri.toString())) {
                // The picker is another app: only a folder of a content provider is kept or granted.
                call.reject(DestinationGuard.INVALID);
                return;
            }
            if (uri == null) {
                out.put("picked", false);
                out.put("destinationUri", JSObject.NULL);
                out.put("destinationLabel", JSObject.NULL);
                call.resolve(out);
                return;
            }

            try {
                int flags = result.getData().getFlags();
                int grants = flags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                // The picker's flags masked to the two grant bits, which is what the typedef allows;
                // lint cannot see through the mask.
                //noinspection WrongConstant
                getContext().getContentResolver().takePersistableUriPermission(uri, grants);

                Uri previous = destinationUri();
                String label = destinationLabel(uri);
                preferences().edit()
                    .putString(KEY_DESTINATION_URI, uri.toString())
                    .putString(KEY_DESTINATION_LABEL, label)
                    .remove(KEY_FOLDER_MERGED_THROUGH)
                    .remove(KEY_FOLDER_TRIED)
                    .remove(KEY_LAST_FAILURE_AT)
                    .remove(KEY_LAST_FAILURE_REASON)
                    .apply();

                invalidateStage();
                BackupWork.schedule(getContext());
                if (previous != null && !previous.equals(uri)) releaseDestinationGrant(previous);
                out.put("picked", true);
                out.put("destinationUri", uri.toString());
                out.put("destinationLabel", label == null ? JSObject.NULL : label);
                call.resolve(out);
            } catch (Exception e) {
                call.reject(message(e), e);
            }
        }
        });
    }

    @PluginMethod
    public synchronized void beginBackup(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            String fileName = call.getString("fileName");
            if (fileName == null || fileName.isEmpty()) {
                call.reject("beginBackup requires fileName");
                return;
            }
            try {
                discardStaleBackup();
                if (pendingBackup != null || BackupWork.foregroundPacking) {
                    call.reject("backup-in-progress");
                    return;
                }
                pendingTransferId = UUID.randomUUID().toString();
                pendingBackup = new StagedBackup(new File(getContext().getCacheDir(), "auto-export-" + pendingTransferId + ".pending"));
                BackupWork.foregroundTransferId = pendingTransferId;
                BackupWork.foregroundPacking = true;
                pendingFileName = fileName;
                pendingGeneration = preferences().getLong("backupGeneration", 0);
                pendingResetEpoch = BackupWork.resetEpoch;
                pendingDue = BackupWork.due(preferences());
                pendingSnapshotAt = call.getLong("snapshotAt", System.currentTimeMillis());
                pendingScheduled = call.getBoolean("scheduled", false);
                JSObject result = new JSObject();
                result.put("transferId", pendingTransferId);
                call.resolve(result);
            } catch (Exception e) {
                rejectDelivery(call, e);
            }
        }
    }

    @PluginMethod
    public synchronized void appendBackup(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            try {
                StagedBackup backup = requireTransfer(call);
                long offset = byteCount(call, "offset");
                String base64 = call.getString("base64");
                if (base64 == null || base64.isEmpty()
                    || base64.length() > 4 * ((StagedBackup.MAX_PIECE_BYTES + 2) / 3)) {
                    throw new IllegalStateException("incomplete-archive");
                }
                backup.append(offset, Base64.decode(base64, Base64.DEFAULT));
                call.resolve();
            } catch (Exception e) {
                rejectDelivery(call, e);
            }
        }
    }

    @PluginMethod
    public synchronized void finishBackup(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            try {
                StagedBackup backup = requireTransfer(call);
                long expectedLength = byteCount(call, "byteLength");
                String sha256 = call.getString("sha256");
                backup.prepare(expectedLength, sha256);
                if (pendingResetEpoch != BackupWork.resetEpoch || pendingGeneration != preferences().getLong("backupGeneration", 0)) {
                    throw new IllegalStateException("backup-configuration-changed");
                }
                if (pendingScheduled) {
                    if (pendingDue != BackupWork.due(preferences())) throw new IllegalStateException("backup-already-delivered");
                    PersistentBackup.stage(getContext(), backup, expectedLength, sha256, pendingSnapshotAt, pendingGeneration);
                    BackupWork.schedule(getContext());
                    clearPendingBackup();
                    boolean delivered = BackupWork.due(preferences()) <= System.currentTimeMillis() && PersistentBackup.deliver(getContext());
                    BackupWork.schedule(getContext());
                    JSObject result = new JSObject();
                    result.put("staged", !delivered);
                    result.put("writtenAt", delivered ? preferences().getLong(KEY_LAST_SUCCESS_AT, 0) : JSObject.NULL);
                    call.resolve(result);
                    return;
                }

                Uri destination = destinationUri();
                if (destination == null) throw new IllegalStateException("destination-unavailable");
                DocumentFile folder = DocumentFile.fromTreeUri(getContext(), destination);
                if (folder == null || !folder.canWrite()) throw new IllegalStateException("destination-unavailable");

                // Always create a new document. Never truncate a recoverable backup.
                DocumentFile target = folder.createFile("application/octet-stream", pendingFileName);
                if (target == null) throw new IllegalStateException("destination-unavailable");
                DestinationGuard.requireChild(destination, target);
                DeliveredBackup.writeAndVerify(getContext(), folder, target, backup.file, expectedLength, sha256, passwordStore().read());

                // Cleanup failure must never remove the newly verified backup.
                try { clearPendingBackup(); }
                catch (IOException cleanup) { Log.w("AutoExport", "Could not remove backup staging file", cleanup); }
                long now = System.currentTimeMillis();
                completeVerifiedBackup(getContext(), folder, target, pendingSnapshotAt, now);
                PersistentBackup.clear(getContext());
                JSObject result = new JSObject();
                result.put("writtenAt", now);
                BackupWork.schedule(getContext());
                call.resolve(result);
            } catch (Exception e) {
                rejectDelivery(call, e);
            }
        }
    }

    static void completeVerifiedBackup(Context context, DocumentFile folder, DocumentFile target, long snapshotAt, long deliveredAt) throws Exception {
        SharedPreferences prefs = BackupWork.preferences(context);
        JSONArray recorded = new JSONArray(prefs.getString(KEY_VERIFIED_BACKUPS, "[]"));
        List<String> verified = new ArrayList<>();
        for (int i = 0; i < recorded.length(); i++) verified.add(recorded.getString(i));
        String uri = target.getUri().toString();
        verified.remove(uri);
        verified.add(uri);
        String[] stateKeys = { KEY_VERIFIED_BACKUPS, KEY_LAST_SUCCESS_AT, "lastSnapshotAt",
            KEY_LAST_FAILURE_AT, KEY_LAST_FAILURE_REASON, "deferredAt", "encryptedStage", "retryNotBeforeAt" };
        java.util.Map<String, ?> before = prefs.getAll();
        // Success, snapshot time and ownership become durable together before pruning.
        if (!prefs.edit().putString(KEY_VERIFIED_BACKUPS, new JSONArray(verified).toString())
            .putLong(KEY_LAST_SUCCESS_AT, deliveredAt).putLong("lastSnapshotAt", snapshotAt)
            .remove(KEY_LAST_FAILURE_AT).remove(KEY_LAST_FAILURE_REASON).remove("deferredAt")
            .remove("encryptedStage").remove("retryNotBeforeAt").commit()) {
            // SharedPreferences changes memory even when its disk commit fails.
            SharedPreferences.Editor rollback = prefs.edit();
            for (String key : stateKeys) {
                Object value = before.get(key);
                if (value instanceof String) rollback.putString(key, (String) value);
                else if (value instanceof Long) rollback.putLong(key, (Long) value);
                else rollback.remove(key);
            }
            rollback.commit();
            throw new IllegalStateException("backup-state-unavailable");
        }
        try {
        List<BackupRetention.Document> documents = new ArrayList<>();
        for (DocumentFile file : folder.listFiles()) {
            if (!file.isFile()) continue;
            documents.add(new BackupRetention.Document() {
                public String uri() { return file.getUri().toString(); }
                public String name() { return file.getName(); }
                public boolean delete() { return file.delete(); }
            });
        }
        BackupRetention.prune(verified, documents, uriValue -> verifiedDocumentStillExists(context, uriValue));
        prefs.edit().putString(KEY_VERIFIED_BACKUPS, new JSONArray(verified).toString()).apply();
        } catch (Exception cleanup) {
            Log.w("AutoExport", "Could not prune automatic backups");
        }
    }

    private static boolean verifiedDocumentStillExists(Context context, String uri) {
        try (Cursor rows = context.getContentResolver().query(Uri.parse(uri),
            new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID }, null, null, null)) {
            // No answer or a provider failure cannot prove a document was deleted.
            return rows == null || rows.moveToFirst();
        } catch (RuntimeException unavailable) {
            return true;
        }
    }

    @PluginMethod
    public synchronized void abortBackup(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            try {
                if (pendingBackup != null && pendingTransferId.equals(call.getString("transferId"))) clearPendingBackup();
                call.resolve();
            } catch (Exception e) {
                call.reject(message(e), e);
            }
        }
    }

    private static long byteCount(PluginCall call, String field) {
        try { return dev.engender.app.files.StagedFile.byteCount(call.getData().opt(field)); }
        catch (IllegalStateException invalid) { throw new IllegalStateException("incomplete-archive", invalid); }
    }

    private StagedBackup requireTransfer(PluginCall call) {
        if (pendingBackup == null || !pendingTransferId.equals(call.getString("transferId"))) {
            throw new IllegalStateException("incomplete-archive");
        }
        if (pendingResetEpoch != BackupWork.resetEpoch || pendingGeneration != preferences().getLong("backupGeneration", 0)) {
            throw new IllegalStateException("backup-configuration-changed");
        }
        return pendingBackup;
    }

    void discardStaleBackup() throws IOException {
        if (pendingBackup != null && pendingResetEpoch != BackupWork.resetEpoch) clearPendingBackup();
    }

    @PluginMethod
    public synchronized void abortPendingTransfers(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            BackupWork.resetForegroundOwner();
            try { clearPendingBackup(); call.resolve(); }
            catch (IOException error) { call.reject("staging-cleanup-unavailable", error); }
        }
    }

    private void clearPendingBackup() throws IOException {
        try {
            if (pendingBackup != null) pendingBackup.close();
        } finally {
            if (pendingTransferId != null && pendingTransferId.equals(BackupWork.foregroundTransferId)) {
                BackupWork.foregroundTransferId = null;
                BackupWork.foregroundPacking = false;
            }
            pendingBackup = null;
            pendingTransferId = null;
            pendingFileName = null;
        }
    }

    @Override protected void handleOnDestroy() {
        execute(() -> {
            synchronized (BackupWork.OWNER) {
                try { clearPendingBackup(); } catch (IOException ignored) { }
            }
        });
        super.handleOnDestroy();
    }

    static String deliveryFailure(Exception error) {
        return error instanceof SecurityException ? "destination-revoked"
            : error instanceof IOException ? classifyIoFailure((IOException) error) : message(error);
    }

    private void rejectDelivery(PluginCall call, Exception e) {
        String reason = deliveryFailure(e);
        if (reason.contains("destination-revoked")) {
            disableWithFailure(reason);
        } else if (!"backup-configuration-changed".equals(reason)) {
            failure(reason);
        }
        call.reject(reason, e);
    }

    /**
     * Posts the failure notice with the strings the JS side hands over.
     * They used to be English literals here, which made
     * the one notification in the app that nobody could turn off also the one
     * nobody could read in Polish; the fallbacks below are those same
     * literals, for a call that somehow arrives with nothing.
     *
     * <p>Under `hideNotificationTitles` the caller sends the channel's own
     * name and an empty body - the registry's disguise rule, applied on that
     * side because this plugin never sees a preference. An empty body is
     * posted as no body at all rather than as a blank line.
     */
    /** Folder sync's switch. Per device, like the folder itself: it lives here rather than
        among the journal's preferences, so an archive never carries it to another phone. */
    @PluginMethod
    public void configureFolderSync(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            Boolean enabled = call.getBoolean("enabled");
            if (enabled == null) {
                call.reject("configureFolderSync requires enabled");
                return;
            }
            try {
                commitState(preferences(), preferences().edit().putBoolean(KEY_FOLDER_SYNC, enabled));
                call.resolve(statusObject());
            } catch (Exception error) {
                call.reject(message(error), error);
            }
        }
    }

    /**
     * Copies the archive a folder sync should merge into the cache and says
     * where it is, or resolves with a null path when there is none: folder
     * sync off, no folder, or nothing newer from another device
     * ({@link FolderArchives}). Under the backup lock, so a backup being
     * delivered is either recorded as this device's own before the folder
     * is listed or not in the folder yet.
     */
    @PluginMethod
    public void stageFolderArchive(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            JSObject out = new JSObject();
            out.put("path", JSObject.NULL);
            try {
                File stage = new File(getContext().getCacheDir(), FOLDER_STAGE);
                if (stage.exists() && !stage.delete()) throw new IOException("staging-cleanup-unavailable");
                Uri destination = destinationUri();
                if (!preferences().getBoolean(KEY_FOLDER_SYNC, false) || destination == null) {
                    call.resolve(out);
                    return;
                }
                DocumentFile folder = DocumentFile.fromTreeUri(getContext(), destination);
                if (folder == null || !folder.canRead()) {
                    call.resolve(out);
                    return;
                }
                List<String> own = new ArrayList<>();
                JSONArray recorded = new JSONArray(preferences().getString(KEY_VERIFIED_BACKUPS, "[]"));
                for (int i = 0; i < recorded.length(); i++) own.add(recorded.getString(i));
                List<FolderDocument> documents = new ArrayList<>();
                for (DocumentFile file : folder.listFiles()) {
                    if (file.isFile()) documents.add(new FolderDocument(file));
                }
                List<String> tried = new ArrayList<>();
                JSONArray triedJson = new JSONArray(preferences().getString(KEY_FOLDER_TRIED, "[]"));
                for (int i = 0; i < triedJson.length(); i++) tried.add(triedJson.getString(i));
                FolderDocument chosen = FolderArchives.newest(documents, own,
                    preferences().getLong(KEY_FOLDER_MERGED_THROUGH, 0), tried);
                if (chosen == null) {
                    call.resolve(out);
                    return;
                }
                try (java.io.InputStream in = getContext().getContentResolver().openInputStream(chosen.file.getUri());
                     java.io.OutputStream copy = new java.io.FileOutputStream(stage)) {
                    if (in == null) throw new IOException("destination-unavailable");
                    byte[] buffer = new byte[64 * 1024];
                    for (int read; (read = in.read(buffer)) != -1; ) copy.write(buffer, 0, read);
                }
                stagedFolderUri = chosen.uri();
                out.put("path", stage.getAbsolutePath());
                out.put("modifiedAt", chosen.lastModified());
                call.resolve(out);
            } catch (Exception error) {
                new File(getContext().getCacheDir(), FOLDER_STAGE).delete();
                call.reject(message(error), error);
            }
        }
    }

    /**
     * Records how a staged folder archive ended and removes the copy. Any
     * outcome but {@code cancelled} and {@code no-space} moves the folder's
     * position past it, so an archive that would not open is reported once
     * rather than on every open; the same file written again later is newer
     * and is tried again. {@code no-space} is recorded for the settings line
     * but leaves the position alone: the archive was fine, the device was
     * full, and it merges once space is freed.
     */
    @PluginMethod
    public void finishFolderArchive(PluginCall call) {
        synchronized (BackupWork.OWNER) {
            Long modifiedAt = call.getLong("modifiedAt");
            String outcome = call.getString("outcome");
            new File(getContext().getCacheDir(), FOLDER_STAGE).delete();
            String stagedUri = stagedFolderUri;
            stagedFolderUri = null;
            // A no-space ending never reads modifiedAt: a copy that failed
            // staged nothing, and Capacitor reads that call's 0 as no Long.
            if (outcome == null || (modifiedAt == null && !"no-space".equals(outcome))) {
                call.reject("finishFolderArchive requires modifiedAt and outcome");
                return;
            }
            try {
                if (!"cancelled".equals(outcome)) {
                    List<String> tried = new ArrayList<>();
                    JSONArray triedJson = new JSONArray(preferences().getString(KEY_FOLDER_TRIED, "[]"));
                    for (int i = 0; i < triedJson.length(); i++) tried.add(triedJson.getString(i));
                    FolderArchives.Position next = FolderArchives.after(
                        new FolderArchives.Position(preferences().getLong(KEY_FOLDER_MERGED_THROUGH, 0), tried),
                        modifiedAt == null ? 0 : modifiedAt, stagedUri, outcome);
                    SharedPreferences.Editor edit = preferences().edit()
                        .putString(KEY_FOLDER_LAST_OUTCOME, outcome)
                        .putLong(KEY_FOLDER_LAST_AT, System.currentTimeMillis());
                    if (next != null) {
                        edit.putLong(KEY_FOLDER_MERGED_THROUGH, next.mergedThrough)
                            .putString(KEY_FOLDER_TRIED, new JSONArray(next.tried).toString());
                    }
                    commitState(preferences(), edit);
                }
                call.resolve(statusObject());
            } catch (Exception error) {
                call.reject(message(error), error);
            }
        }
    }

    private static final class FolderDocument implements FolderArchives.Document {
        final DocumentFile file;
        private final String uri;
        private final String name;
        private final long modified;
        private final long length;
        FolderDocument(DocumentFile file) {
            this.file = file;
            this.uri = file.getUri().toString();
            this.name = file.getName();
            this.modified = file.lastModified();
            this.length = file.length();
        }
        public String uri() { return uri; }
        public String name() { return name; }
        public long lastModified() { return modified; }
        public long length() { return length; }
    }

    @PluginMethod
    public void notifyFailure(PluginCall call) {
        try {
            if (!canNotify()) {
                call.resolve();
                return;
            }
            ensureFailureChannel(call.getString("channelName", getContext().getString(R.string.backup_failure_channel)));
            NotificationCompat.Builder builder =
                new NotificationCompat.Builder(getContext(), FAILURE_CHANNEL)
                    .setSmallIcon(android.R.drawable.stat_notify_error)
                    .setContentTitle(call.getString("title", getContext().getString(R.string.backup_failure_title)))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);

            String body = call.getString("body", "");
            if (body != null && !body.isEmpty()) builder.setContentText(body);

            PostNotification.post(getContext(), null, FAILURE_NOTIFICATION_ID, builder.build());
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /**
     * The reset path: the destination URI and its label, the
     * wrapped backup password, and - the part a preference clear does not
     * reach - the Keystore alias it was wrapped under. An alias left behind
     * is a key left behind, and the ciphertext beside it is only gone
     * because this file went with it; the two have to leave together or the
     * password stays recoverable by anything that can put the ciphertext
     * back.
     */
    public static void wipe(Context context) throws Exception {
        synchronized (BackupWork.OWNER) {
            BackupWork.resetForegroundOwner();
            BackupWork.await(JournalApplication.workManager(context).cancelUniqueWork(BackupWork.NAME));
            PersistentBackup.clear(context);
            File[] pendingFiles = context.getCacheDir().listFiles((directory, name) ->
                name.equals("auto-export.pending") || name.equals(FOLDER_STAGE) || name.matches("auto-export-[a-f0-9-]{36}\\.pending"));
            if (pendingFiles != null) for (File pending : pendingFiles) {
                if (!pending.delete()) throw new IOException("staging-cleanup-unavailable");
            }
            releaseDestinationGrants(context);
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit();
            PasswordStore.deleteKey();
        }
    }

    /**
     * The SAF grant outlives the preference that recorded it. Forgetting
     * the destination URI is not the same as giving it up: the grant stays
     * in the system's own table, where {@code getPersistedUriPermissions}
     * reads it back with the folder's name and path in it, and it is still
     * write access to a folder on a phone the person has just wiped.
     *
     * <p>Every grant this app holds rather than the one the preferences
     * name, and the two are usually the same one - {@code pickedDestination}
     * is the only place anything is taken. A grant whose preference row has
     * already gone is exactly the one a list read from preferences would
     * miss.
     */
    private static void releaseDestinationGrants(Context context) {
        ContentResolver resolver = context.getContentResolver();
        for (UriPermission held : resolver.getPersistedUriPermissions()) {
            int modes =
                (held.isReadPermission() ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0)
                    | (held.isWritePermission() ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
            if (modes != 0) resolver.releasePersistableUriPermission(held.getUri(), modes);
        }
    }

    private void releaseDestinationGrant(Uri uri) {
        if (uri == null) return;
        ContentResolver resolver = getContext().getContentResolver();
        try {
            for (UriPermission held : resolver.getPersistedUriPermissions()) {
                if (!uri.equals(held.getUri())) continue;
                int modes = (held.isReadPermission() ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0)
                    | (held.isWritePermission() ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                if (modes != 0) resolver.releasePersistableUriPermission(uri, modes);
            }
        } catch (RuntimeException cleanup) {
            Log.w("AutoExport", "Could not release backup folder access", cleanup);
        }
    }

    private void invalidateStage() {
        commitState(preferences(), preferences().edit()
            .putLong("backupGeneration", preferences().getLong("backupGeneration", 0) + 1));
        PersistentBackup.clear(getContext());
    }

    static void commitState(SharedPreferences preferences, SharedPreferences.Editor update) {
        java.util.Map<String, ?> before = preferences.getAll();
        if (update.commit()) return;
        SharedPreferences.Editor rollback = preferences.edit().clear();
        for (java.util.Map.Entry<String, ?> entry : before.entrySet()) {
            Object value = entry.getValue();
            if (value instanceof String) rollback.putString(entry.getKey(), (String) value);
            else if (value instanceof Long) rollback.putLong(entry.getKey(), (Long) value);
            else if (value instanceof Boolean) rollback.putBoolean(entry.getKey(), (Boolean) value);
            else if (value instanceof Integer) rollback.putInt(entry.getKey(), (Integer) value);
            else if (value instanceof Float) rollback.putFloat(entry.getKey(), (Float) value);
        }
        rollback.commit();
        throw new IllegalStateException("backup-state-unavailable");
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }

    /** The saved backup password, for checking a written backup opens with it. */
    static String storedPassword(Context context) throws Exception {
        return new PasswordStore(context, BackupWork.preferences(context)).read();
    }

    private PasswordStore passwordStore() {
        return new PasswordStore(getContext(), preferences());
    }

    /** The stored folder, cleared when it fails the check (DestinationGuard). */
    private Uri destinationUri() {
        return DestinationGuard.storedTree(getContext(), preferences());
    }

    private static boolean isSchedule(String value) {
        return "weekly".equals(value) || "monthly".equals(value);
    }

    private void disableWithFailure(String reason) {
        PersistentBackup.clear(getContext());
        JournalApplication.workManager(getContext()).cancelUniqueWork(BackupWork.NAME);
        releaseDestinationGrant(destinationUri());
        long now = System.currentTimeMillis();
        preferences().edit()
            .putBoolean(KEY_ENABLED, false)
            .remove(KEY_DESTINATION_URI)
            .remove(KEY_DESTINATION_LABEL)
            .putLong(KEY_LAST_FAILURE_AT, now)
            .putString(KEY_LAST_FAILURE_REASON, reason)
            .apply();
    }

    private void failure(String reason) {
        long now = System.currentTimeMillis();
        preferences().edit().putLong(KEY_LAST_FAILURE_AT, now).putString(KEY_LAST_FAILURE_REASON, reason).apply();
    }

    private JSObject statusObject() {
        SharedPreferences prefs = preferences();
        JSObject out = new JSObject();

        out.put("enabled", prefs.getBoolean(KEY_ENABLED, false));
        out.put("lastSnapshotAt", prefs.contains("lastSnapshotAt") ? prefs.getLong("lastSnapshotAt", 0) : JSObject.NULL);
        out.put("stagedSnapshotAt", JSObject.NULL);
        try {
            String stage = prefs.getString("encryptedStage", null);
            if (stage != null) out.put("stagedSnapshotAt", new org.json.JSONObject(stage).getLong("snapshotAt"));
        } catch (org.json.JSONException ignored) { }
        out.put("deferredAt", prefs.contains("deferredAt") ? prefs.getLong("deferredAt", 0) : JSObject.NULL);
        out.put("schedule", prefs.getString(KEY_SCHEDULE, "weekly"));

        String destinationUri = prefs.getString(KEY_DESTINATION_URI, null);
        out.put("destinationUri", destinationUri == null ? JSObject.NULL : destinationUri);

        String destinationLabel = prefs.getString(KEY_DESTINATION_LABEL, null);
        out.put("destinationLabel", destinationLabel == null ? JSObject.NULL : destinationLabel);

        boolean hasPassword = prefs.contains(KEY_PASSWORD_NONCE) && prefs.contains(KEY_PASSWORD_CIPHERTEXT);
        out.put("hasPassword", hasPassword);

        out.put("lastSuccessAt", prefs.contains(KEY_LAST_SUCCESS_AT) ? prefs.getLong(KEY_LAST_SUCCESS_AT, 0) : JSObject.NULL);
        out.put("lastFailureAt", prefs.contains(KEY_LAST_FAILURE_AT) ? prefs.getLong(KEY_LAST_FAILURE_AT, 0) : JSObject.NULL);

        long schedulingFailureAt = JournalApplication.schedulingFailureAt();
        String reason = schedulingFailureAt != 0
            ? "backup-scheduling-unavailable" : prefs.getString(KEY_LAST_FAILURE_REASON, null);
        if (schedulingFailureAt != 0) out.put("lastFailureAt", schedulingFailureAt);
        out.put("lastFailureReason", reason == null ? JSObject.NULL : reason);

        out.put("folderSync", prefs.getBoolean(KEY_FOLDER_SYNC, false));
        String folderOutcome = prefs.getString(KEY_FOLDER_LAST_OUTCOME, null);
        out.put("folderLastOutcome", folderOutcome == null ? JSObject.NULL : folderOutcome);
        out.put("folderLastAt", prefs.contains(KEY_FOLDER_LAST_AT) ? prefs.getLong(KEY_FOLDER_LAST_AT, 0) : JSObject.NULL);

        Long due = schedulingFailureAt != 0 ? null : nextDueAt(prefs);
        out.put("nextDueAt", due == null ? JSObject.NULL : due);

        return out;
    }

    private static Long nextDueAt(SharedPreferences prefs) {
        if (!prefs.getBoolean(KEY_ENABLED, false)) return null;
        if (!prefs.contains(KEY_LAST_SUCCESS_AT)) return 0L;

        long last = prefs.getLong(KEY_LAST_SUCCESS_AT, 0);
        String schedule = prefs.getString(KEY_SCHEDULE, "weekly");
        long span = "monthly".equals(schedule) ? 30L * DAY_MS : 7L * DAY_MS;
        return last + span;
    }

    private boolean canNotify() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    /* Recreated on every notice rather than only when missing, the way
       RemindersPlugin.ensureChannels
       already does it: cheap, and it keeps the channel's displayed name in the
       app's current language instead of freezing it at whatever it was the
       first time a backup failed. */
    private void ensureFailureChannel(String channelName) {
        NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel created = new NotificationChannel(
            FAILURE_CHANNEL,
            channelName == null || channelName.isEmpty() ? getContext().getString(R.string.backup_failure_channel) : channelName,
            NotificationManager.IMPORTANCE_DEFAULT
        );
        created.setDescription(getContext().getString(R.string.backup_failure_description));
        manager.createNotificationChannel(created);
    }

    private static String destinationLabel(Uri uri) {
        String tree = uri.getLastPathSegment();
        if (tree == null || tree.isEmpty()) return null;
        int marker = tree.lastIndexOf(':');
        String value = marker >= 0 ? tree.substring(marker + 1) : tree;
        value = Uri.decode(value);
        return value.isEmpty() ? null : value;
    }

    static String message(Exception e) {
        String detail = e.getMessage();
        return detail == null || detail.isEmpty() ? e.getClass().getName() : detail;
    }

    private static String classifyIoFailure(IOException e) {
        String text = message(e).toLowerCase(Locale.ROOT);
        if (text.contains("no space") || text.contains("enospc") || text.contains("quota")) {
            return "destination-full";
        }
        return "partial-write";
    }

    private static final class PasswordStore {
        private static final int GCM_TAG_BITS = 128;

        private final Context context;
        private final SharedPreferences prefs;

        PasswordStore(Context context, SharedPreferences prefs) {
            this.context = context.getApplicationContext();
            this.prefs = prefs;
        }

        void write(@NonNull String password) throws Exception {
            Cipher cipher = Cipher.getInstance(PASSWORD_CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key());
            byte[] ciphertext = cipher.doFinal(password.getBytes(StandardCharsets.UTF_8));
            prefs.edit()
                .putString(KEY_PASSWORD_NONCE, Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString(KEY_PASSWORD_CIPHERTEXT, Base64.encodeToString(ciphertext, Base64.NO_WRAP))
                .apply();
        }

        String read() throws Exception {
            String nonce = prefs.getString(KEY_PASSWORD_NONCE, null);
            String ciphertext = prefs.getString(KEY_PASSWORD_CIPHERTEXT, null);
            if (nonce == null || ciphertext == null) return null;

            Cipher cipher = Cipher.getInstance(PASSWORD_CIPHER);
            cipher.init(
                Cipher.DECRYPT_MODE,
                key(),
                new GCMParameterSpec(GCM_TAG_BITS, Base64.decode(nonce, Base64.DEFAULT))
            );
            byte[] clear = cipher.doFinal(Base64.decode(ciphertext, Base64.DEFAULT));
            return new String(clear, StandardCharsets.UTF_8);
        }

        void clear() {
            prefs.edit().remove(KEY_PASSWORD_NONCE).remove(KEY_PASSWORD_CIPHERTEXT).apply();
        }

        /** Static, and no {@code prefs}: the wrapping key outlives the
            ciphertext, so the reset has to reach it without an instance
            bound to preferences that are already gone. */
        static void deleteKey() throws Exception {
            java.security.KeyStore keyStore = java.security.KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            if (keyStore.containsAlias(PASSWORD_ALIAS)) keyStore.deleteEntry(PASSWORD_ALIAS);
        }

        private SecretKey key() throws Exception {
            java.security.KeyStore keyStore = java.security.KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            SecretKey existing = (SecretKey) keyStore.getKey(PASSWORD_ALIAS, null);
            if (existing != null) return existing;

            KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
            keyGenerator.init(
                new KeyGenParameterSpec.Builder(PASSWORD_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setUserAuthenticationRequired(false)
                    .build());
            return keyGenerator.generateKey();
        }
    }
}
