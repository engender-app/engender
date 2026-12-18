package dev.engender.app.widgets;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The quick-log widget's two pure decisions: which route each
 * mood button points at, and what its accessible label reads as under
 * disguise mode. Everything else about the widget (RemoteViews, disguise's
 * live PackageManager read) needs a real Android runtime; these two do not.
 */
public class QuickLogWidgetProviderTest {

    @Test
    public void moodRouteMatchesTheNativeAndJsAllowlists() {
        assertEquals("/entry/new/today?seedMood=1", QuickLogWidgetProvider.moodRoute(1));
        assertEquals("/entry/new/today?seedMood=5", QuickLogWidgetProvider.moodRoute(5));
    }

    @Test
    public void buttonLabelIsTheMoodNameWhenNotDisguised() {
        assertEquals("awful", QuickLogWidgetProvider.buttonLabel(false, "awful", "1 of 5"));
    }

    /* Disguise reads a button by its place only (ADR-0101), never by the mood it logs. */
    @Test
    public void buttonLabelIsItsPlaceWhenDisguised() {
        assertEquals("1 of 5", QuickLogWidgetProvider.buttonLabel(true, "awful", "1 of 5"));
    }
}
