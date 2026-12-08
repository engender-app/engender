/* The windows Android draws around the page: the system's own window behind it, and the one it
   draws as the app grows back from the launcher. Both must be the page's ground, in the
   system's day or night, or a return opens on a colour that is neither the page's nor the
   leave cover's (AppCompat's default is #FAFAFA light and #303030 dark). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const res = (path: string) => readFileSync(new URL(`../../../android/app/src/main/res/${path}`, import.meta.url), 'utf8');
const palettes = readFileSync(new URL('../../../src/lib/theme/palettes.css', import.meta.url), 'utf8');
const activity = readFileSync(new URL('../../../android/app/src/main/java/dev/engender/app/MainActivity.java', import.meta.url), 'utf8');
const plugin = readFileSync(new URL('../../../android/app/src/main/java/dev/engender/app/lock/LockTimingPlugin.java', import.meta.url), 'utf8');
const styles = res('values/styles.xml');

const ground = (xml: string) => xml.match(/<color name="splash_ground">(#[0-9A-Fa-f]{6})<\/color>/)![1].toUpperCase();
const themeBlock = (name: string) => styles.match(new RegExp(`<style name="${name}"[\\s\\S]*?</style>`))![0];

describe('the default palette ground the system windows wear', () => {
  it('is trans light and trans dark, as palettes.css has them', () => {
    const light = palettes.match(/\[data-palette="trans"\][^{]*\{[^}]*--bg: (#[0-9A-Fa-f]{6})/)![1].toUpperCase();
    const dark = palettes.match(/\[data-palette="trans"\]\[data-theme="dark"\][^{]*\{[^}]*--bg: (#[0-9A-Fa-f]{6})/)![1].toUpperCase();
    expect(ground(res('values/splash_ground.xml'))).toBe(light);
    expect(ground(res('values-night/splash_ground.xml'))).toBe(dark);
  });
});

describe('the running theme', () => {
  /* BridgeActivity switches to AppTheme.NoActionBar in onCreate, so this is the theme the
     system resolves a warm return's window from, not the launch theme. */
  const running = themeBlock('AppTheme.NoActionBar');
  it('gives the window and its splash the ground, not the AppCompat default', () => {
    expect(running).toContain('<item name="android:windowBackground">@color/splash_ground</item>');
    expect(running).toContain('<item name="windowSplashScreenBackground">@color/splash_ground</item>');
  });
  /* targetSdk 36 draws the window under the status bar, and AppCompat's colorPrimaryDark
     (#757575 in day, #212121 in night) is the status bar colour unless the theme says
     otherwise: a grey band, 117 to 130, over the cover for the first frames of a return. */
  it('draws the status bar transparent, not in the AppCompat primary dark', () => {
    expect(running).toContain('<item name="android:statusBarColor">@android:color/transparent</item>');
  });
  it('names the same ground as the launch theme', () => {
    expect(themeBlock('AppTheme.NoActionBarLaunch')).toContain('<item name="windowSplashScreenBackground">@color/splash_ground</item>');
  });
});

describe('a return from a leave with a lock set', () => {
  it("takes the cover's ground, the page's own, as the task's background colour, and gives it back with no lock", () => {
    expect(activity).toMatch(/if \(covering\) task\.setBackgroundColor\(LeaveCover\.ground\(\)\)/);
    expect(activity).toContain('setTaskDescription(task.build())');
    expect(plugin).toContain('setTaskGround(cover)');
  });
});

describe('the WebView before its first frame', () => {
  /* It is opaque black until the page has drawn, and the launch window's fade-out uncovers it:
     in dark the window dipped from 9,19,23 to 3,9,10 for 3 to 4 frames before the page. */
  it("is painted with the page's last reported ground, the default palette's until there is one", () => {
    expect(activity).toContain('LeaveCover.remembered(this, ContextCompat.getColor(this, R.color.splash_ground))');
    expect(activity).toContain('getWindow().setBackgroundDrawable(new ColorDrawable(ground))');
    expect(activity).toContain('bridge.getWebView().setBackgroundColor(ground)');
    expect(plugin).toContain('LeaveCover.remember(getContext(), call.getString("ground"))');
  });
});

describe('the launch window', () => {
  /* Without a hold the system took it off at the activity's first frame, before the page had
     drawn: the page's mark then arrived whole (35 to 64% in its first frame, up to 100% on a
     slow start) instead of being uncovered by the window's fade (6 to 21%). */
  it('stays until the page has committed its first content', () => {
    expect(activity).toContain('SplashScreen.installSplashScreen(this)');
    expect(activity).toContain('if (savedInstanceState == null) launch.setKeepOnScreenCondition(() -> !pageVisible)');
    expect(activity).toContain('public void onPageCommitVisible(WebView view, String url)');
    expect(activity).not.toContain('setWebViewClient');
    expect(styles).toContain('<item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>');
  });
  /* The system's default exit ran over 3 frames once the page had drawn (first frame 33 to 44%
     of the mark); a 160ms fade is 6 to 7 frames from 3 to 17%. With animations removed an
     animator would cut, so frame time drives the same fade. */
  it('leaves by its own 160ms opacity fade, driven by frame time when animations are removed', () => {
    expect(activity).toContain('LAUNCH_WINDOW_FADE_MS = 160');
    expect(activity).toContain('window.getView().animate().alpha(0f).setDuration(LAUNCH_WINDOW_FADE_MS)');
    expect(activity).toContain('ValueAnimator.areAnimatorsEnabled()');
    expect(activity).toContain('fadeByFrameTime(window.getView(), window::remove)');
  });
  it('is released after a cap, so a page that never commits cannot hold it', () => {
    expect(activity).toContain('new Handler(Looper.getMainLooper()).postDelayed(() -> pageVisible = true, LAUNCH_WINDOW_CAP_MS)');
  });
});
