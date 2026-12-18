package dev.engender.app.widgets;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.function.Function;

import org.json.JSONException;

import dev.engender.app.R;
import dev.engender.app.disguise.DisguiseAlias;
import dev.engender.app.launch.AppLaunch;

/**
 * The home-screen mood widget: Today's field as a band, with the flag's sun in its corner
 * and the question in it, and the five mood faces under it. Each face opens the same
 * mood-seeded entry the in-app quick log on Home opens (AppLaunch.openAppIntent); the app
 * lock's own gate stands between that landing and anything rendering, as it does for a
 * reminder tap, so the widget never bypasses it.
 *
 * <p>It shows no journal data, only an input. Its colours and words are the page's
 * (WidgetLook). While disguise is on it wears the notes palette, without the sun, the mood
 * names or their spoken labels; the question stays, since "How is today?" names nothing.
 */
public class QuickLogWidgetProvider extends AppWidgetProvider {

    private static final String TAG = "QuickLogWidget";
    /** The reset test names the file this widget owns. */
    public static final String PREFS = "engender-widget-look";
    private static final String KEY = "look";
    /** Outfit's display tracking in the app, -0.045em. */
    private static final float TITLE_SPACING = -0.045f;

    private static final int[] BUTTONS = {
        R.id.widget_mood_1, R.id.widget_mood_2, R.id.widget_mood_3, R.id.widget_mood_4, R.id.widget_mood_5
    };
    private static final int[] FACES = {
        R.id.widget_mood_1_face, R.id.widget_mood_2_face, R.id.widget_mood_3_face,
        R.id.widget_mood_4_face, R.id.widget_mood_5_face
    };
    private static final int[] LABELS = {
        R.id.widget_mood_1_label, R.id.widget_mood_2_label, R.id.widget_mood_3_label,
        R.id.widget_mood_4_label, R.id.widget_mood_5_label
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        RemoteViews views = buildViews(context);
        for (int id : appWidgetIds) appWidgetManager.updateAppWidget(id, views);
    }

