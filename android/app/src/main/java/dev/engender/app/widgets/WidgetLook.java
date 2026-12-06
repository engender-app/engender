package dev.engender.app.widgets;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The colours, words and face drawing the mood widget draws with, as the page resolved them
 * (src/lib/android/widget-look.ts). The widget cannot read the stylesheet, so the page sends
 * this whenever the palette, theme, mood preset or language changes, and the widget keeps the
 * last one. Before the first, res/raw/widget_look_default.json stands in, with words from the
 * string resources.
 */
final class WidgetLook {

    /** One palette in one theme. Colours are ARGB ints. */
    static final class Side {
        final int bg;
        final int text2;
        final int outline;
        final int field;
        final int fieldInk;
        /** Outermost first; empty on the notes palette, which has no flag. */
        final int[] sunColors;
        /** Each ring's radius as a share of the outermost ring's. */
        final float[] sunRadii;
        final int[] mood;
        final int[] moodInk;

        Side(JSONObject json) throws JSONException {
            bg = color(json.getString("bg"));
            text2 = color(json.getString("text2"));
            outline = color(json.getString("outline"));
            field = color(json.getString("field"));
            fieldInk = color(json.getString("fieldInk"));
            JSONArray sun = json.getJSONArray("sun");
            sunColors = new int[sun.length()];
            sunRadii = new float[sun.length()];
            for (int i = 0; i < sun.length(); i++) {
                sunColors[i] = color(sun.getJSONObject(i).getString("color"));
                sunRadii[i] = (float) sun.getJSONObject(i).getDouble("radius");
            }
            mood = colors(json.getJSONArray("mood"));
            moodInk = colors(json.getJSONArray("moodInk"));
        }
    }

    /** moodFace.ts's drawing on its 24-unit grid. */
    static final class Faces {
        final float blockX;
        final float blockY;
        final float blockSize;
        final float blockRadius;
        final float[] eyeX;
        final float[] eyeY;
        final float eyeRadius;
        final String[] mouths;
        /** Null for a step whose eyes are dots. */
        final String[] lids;

        Faces(JSONObject json) throws JSONException {
            JSONObject block = json.getJSONObject("block");
            blockX = (float) block.getDouble("x");
            blockY = (float) block.getDouble("y");
            blockSize = (float) block.getDouble("size");
            blockRadius = (float) block.getDouble("radius");
            JSONArray eyes = json.getJSONArray("eyes");
            eyeX = new float[eyes.length()];
            eyeY = new float[eyes.length()];
            for (int i = 0; i < eyes.length(); i++) {
                eyeX[i] = (float) eyes.getJSONObject(i).getDouble("cx");
                eyeY[i] = (float) eyes.getJSONObject(i).getDouble("cy");
            }
            eyeRadius = (float) json.getDouble("eyeRadius");
            JSONArray steps = json.getJSONArray("steps");
            mouths = new String[steps.length()];
            lids = new String[steps.length()];
            for (int i = 0; i < steps.length(); i++) {
                mouths[i] = steps.getJSONObject(i).getString("mouth");
                lids[i] = steps.getJSONObject(i).optString("lids", null);
            }
        }
    }

    final String theme;
    /** Null in the fallback: the string resources supply the words then. */
    final String title;
    final String[] moods;
    final Faces faces;
    private final Side flagLight;
    private final Side flagDark;
    private final Side notesLight;
    private final Side notesDark;

    private WidgetLook(JSONObject json) throws JSONException {
        theme = json.getString("theme");
        title = json.has("title") ? json.getString("title") : null;
        if (json.has("moods")) {
            JSONArray names = json.getJSONArray("moods");
            moods = new String[names.length()];
            for (int i = 0; i < names.length(); i++) moods[i] = names.getString(i);
        } else {
            moods = null;
        }
        faces = new Faces(json.getJSONObject("faces"));
        JSONObject flag = json.getJSONObject("flag");
        JSONObject notes = json.getJSONObject("notes");
        flagLight = new Side(flag.getJSONObject("light"));
        flagDark = new Side(flag.getJSONObject("dark"));
        notesLight = new Side(notes.getJSONObject("light"));
        notesDark = new Side(notes.getJSONObject("dark"));
    }

    static WidgetLook parse(String json) throws JSONException {
        return new WidgetLook(new JSONObject(json));
    }

    /** Disguise shows the notes palette, so the person's flag never reaches the home screen
        while it is on. */
    Side side(boolean disguised, boolean night) {
        if (disguised) return night ? notesDark : notesLight;
        return night ? flagDark : flagLight;
    }

    /** Whether to hand the launcher both themes and let it follow night mode itself, which
        RemoteViews can do from Android 12 (API 31). Before that a "system" widget takes the
        night mode in force when it was last drawn. */
    static boolean pairsDayAndNight(String theme, int sdk) {
        return "system".equals(theme) && sdk >= 31;
    }

    static boolean night(String theme, boolean systemNight) {
        if ("dark".equals(theme)) return true;
        if ("light".equals(theme)) return false;
        return systemNight;
    }

    /** `#AARRGGBB`, parsed here rather than by android.graphics.Color so the JVM tests can
        reach it. */
    static int color(String hex) {
        return (int) Long.parseLong(hex.substring(1), 16);
    }

    private static int[] colors(JSONArray array) throws JSONException {
        int[] out = new int[array.length()];
        for (int i = 0; i < array.length(); i++) out[i] = color(array.getString(i));
        return out;
    }
}
