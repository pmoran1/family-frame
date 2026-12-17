package app.smartframe;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.Calendar;

/**
 * The frame's home screen. Shows the bundled dashboard page full-screen and
 * keeps the screen on, going black overnight instead of letting it sleep.
 */
public class MainActivity extends Activity {

    private static final int NIGHT_FROM_HOUR = 22;
    private static final int NIGHT_UNTIL_HOUR = 7;
    private static final long NIGHT_CHECK_MS = 20000;
    private static final long SETTINGS_TIMEOUT_MS = 5 * 60 * 1000;
    private static final long WIFI_TIMEOUT_MS = 2 * 60 * 1000;
    // How long the frame gets to join a Wi-Fi network it knows after starting up.
    private static final long STARTUP_WIFI_WAIT_MS = 60 * 1000;
    private static final long STARTUP_WIFI_CHECK_MS = 2000;
    private static final long WIFI_JOINED_PAUSE_MS = 3000;
    // Without Wi-Fi the clock starts in 1970 after a power cut.
    private static final int CLOCK_SET_FROM_YEAR = 2026;
    private static final String BRIGHTNESS = "brightness";
    private static final int MIN_BRIGHTNESS = 10;
    private static final int FULL_BRIGHTNESS = 255;
    // The screen flashed at full brightness on this frame, so the menu stops short.
    // Keep in step with the slider's max in grid.html.
    private static final int MAX_BRIGHTNESS = 200;

    private WebView web;
    private View blackCover;
    private boolean screenOff;
    private int quietFromHour = NIGHT_FROM_HOUR;
    private int quietUntilHour = NIGHT_UNTIL_HOUR;
    private View backButton;

    private final Handler handler = new Handler();
    private final Runnable nightCheck = new Runnable() {
        @Override
        public void run() {
            applyScreen();
            handler.postDelayed(this, NIGHT_CHECK_MS);
        }
    };
    // The frame has no navigation bar, so there is no Home button to leave
    // settings with. A button floats over those screens, and the dashboard also
    // brings itself back after a while.
    private final Runnable leaveSettings = new Runnable() {
        @Override
        public void run() {
            comeBack();
        }
    };

