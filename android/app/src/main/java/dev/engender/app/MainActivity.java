package dev.engender.app;

import android.app.ActivityManager.TaskDescription;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.graphics.drawable.ColorDrawable;
import android.animation.ValueAnimator;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.WebViewListener;

import dev.engender.app.chrome.KeyboardFollow;
import dev.engender.app.disguise.DisguiseState;
import dev.engender.app.photos.PhotoPickChannel;
import dev.engender.app.photos.PhotoWriteChannel;
import dev.engender.app.photos.SharedPhotos;
import dev.engender.app.lock.HandlerTrust;
import dev.engender.app.lock.LeaveCover;
import dev.engender.app.lock.LockTimingPlugin;
import dev.engender.app.lock.OwnSystemUi;
import dev.engender.app.navigation.StepBackPlugin;
import dev.engender.app.crash.NativeCrash;
import dev.engender.app.launch.AppLaunch;
import dev.engender.app.reminders.ReminderScheduler;
import dev.engender.app.screencapture.ScreenCapturePlugin;

/**
 * The whole Android application. Everything above the driver seam is the same
 * static bundle the web release serves, so the only Android-specific things
 * here are the platform bridges: the Capacitor plugins AndroidPluginRegistry
 * lists (SQLite, Keystore, the Storage Access Framework bridge for backup
 * destinations, photos, reminders, disguise and the rest).
 */
public class MainActivity extends BridgeActivity implements LockTimingPlugin.LeaveCoverHost {
    // Matches capacitor.config.ts's server.androidScheme/hostname, which is
    // fixed for the reason that file's header comment gives.
    private static final String APP_ORIGIN = "https://localhost";

    private final OwnSystemUi ownSystemUi = new OwnSystemUi();
    private boolean rendererGone;