    /** Redraws every placed widget now: after the page sends a new look, and right after the
        launcher alias flips, so a placed widget goes neutral at once rather than at the
        next system-scheduled update. */
    public void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, getClass()));
        if (ids.length == 0) return;
        RemoteViews views = buildViews(context);
        for (int id : ids) manager.updateAppWidget(id, views);
    }

    /** Keeps the look the page sent. Parsed first, so a look the widget could not draw never
        replaces one it can. */
    static void storeLook(Context context, String json) throws JSONException {
        WidgetLook.parse(json);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply();
    }

    /** A reset takes the look with it, since it carries the person's palette, and redraws
        any placed widget in the default one. */
    public static void wipe(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit();
        new QuickLogWidgetProvider().updateAll(context);
    }

    static WidgetLook loadLook(Context context) {
        String stored = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null);
        if (stored != null) {
            try {
                return WidgetLook.parse(stored);
            } catch (JSONException e) {
                Log.w(TAG, "Stored widget look unreadable; drawing the default", e);
            }
        }
        try (InputStream in = context.getResources().openRawResource(R.raw.widget_look_default)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return WidgetLook.parse(new String(out.toByteArray(), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("res/raw/widget_look_default.json is unreadable", e);
        }
    }

    /** What a mood's spoken label reads as: its name, or while disguise is on, when the
        name is not printed either, only the button's place in the row ("2 of 5"). */
    static String buttonLabel(boolean disguised, String label, String place) {
        return disguised ? place : label;
    }

    /** The route a mood button's PendingIntent deep-links to - "today" rather than a
        computed epoch day, so a PendingIntent built now still lands on the right day no
        matter how long it sits on the home screen before being tapped; the [day] route
        resolves "today" live, at navigation time. Pinned against
        src/lib/native/launch-routes.ts by the shared fixture at
        src/lib/native/fixtures/launch-routes.json. */
    static String moodRoute(int mood) {
        return "/entry/new/today?seedMood=" + mood;
    }

    RemoteViews buildViews(Context context) {
        Resources res = context.getResources();
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick_log);
        boolean disguised = DisguiseAlias.isDisguised(context);
        WidgetLook look = loadLook(context);

        boolean pair = WidgetLook.pairsDayAndNight(look.theme, Build.VERSION.SDK_INT);
        boolean systemNight = (res.getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        boolean night = WidgetLook.night(look.theme, systemNight);
        WidgetLook.Side day = look.side(disguised, !pair && night);
        WidgetLook.Side dark = look.side(disguised, pair || night);

        String title = look.title != null ? look.title : res.getString(R.string.widget_quick_log_title);
        String[] moods = look.moods != null ? look.moods : lowerCase(res.getStringArray(R.array.widget_mood_names));

        setTint(views, R.id.widget_ground, day.bg, pair ? dark.bg : null);
        setTint(views, R.id.widget_band_ground, day.field, pair ? dark.field : null);
        Typeface display = res.getFont(R.font.outfit_800);
        Typeface body = res.getFont(R.font.nunito_700);
        float titleSize = res.getDimension(R.dimen.widget_title_size);
        int titleHeight = res.getDimensionPixelSize(R.dimen.widget_title_height);
        setImage(views, R.id.widget_header, day, pair ? dark : null,
            side -> WidgetArt.text(title, display, titleSize, TITLE_SPACING, side.fieldInk, titleHeight));
        views.setContentDescription(R.id.widget_header, title);

        if (day.sunColors.length == 0) {
            views.setViewVisibility(R.id.widget_sun, View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_sun, View.VISIBLE);
            int radius = res.getDimensionPixelSize(R.dimen.widget_sun_radius);
            int height = res.getDimensionPixelSize(R.dimen.widget_band_height);
            float top = res.getDimension(R.dimen.widget_radius);
            float bottom = res.getDimension(R.dimen.widget_band_radius);
            float line = res.getDimension(R.dimen.widget_sun_line);
            setImage(views, R.id.widget_sun, day, pair ? dark : null,
                side -> WidgetArt.sun(side.sunColors, side.sunRadii, radius, height, top, bottom, line));
        }

        int facePx = res.getDimensionPixelSize(R.dimen.widget_face);
        float labelSize = res.getDimension(R.dimen.widget_label_size);
        for (int i = 0; i < BUTTONS.length; i++) {
            int step = i + 1;
            int index = i;
            setImage(views, FACES[i], day, pair ? dark : null,
                side -> WidgetArt.face(look.faces, step, side.mood[index], side.moodInk[index], side.outline, facePx));
            if (disguised) {
                views.setViewVisibility(LABELS[i], View.GONE);
            } else {
                views.setViewVisibility(LABELS[i], View.VISIBLE);
                String mood = moods[i];
                setImage(views, LABELS[i], day, pair ? dark : null,
                    side -> WidgetArt.text(mood, body, labelSize, 0f, side.text2, 0));
            }
            views.setContentDescription(BUTTONS[i], buttonLabel(disguised, moods[i],
                res.getString(R.string.widget_button_place, step, BUTTONS.length)));
            views.setOnClickPendingIntent(BUTTONS[i],
                AppLaunch.openAppIntent(context, moodRoute(step), "widget-mood-" + step, 100 + step));
        }
        return views;
    }

    /** Tints a view's drawable; with a night colour, the launcher picks by night mode. */
    private static void setTint(RemoteViews views, int id, int day, Integer night) {
        if (night != null && Build.VERSION.SDK_INT >= 31) views.setColorInt(id, "setColorFilter", day, night);
        else views.setInt(id, "setColorFilter", day);
    }

    /** Draws a view's image from one side, or from both for the launcher to pick between. */
    private static void setImage(RemoteViews views, int id, WidgetLook.Side day, WidgetLook.Side night,
                                 Function<WidgetLook.Side, Bitmap> draw) {
        if (night != null && Build.VERSION.SDK_INT >= 31) {
            views.setIcon(id, "setImageIcon", Icon.createWithBitmap(draw.apply(day)), Icon.createWithBitmap(draw.apply(night)));
        } else {
            views.setImageViewBitmap(id, draw.apply(day));
        }
    }

    private static String[] lowerCase(String[] names) {
        String[] out = new String[names.length];
        for (int i = 0; i < names.length; i++) out[i] = names[i].toLowerCase(Locale.getDefault());
        return out;
    }
}
