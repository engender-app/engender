package dev.engender.app.crash;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Debug builds only: crashes the app on purpose so the record can be checked on a phone or
 * emulator. The receiver asks for android.permission.DUMP, which adb's shell holds and an
 * installed app cannot, so only
 * {@code adb shell am broadcast -n <package>/dev.engender.app.crash.CrashTrigger} reaches it.
 * The message carries a marker that must never reach the record.
 */
public class CrashTrigger extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        throw new IllegalStateException(
            "debug crash trigger MARKER-7f3a",
            new IllegalArgumentException("cause MARKER-7f3a"));
    }
}