    /** The screen going off is leaving, whatever is on top: a picker the app
     * opened ends its window here rather than when its result comes back. */
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            ownSystemUi.closed();
            lockOnLeave();
        }
    };

    /** The launch window stays until the page has something to show under it, so its own fade
     * (which the system runs even with animations removed) uncovers the page's first frame
     * instead of a blank WebView. */
    private volatile boolean pageVisible;
    /** Longest the launch window waits for a page that never commits: the Capacitor bridge and
     * the page's first frame take about 0.9 s on the emulator and well under that on a phone,
     * so 1.5 s is never reached on a healthy start and is short enough that a stuck one is
     * not mistaken for a hang. */
    private static final long LAUNCH_WINDOW_CAP_MS = 1500;
    /** The launch window's own exit, as long as the leave cover's. The system's default ran over
     * 3 frames once the page was already drawn, so the mark arrived as a pop of 33 to 44%. */
    private static final long LAUNCH_WINDOW_FADE_MS = 160;

    /** The same fade when animations are removed: an animator would cut, and reduced motion
     * keeps an opacity crossfade, so it is driven by frame time instead. */
    private static void fadeByFrameTime(View view, Runnable done) {
        long start = System.nanoTime();
        view.postOnAnimation(new Runnable() {
            @Override
            public void run() {
                float t = (System.nanoTime() - start) / (LAUNCH_WINDOW_FADE_MS * 1_000_000f);
                if (t >= 1f) {
                    done.run();
                    return;
                }
                view.setAlpha(1f - t);
                view.postOnAnimation(this);
            }
        });
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen launch = SplashScreen.installSplashScreen(this);
        // Only a cold start has a launch window to keep. A recreate (a renderer recovery) has none,
        // and holding it would show the theme's own window colour until the page committed.
        if (savedInstanceState == null) launch.setKeepOnScreenCondition(() -> !pageVisible);
        launch.setOnExitAnimationListener(window -> {
            if (ValueAnimator.areAnimatorsEnabled()) {
                window.getView().animate().alpha(0f).setDuration(LAUNCH_WINDOW_FADE_MS)
                    .withEndAction(window::remove).start();
            } else {
                fadeByFrameTime(window.getView(), window::remove);
            }
        });
        new Handler(Looper.getMainLooper()).postDelayed(() -> pageVisible = true, LAUNCH_WINDOW_CAP_MS);
        // Apply the saved capture choice before the first frame. A device
        // where nobody switched "Block screenshots" on can be captured; disguise also
        // hides the Recents preview. SharedPreferences
        // needs no bridge or WebView, so this runs before super.onCreate.
        ScreenCapturePlugin.applyWindowFlags(this);
        // Old retrospective channels can survive an app update after their plugin is removed.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager notifications = getSystemService(NotificationManager.class);
            if (notifications != null) {
                notifications.deleteNotificationChannel("gd-wrapped");
                notifications.deleteNotificationChannel("gd-on-this-day");
            }
        }
        // Before super.onCreate: the bridge is built there, and a plugin
        // registered afterwards is not in the bridge the WebView gets.
        AndroidPluginRegistry.assertRequiredPluginClassesExposeExpectedIds();
        for (Class<? extends Plugin> pluginClass : AndroidPluginRegistry.requiredPluginClasses()) {
            registerPlugin(pluginClass);
        }
        // Every runtime permission prompt goes through ActivityCompat, the
        // WebView's microphone and camera prompts included, and
        // Activity.requestPermissions is final, so this is the one place to
        // see a prompt going out. Returning false lets it go out as usual.
        ActivityCompat.setPermissionCompatDelegate(new ActivityCompat.PermissionCompatDelegate() {
            @Override
            public boolean requestPermissions(@NonNull android.app.Activity activity, @NonNull String[] permissions, int requestCode) {
                if (activity instanceof MainActivity) ((MainActivity) activity).ownSystemUi.opened(requestCode);
                return false;
            }

            @Override
            public boolean onActivityResult(@NonNull android.app.Activity activity, int requestCode, int resultCode, Intent data) {
                return false;
            }
        });
        super.onCreate(savedInstanceState);
        // After super.onCreate, not before: the WebView this needs does not
        // exist until the bridge builds it there.
        if (bridge != null && bridge.getWebView() != null) {
            // Before its first frame the WebView is an opaque black view under the system's
            // launch window, and the launch window's fade-out uncovered that black. The window
            // and the WebView take the ground the page last reported (its palette and theme, which
            // the system's own launch window cannot know), the default palette's until it has.
            int ground = LeaveCover.remembered(this, ContextCompat.getColor(this, R.color.splash_ground));
            getWindow().setBackgroundDrawable(new ColorDrawable(ground));
            bridge.getWebView().setBackgroundColor(ground);
            bridge.addWebViewListener(new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    pageVisible = true;
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (rendererGone) return true;
                    rendererGone = true;
                    // The page that would have noted it is gone with the renderer, so the
                    // notice on the rebuilt bridge's start comes from here.
                    NativeCrash.rememberRendererGone(MainActivity.this);
                    // A dead renderer cannot run the JS lock callback. Replace
                    // the whole bridge so boot starts without a session key or
                    // retained doors, just as it does in a new process.
                    bridge.onDestroy();
                    bridge = null;
                    if (view.getParent() instanceof ViewGroup) {
                        ((ViewGroup) view.getParent()).removeView(view);
                    }
                    view.destroy();
                    getWindow().getDecorView().post(MainActivity.this::recreate);
                    return true;
                }
            });
            // Before the first document's scripts: the lock screen and the
            // pre-paint script read the live alias instead of a mirror the
            // disguise flip's process kill can outrun.
            bridge.getWebView().addJavascriptInterface(new DisguiseState(this), DisguiseState.INTERFACE_NAME);
            PhotoWriteChannel.registerIfSupported(this, bridge.getWebView(), APP_ORIGIN);
            PhotoPickChannel.registerIfSupported(bridge.getWebView(), APP_ORIGIN);
            // After the bridge, so its back callback comes after the App
            // plugin's and hears a back swipe first (StepBackPlugin).
            PluginHandle stepBack = bridge.getPlugin("StepBack");
            if (stepBack != null) ((StepBackPlugin) stepBack.getInstance()).install(this);
        }
        KeyboardFollow.install(getWindow().getDecorView());
        captureReminderRoute(getIntent());
        SharedPhotos.capture(getIntent(), savedInstanceState != null, getPackageName());
        ContextCompat.registerReceiver(this, screenOff, new IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    public void onDestroy() {
        unregisterReceiver(screenOff);
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureReminderRoute(intent);
        SharedPhotos.capture(intent, false, getPackageName());
        // A notification touched or a photo shared while the app is in front
        // raises neither a focus nor a visibility event, so the page is told
        // directly.
        if (!rendererGone && bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().evaluateJavascript(
                "window.__launchRouteFromNative && window.__launchRouteFromNative();", null);
        }
    }

    /** Pickers, the camera and the folder and save pickers all come through
     * here, from the plugins and from the WebView's file chooser alike. */
    @Override
    public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        keepOpenPickersLocal(intent);
        boolean opening = requestCode >= 0;
        // The handler is another app and may draw translucent over the
        // WebView, so the cover goes up before it exists, not when this
        // activity is later paused. It stays until the page takes it off
        // after an authenticated return (revealLeaveCover).
        boolean covered = opening && LeaveCover.coverOnLeave();
        // A plugin opens its picker from Capacitor's own thread, and a view
        // touched from there throws. Posted, the cover is still drawn before
        // this activity is paused, because the pause arrives on the same queue.
        if (covered) runOnUiThread(this::showLeaveCover);
        if (opening) handlerInFront = true;
        ownSystemUi.opened(requestCode, !opening || handlerVerified(intent));
        try {
            super.startActivityForResult(intent, requestCode, options);
        } catch (RuntimeException e) {
            // Nothing opened, so no result will ever close the window.
            ownSystemUi.closed();
            handlerInFront = false;
            if (covered) runOnUiThread(this::revealLeaveCover);
            throw e;
        }
    }

    /** A file picked to open is read at once, and a network drive such as
     * Proton Drive can fail that read, which the page can only report as an
     * unreadable file. So the document pickers list local roots only. The
     * WebView's file input asks with GET_CONTENT, whose picker also lists
     * other apps that answer it, and those ignore EXTRA_LOCAL_ONLY;
     * OPEN_DOCUMENT shows the same picker without that list. The system
     * photo picker (ACTION_PICK_IMAGES), save pickers and folder pickers
     * keep their cloud sources and destinations. */
    private static void keepOpenPickersLocal(Intent intent) {
        if (Intent.ACTION_GET_CONTENT.equals(intent.getAction())) intent.setAction(Intent.ACTION_OPEN_DOCUMENT);
        if (Intent.ACTION_OPEN_DOCUMENT.equals(intent.getAction())) intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
    }

    private boolean handlerVerified(Intent intent) {
        if (intent.getComponent() != null) return HandlerTrust.verified(true, null, null);
        PackageManager packages = getPackageManager();
        HandlerTrust.Handler resolved = null;
        ResolveInfo preferred = packages.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
        if (preferred != null && preferred.activityInfo != null) resolved = handler(preferred);
        java.util.List<HandlerTrust.Handler> all = new java.util.ArrayList<>();
        for (ResolveInfo found : packages.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)) all.add(handler(found));
        return HandlerTrust.verified(false, resolved, all);
    }

    private static HandlerTrust.Handler handler(ResolveInfo found) {
        int flags = found.activityInfo.applicationInfo.flags;
        // The framework's own chooser is package "android": a choice still to be made, not a handler.
        return new HandlerTrust.Handler(
            (flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0,
            "android".equals(found.activityInfo.packageName));
    }

    /** Whether the cover over the WebView is up. */
    boolean leaveCoverVisible() {
        return leaveCover != null && leaveCover.getVisibility() == View.VISIBLE;
    }

    // Closed before the result is handed on, because handling it can open the
    // next one: a granted camera permission goes straight on to the camera.
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        ownSystemUi.closed();
        handlerInFront = false;
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        ownSystemUi.closed();
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    /** Home gives this hint before pausing; Recents can pause without it. */
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        lockOnLeave();
    }

    @Override
    public void onPause() {
        // Before Android 10, the visible split-screen pane can be paused.
        if (!isInMultiWindowMode() && !isChangingConfigurations()) lockOnLeave();
        super.onPause();
    }

    @Override
    public void onStop() {
        if (!isChangingConfigurations()) lockOnLeave();
        super.onStop();
    }

    /** Recents can take focus while this activity remains resumed. */
    @Override
    public void onTopResumedActivityChanged(boolean isTopResumedActivity) {
        super.onTopResumedActivityChanged(isTopResumedActivity);
        if (isTopResumedActivity) {
            returnFromLeave();
        } else if (!isInMultiWindowMode() && !isChangingConfigurations()) {
            lockOnLeave();
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // Permission revocation cancels exact alarms without a broadcast.
        // Stored rules can recover inexact alarms even at the journal gate.
        ReminderScheduler.rescheduleFromStore(this);
        ReminderScheduler.withdrawHiddenFaces(this);
        returnFromLeave();
    }

    /** A plain block of the page's ground over the WebView, put up on a
     * leave whenever a lock is set, and taken off by the page once it has drawn
     * the gate (LeaveCover says why). */
    private View leaveCover;
    private static final long LEAVE_COVER_FADE_MS = 160;
    /** A screen opened for a result is in front and has not answered yet. */
    private volatile boolean handlerInFront;

    private void showLeaveCover() {
        if (leaveCover == null) {
            leaveCover = new View(this);
            leaveCover.setClickable(true);
            leaveCover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            addContentView(leaveCover, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        leaveCover.animate().cancel();
        leaveCover.setAlpha(1f);
        leaveCover.setBackgroundColor(LeaveCover.ground());
        setTaskGround(true);
        leaveCover.bringToFront();
        leaveCover.setVisibility(View.VISIBLE);
    }

    /** The system draws a window of its own as the app grows back from the launcher, before the
     * cover or the page can. The theme gives it the default palette's ground by system day or
     * night; the page may be in another palette or theme, and the system reads that window's
     * colour from the task description, so while a lock is set it carries the page's own ground.
     * With no lock it goes back to the system's default, so it cannot go stale (Android 13+). */
    @Override
    public void setTaskGround(boolean covering) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        TaskDescription.Builder task = new TaskDescription.Builder();
        if (covering) task.setBackgroundColor(LeaveCover.ground());
        setTaskDescription(task.build());
    }

    @Override
    public void revealLeaveCover() {
        // A reveal the page queued for an earlier return must not drop the cover under a handler opened since.
        if (handlerInFront) return;
        LeaveCover.reveal();
        if (leaveCover == null || leaveCover.getVisibility() != View.VISIBLE) return;
        // Fades rather than cuts: what is beneath is now the gate, or the journal after a return that
        // did not lock, and a plain ground cut to either in one frame is a yank.
        View cover = leaveCover;
        cover.animate().alpha(0f).setDuration(LEAVE_COVER_FADE_MS).withEndAction(() -> {
            // A cover raised again meanwhile cancels this fade, and the cancel also lands here.
            if (LeaveCover.isShown()) return;
            cover.setVisibility(View.GONE);
            cover.setAlpha(1f);
        }).start();
    }

    /** The cover's alpha, for tests that sample the fade. */
    public float leaveCoverAlpha() {
        return leaveCover == null || leaveCover.getVisibility() != View.VISIBLE ? 0f : leaveCover.getAlpha();
    }

    private void lockOnLeave() {
        // First and synchronously: Android photographs the window for its
        // task snapshot before the page below can draw its gate.
        if (LeaveCover.coverOnLeave()) {
            showLeaveCover();
            // Below Android 13 only FLAG_SECURE keeps the task snapshot off
            // the journal; returnFromLeave restores the capture choice.
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
            }
        }
        if (rendererGone || bridge == null || bridge.getWebView() == null) return;
        // Covered by a screen the app opened itself is not leaving it yet,
        // and the page decides how long it may stay up (leave-lock.ts). The
        // page's own visibility is ignored on Android for the same reason, so
        // this is the only report there is.
        String ownScreen = ownSystemUi.isOpen() ? "true" : "false";
        String leaveArgs = ownScreen + ", " + SystemClock.elapsedRealtime();
        bridge.getWebView().evaluateJavascript(
            "window.__lockOnLeaveFromNative && window.__lockOnLeaveFromNative(" + leaveArgs + ");", null);
    }

    private void returnFromLeave() {
        if (!rendererGone && bridge != null && bridge.getWebView() != null) {
            String returnArg = String.valueOf(SystemClock.elapsedRealtime());
            bridge.getWebView().evaluateJavascript(
                "window.__lockOnReturnFromNative && window.__lockOnReturnFromNative(" + returnArg + ");", null);
        }
        ScreenCapturePlugin.applyWindowFlags(this);
    }

    private void captureReminderRoute(Intent intent) {
        if (intent == null) return;
        ReminderScheduler.storeLaunchRoute(this, AppLaunch.authenticatedRoute(this, intent));
        AppLaunch.dismissNotification(this, intent);
    }
}
