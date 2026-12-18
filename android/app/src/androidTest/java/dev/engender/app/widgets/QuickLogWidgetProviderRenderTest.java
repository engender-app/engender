package dev.engender.app.widgets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.RemoteViews;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import dev.engender.app.R;
import dev.engender.app.SpokenTree;
import dev.engender.app.disguise.DisguiseAlias;

import java.util.Arrays;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * The widget as the launcher inflates it: what disguise hides and what it keeps, and that the
 * look the page sent is the one drawn.
 */
@RunWith(AndroidJUnit4.class)
public class QuickLogWidgetProviderRenderTest {

    private static final int[] BUTTONS = {
        R.id.widget_mood_1, R.id.widget_mood_2, R.id.widget_mood_3, R.id.widget_mood_4, R.id.widget_mood_5
    };
    private static final int[] LABELS = {
        R.id.widget_mood_1_label, R.id.widget_mood_2_label, R.id.widget_mood_3_label,
        R.id.widget_mood_4_label, R.id.widget_mood_5_label
    };

    private Context context;

    @Before
    public void setUp() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        DisguiseAlias.apply(context, false, DisguiseAlias.DEFAULT_PALETTE, "current");
        QuickLogWidgetProvider.wipe(context);
    }

    @After
    public void tearDown() {
        DisguiseAlias.apply(context, false, DisguiseAlias.DEFAULT_PALETTE, "current");
        QuickLogWidgetProvider.wipe(context);
    }

    @Test
    public void undisguisedShowsTheQuestionTheSunAndTheMoodNames() {
        View widget = inflate();

        assertEquals("How is today?", widget.findViewById(R.id.widget_header).getContentDescription());
        assertEquals(View.VISIBLE, widget.findViewById(R.id.widget_sun).getVisibility());
        String[] names = { "awful", "bad", "meh", "good", "great" };
        for (int i = 0; i < BUTTONS.length; i++) {
            assertEquals(names[i], widget.findViewById(BUTTONS[i]).getContentDescription());
            assertEquals(View.VISIBLE, widget.findViewById(LABELS[i]).getVisibility());
            assertNotNull(((ImageView) widget.findViewById(LABELS[i])).getDrawable());
        }
    }

    @Test
    public void disguisedKeepsTheQuestionAndDropsTheSunAndTheNames() {
        DisguiseAlias.apply(context, true, DisguiseAlias.DEFAULT_PALETTE, "current");

        View widget = inflate();

        assertEquals(View.VISIBLE, widget.findViewById(R.id.widget_header).getVisibility());
        assertEquals("How is today?", widget.findViewById(R.id.widget_header).getContentDescription());
        assertEquals(View.GONE, widget.findViewById(R.id.widget_sun).getVisibility());
        for (int i = 0; i < BUTTONS.length; i++) {
            assertEquals((i + 1) + " of 5", widget.findViewById(BUTTONS[i]).getContentDescription().toString());
            assertEquals(View.GONE, widget.findViewById(LABELS[i]).getVisibility());
        }
    }

    /* What TalkBack stops on: the question as a heading, then one button per face named for its
       mood. The faces and the drawn names are pictures of what the button already says, so
       neither is a stop of its own. */
    @Test
    public void talkBackReadsTheQuestionThenFiveNamedButtons() {
        assertEquals(Arrays.asList(
            "heading: How is today?",
            "button: awful", "button: bad", "button: meh", "button: good", "button: great"),
            SpokenTree.logged("widget", inflate()));
    }

    /* Under disguise the names are neither drawn nor spoken (ADR-0101): each button is read
       by its place only, and no stop may carry a mood name in either language. */
    @Test
    public void talkBackUnderDisguiseReadsOnlyEachButtonsPlace() {
        DisguiseAlias.apply(context, true, DisguiseAlias.DEFAULT_PALETTE, "current");

        java.util.List<String> stops = SpokenTree.logged("widget-disguised", inflate());
        assertEquals(Arrays.asList(
            "heading: How is today?",
            "button: 1 of 5", "button: 2 of 5", "button: 3 of 5", "button: 4 of 5", "button: 5 of 5"),
            stops);
        String said = String.join(" ", stops).toLowerCase(java.util.Locale.ROOT);
        for (String name : new String[] {"awful", "bad", "meh", "good", "great",
                                         "okropnie", "źle", "tak sobie", "dobrze", "świetnie"}) {
            org.junit.Assert.assertFalse("disguise leaks " + name, said.contains(name));
        }
    }

    @Test
    public void drawsTheWordsAndColoursThePageSent() throws Exception {
        JSONObject look = new JSONObject(readDefault());
        look.put("theme", "light");
        look.put("title", "Jak minął dzień?");
        look.put("moods", new org.json.JSONArray(new String[] { "a", "b", "c", "d", "e" }));
        look.getJSONObject("flag").getJSONObject("light").getJSONArray("mood").put(0, "#FF112233");
        QuickLogWidgetProvider.storeLook(context, look.toString());

        View widget = inflate();

        assertEquals("Jak minął dzień?", widget.findViewById(R.id.widget_header).getContentDescription());
        assertEquals("a", widget.findViewById(R.id.widget_mood_1).getContentDescription());
        Bitmap face = bitmap(widget, R.id.widget_mood_1_face);
        assertEquals(0xFF112233, face.getPixel(face.getWidth() / 2, (int) (face.getHeight() * 0.2f)));
    }

    @Test
    public void aLookTheWidgetCannotDrawIsRefused() {
        try {
            QuickLogWidgetProvider.storeLook(context, "{\"theme\":\"dark\"}");
            throw new AssertionError("an incomplete look was stored");
        } catch (org.json.JSONException expected) {
            assertNotNull(inflate());
        }
    }

    private View inflate() {
        RemoteViews views = new QuickLogWidgetProvider().buildViews(context);
        return views.apply(context, new FrameLayout(context));
    }

    private static Bitmap bitmap(View widget, int id) {
        Drawable drawable = ((ImageView) widget.findViewById(id)).getDrawable();
        return ((BitmapDrawable) drawable).getBitmap();
    }

    private String readDefault() throws Exception {
        try (java.io.InputStream in = context.getResources().openRawResource(R.raw.widget_look_default)) {
            return new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        }
    }
}
