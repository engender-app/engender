package dev.engender.app.widgets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Before;
import org.junit.Test;

/** The widget's look as the fallback file holds it (widget-look-default.test.ts writes it
    from palettes.css), and the two decisions made from it: which palette, and which theme. */
public class WidgetLookTest {

    private WidgetLook look;

    @Before
    public void setUp() throws Exception {
        look = WidgetLook.parse(new String(
            Files.readAllBytes(Paths.get("src/main/res/raw/widget_look_default.json")), StandardCharsets.UTF_8));
    }

    @Test
    public void theFallbackCarriesNoWordsSoTheStringResourcesSupplyThem() {
        assertNull(look.title);
        assertNull(look.moods);
        assertEquals("system", look.theme);
    }

    @Test
    public void disguiseDrawsTheNotesPaletteWithNoSun() {
        assertEquals(0, look.side(true, false).sunColors.length);
        assertEquals(0, look.side(true, true).sunColors.length);
        assertEquals(WidgetLook.color("#FFE8EAEE"), look.side(true, false).field);
    }

    @Test
    public void theFlagHasOneRingPerStripeOutermostFirst() {
        WidgetLook.Side side = look.side(false, false);
        assertEquals(5, side.sunColors.length);
        assertEquals(WidgetLook.color("#FF5BCEFA"), side.sunColors[0]);
        assertEquals(1f, side.sunRadii[0], 0f);
        for (int i = 1; i < side.sunRadii.length; i++) assertTrue(side.sunRadii[i] < side.sunRadii[i - 1]);
    }

    @Test
    public void nightPicksTheDarkSide() {
        assertNotEquals(look.side(false, false).bg, look.side(false, true).bg);
        assertEquals(WidgetLook.color("#FF0D141A"), look.side(false, true).bg);
    }

    @Test
    public void facesHaveLidsOnlyAtTheEnds() {
        assertEquals(5, look.faces.mouths.length);
        assertTrue(look.faces.lids[0] != null && look.faces.lids[4] != null);
        for (int i = 1; i < 4; i++) assertNull(look.faces.lids[i]);
    }

    @Test
    public void onlyASystemThemeOnAndroid12HandsTheLauncherBothThemes() {
        assertTrue(WidgetLook.pairsDayAndNight("system", 31));
        assertFalse(WidgetLook.pairsDayAndNight("system", 30));
        assertFalse(WidgetLook.pairsDayAndNight("dark", 36));
    }

    @Test
    public void aChosenThemeWinsOverThePhones() {
        assertTrue(WidgetLook.night("dark", false));
        assertFalse(WidgetLook.night("light", true));
        assertTrue(WidgetLook.night("system", true));
    }

    @Test
    public void coloursReadAlphaFirst() {
        assertEquals(0x301B2B36, WidgetLook.color("#301B2B36"));
        assertEquals(0xFFF5A9B8, WidgetLook.color("#FFF5A9B8"));
    }
}
