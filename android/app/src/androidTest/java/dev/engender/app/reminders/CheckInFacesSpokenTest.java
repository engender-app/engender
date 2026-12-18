package dev.engender.app.reminders;

import static org.junit.Assert.assertEquals;

import android.content.Context;
import android.widget.FrameLayout;

import androidx.core.app.NotificationCompat;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import dev.engender.app.SpokenTree;

import java.util.Arrays;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * What TalkBack stops on in the check-in notification's faces, folded and unfolded, as the
 * shade inflates them. Each face is one button named for its mood in the app's language; the
 * face picture and, unfolded, the name drawn under it are what the button already says.
 */
@RunWith(AndroidJUnit4.class)
public class CheckInFacesSpokenTest {

    private static final String[] NAMES = {"okropnie", "źle", "tak sobie", "dobrze", "świetnie"};

    @Test
    public void eachFaceIsOneButtonNamedForItsMood() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        JSONObject payload = new JSONObject().put("texts", new JSONObject()
            .put("checkInBody", "Jak się dziś czujesz?")
            .put("checkInMoods", new JSONArray(NAMES)));
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, ReminderScheduler.CHANNEL_CHECK_IN);

        CheckInFaces.apply(context, builder, payload, ReminderAlarmReceiver.CHECK_IN_NOTIFICATION_ID);

        List<String> buttons = Arrays.asList(
            "button: okropnie", "button: źle", "button: tak sobie", "button: dobrze", "button: świetnie");
        assertEquals(buttons, SpokenTree.logged("check-in-unfolded",
            builder.getBigContentView().apply(context, new FrameLayout(context))));
        // The folded question is the notification's own text as well, which TalkBack reads
        // with the notification, so the line drawn under the faces is not a stop of its own.
        assertEquals(buttons, SpokenTree.logged("check-in-folded",
            builder.getContentView().apply(context, new FrameLayout(context))));
    }
}
