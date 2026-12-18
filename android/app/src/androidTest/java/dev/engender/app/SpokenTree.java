package dev.engender.app;

import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * What a screen reader stops on in a view inflated from RemoteViews, in reading order: every
 * shown view the platform counts as important for accessibility that is either a control or
 * has something to say. A control without words is listed too, with no label, so a test can
 * see it. The launcher and the notification shade inflate the same RemoteViews, so this is the
 * tree TalkBack walks there, without a launcher or a shade to set up.
 */
public final class SpokenTree {

    private SpokenTree() {}

    /** One stop: "button: awful", "heading: How is today?", "button: (no label)". */
    public static List<String> of(View root) {
        List<String> out = new ArrayList<>();
        walk(root, out);
        return out;
    }

    /** Writes the stops to logcat under "SpokenTree", for a reviewer to read. */
    public static List<String> logged(String surface, View root) {
        List<String> stops = of(root);
        for (String stop : stops) Log.i("SpokenTree", surface + " | " + stop);
        return stops;
    }

    private static void walk(View view, List<String> out) {
        if (view.getVisibility() != View.VISIBLE) return;
        if (view.getImportantForAccessibility() == View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS) return;
        CharSequence words = view.getContentDescription();
        if ((words == null || words.length() == 0) && view instanceof TextView) words = ((TextView) view).getText();
        boolean said = words != null && words.length() > 0;
        if (view.isImportantForAccessibility() && (view.isClickable() || said)) {
            String role = view.isClickable() ? "button" : view.isAccessibilityHeading() ? "heading" : "text";
            out.add(role + ": " + (said ? words : "(no label)"));
        }
        // Children are visited under a control too: a name the control already says, left
        // important there, would be read a second time and shows up here as its own stop.
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) walk(group.getChildAt(i), out);
        }
    }
}
