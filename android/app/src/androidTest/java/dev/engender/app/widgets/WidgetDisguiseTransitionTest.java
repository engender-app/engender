package dev.engender.app.widgets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.res.Configuration;
import android.os.LocaleList;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import java.util.Locale;

import dev.engender.app.R;
import dev.engender.app.disguise.DisguiseAlias;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** A disguise flip as the launcher applies it: reapplied onto the views already placed. */
@RunWith(AndroidJUnit4.class)
public class WidgetDisguiseTransitionTest {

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
    }

    @Test
    public void disguiseHidesAndRestoresTheSunAndTheNamesInPlace() {
        QuickLogWidgetProvider provider = new QuickLogWidgetProvider();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (String language : new String[] { "en", "pl" }) {
                Configuration configuration = new Configuration(context.getResources().getConfiguration());
                configuration.setLocales(new LocaleList(Locale.forLanguageTag(language)));
                Context localized = context.createConfigurationContext(configuration);
                View widget = provider.buildViews(localized).apply(localized, new FrameLayout(localized));
                String title = ((TextView) widget.findViewById(R.id.widget_header)).getText().toString();
                String[] names = new String[BUTTONS.length];
                for (int i = 0; i < BUTTONS.length; i++) names[i] = widget.findViewById(BUTTONS[i]).getContentDescription().toString();

                for (int toggle = 0; toggle < 4; toggle++) {
                    boolean disguised = toggle % 2 == 0;
                    DisguiseAlias.apply(context, disguised, DisguiseAlias.DEFAULT_PALETTE, "current");
                    provider.buildViews(localized).reapply(localized, widget);
                    assertEquals(title, ((TextView) widget.findViewById(R.id.widget_header)).getText().toString());
                    assertEquals(disguised ? View.GONE : View.VISIBLE, widget.findViewById(R.id.widget_sun).getVisibility());
                    for (int i = 0; i < BUTTONS.length; i++) {
                        View button = widget.findViewById(BUTTONS[i]);
                        if (disguised) assertNull(button.getContentDescription());
                        else assertEquals(names[i], button.getContentDescription());
                        assertEquals(disguised ? View.GONE : View.VISIBLE, widget.findViewById(LABELS[i]).getVisibility());
                        assertTrue(button.hasOnClickListeners());
                    }
                }
            }
        });
    }
}