    private long startedAt;
    private boolean awaitingWifi;
    // If no Wi-Fi is joined soon after start-up, opens Android's settings, and
    // returns to the dashboard once it is.
    private final Runnable startupWifiCheck = new Runnable() {
        @Override
        public void run() {
            if (wifiConnected()) {
                if (awaitingWifi) {
                    handler.postDelayed(leaveSettings, WIFI_JOINED_PAUSE_MS);
                }
                return;
            }
            if (!awaitingWifi && SystemClock.elapsedRealtime() - startedAt >= STARTUP_WIFI_WAIT_MS) {
                awaitingWifi = true;
                visit(Settings.ACTION_SETTINGS);
            }
            handler.postDelayed(this, STARTUP_WIFI_CHECK_MS);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(0xFFFFFFFF);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        // Local storage holds the last good grid for when Wi-Fi is down.
        settings.setDomStorageEnabled(true);
        // Honour the page's fixed 800px viewport and scale it to the screen width.
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);

        // The page asks FrameBridge to fetch the grid and the weather; each answer
        // is handed back to the page.
        web.addJavascriptInterface(new GridFetcher(this, new GridFetcher.Callback() {
            @Override
            public void onResult(String pageFunction, int status, String body) {
                final String script = "window." + pageFunction + " && window." + pageFunction + "(" + status + ","
                        + JSONObject.quote(body) + ")";
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        web.evaluateJavascript(script, null);
                    }
                });
            }
        }), "FrameBridge");

        // The buttons in the page's menu. These are called off the UI thread.
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public int getBrightness() {
                int chosen = chosenBrightness();
                return chosen > 0 ? chosen : Settings.System.getInt(
                        getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, MAX_BRIGHTNESS);
            }

            @JavascriptInterface
            public void setBrightness(int value) {
                int clamped = Math.max(MIN_BRIGHTNESS, Math.min(MAX_BRIGHTNESS, value));
                getPreferences(MODE_PRIVATE).edit().putInt(BRIGHTNESS, clamped).apply();
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        applyScreen();
                    }
                });
            }

            @JavascriptInterface
            public void setQuietHours(final int from, final int until) {
                if (from < 0 || from > 23 || until < 0 || until > 23) {
                    return;
                }
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        quietFromHour = from;
                        quietUntilHour = until;
                        applyScreen();
                    }
                });
            }

            /** Black until the screen is tapped. An app cannot power the frame off. */
            @JavascriptInterface
            public void screenOff() {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        screenOff = true;
                        applyScreen();
                    }
                });
            }

            @JavascriptInterface
            public void openWifi() {
                visit(Settings.ACTION_WIFI_SETTINGS, WIFI_TIMEOUT_MS);
            }

            @JavascriptInterface
            public void openSettings() {
                visit(Settings.ACTION_SETTINGS, SETTINGS_TIMEOUT_MS);
            }
        }, "FrameControls");

        blackCover = new View(this);
        blackCover.setBackgroundColor(0xFF000000);
        // Takes every touch, so nothing underneath can be tapped while black.
        blackCover.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View view) {
                screenOff = false;
                applyScreen();
            }
        });

        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        root.addView(blackCover);
        setContentView(root);
        web.loadUrl("file:///android_asset/grid.html");

        startedAt = SystemClock.elapsedRealtime();
        startupWifiCheck.run();
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.removeCallbacks(leaveSettings);
        if (awaitingWifi) {
            // Back from the settings, so do not open them again.
            awaitingWifi = false;
            handler.removeCallbacks(startupWifiCheck);
        }
        hideBackButton();
        nightCheck.run();
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(nightCheck);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(startupWifiCheck);
        hideBackButton();
        super.onDestroy();
    }

    /** There is nowhere to go back to from the home screen. */
    @Override
    public void onBackPressed() {
    }

    private void visit(String settingsScreen, long timeoutMs) {
        // Someone is already in charge of the settings.
        handler.removeCallbacks(startupWifiCheck);
        visit(settingsScreen);
        handler.postDelayed(leaveSettings, timeoutMs);
    }

    private void visit(String settingsScreen) {
        startActivity(new Intent(settingsScreen));
        // The page calls this off the UI thread.
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                showBackButton();
            }
        });
    }

    private boolean wifiConnected() {
        NetworkInfo wifi = ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE))
                .getNetworkInfo(ConnectivityManager.TYPE_WIFI);
        return wifi != null && wifi.isConnected();
    }

    private void comeBack() {
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    // The application's window manager, not the activity's, whose windows are
    // hidden along with it.
    private WindowManager overlays() {
        return (WindowManager) getApplicationContext().getSystemService(WINDOW_SERVICE);
    }

    /** Needs "draw over other apps", granted once over ADB. Without it, no button. */
    private void showBackButton() {
        if (backButton != null || !Settings.canDrawOverlays(this)) {
            return;
        }
        TextView button = new TextView(this);
        button.setText("\u2190  Back to Family Frame");
        button.setTextSize(24);
        button.setTextColor(0xFFFFFFFF);
        button.setPadding(40, 22, 40, 22);
        GradientDrawable pill = new GradientDrawable();
        pill.setColor(0xFF16181D);
        pill.setCornerRadius(100);
        button.setBackground(pill);
        button.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View view) {
                comeBack();
            }
        });

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_PHONE,
                // Leaves typing and other touches to the screen underneath.
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        params.y = 24;
        overlays().addView(button, params);
        backButton = button;
    }

    private void hideBackButton() {
        if (backButton != null) {
            overlays().removeViewImmediate(backButton);
            backButton = null;
        }
    }

    /** The brightness chosen in the menu, or 0 if none has been. */
    private int chosenBrightness() {
        return Math.min(MAX_BRIGHTNESS, getPreferences(MODE_PRIVATE).getInt(BRIGHTNESS, 0));
    }

    private void applyScreen() {
        Calendar now = Calendar.getInstance();
        int hour = now.get(Calendar.HOUR_OF_DAY);
        // An unset clock reads 1am, which must not black out the way to the Wi-Fi settings.
        boolean inQuietHours = quietFromHour <= quietUntilHour
                ? hour >= quietFromHour && hour < quietUntilHour
                : hour >= quietFromHour || hour < quietUntilHour;
        boolean night = now.get(Calendar.YEAR) >= CLOCK_SET_FROM_YEAR && inQuietHours;
        boolean black = screenOff || night;
        blackCover.setVisibility(black ? View.VISIBLE : View.GONE);

        float brightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        if (black) {
            brightness = 0f;
        } else if (chosenBrightness() > 0) {
            brightness = chosenBrightness() / (float) FULL_BRIGHTNESS;
        }
        WindowManager.LayoutParams params = getWindow().getAttributes();
        if (params.screenBrightness != brightness) {
            params.screenBrightness = brightness;
            getWindow().setAttributes(params);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    private void hideSystemBars() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
}
