package org.browserharbor.demo;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Log;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * A small app to try BrowserHarbor with. Everything that happens is also written to the log,
 * so a test can check the phone without reading the picture.
 */
public class MainActivity extends Activity {
    private static final String TAG = "DemoHarbour";
    private LinearLayout page;
    private TextView link;
    private int clicks;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setFitsSystemWindows(true);
        page.setBackgroundColor(Color.WHITE);

        TextView title = new TextView(this);
        title.setText("Demo harbour");
        title.setTextSize(28);
        title.setTextColor(Color.rgb(20, 48, 59));
        page.addView(title);
        link = new TextView(this);
        link.setText("No link opened yet");
        page.addView(link);

        Button count = button("count", "Clicked 0 times");
        count.setOnClickListener(v -> {
            clicks++;
            count.setText("Clicked " + clicks + " times");
            page.setBackgroundColor(clicks % 2 == 1 ? Color.rgb(31, 95, 168) : Color.WHITE);
            Log.i(TAG, "clicked " + clicks);
        });
        EditText name = new EditText(this);
        name.setHint("Name");
        name.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        name.setOnFocusChangeListener((view, focused) -> { if (focused) Log.i(TAG, "name focused"); });
        name.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int before, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int after) { }
            @Override public void afterTextChanged(Editable text) { Log.i(TAG, "typed " + text); }
        });
        add("name", name);
        button("error", "Write an error").setOnClickListener(v -> Log.e(TAG, "The crane is stuck", new IllegalStateException("too heavy")));
        button("location", "Show location").setOnClickListener(v -> showLocation());
        button("crash", "Crash").setOnClickListener(v -> { throw new IllegalStateException("The harbour is on fire"); });
        setContentView(page);

        Log.i(TAG, "started");
        open(getIntent());
    }

    private Button button(String id, String text) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        add(id, button);
        return button;
    }

    private void add(String id, View view) {
        view.setTag(id);
        page.addView(view);
    }

    /** Writes where each control is, so a test knows where to tap on any screen size. */
    private void reportPlaces() {
        View screen = getWindow().getDecorView();
        StringBuilder places = new StringBuilder(String.format(Locale.ROOT, "places %d,%d", screen.getWidth(), screen.getHeight()));
        for (int i = 0; i < page.getChildCount(); i++) {
            View view = page.getChildAt(i);
            if (view.getTag() == null) continue;
            int[] at = new int[2];
            view.getLocationOnScreen(at);
            places.append(String.format(Locale.ROOT, " %s=%d,%d", view.getTag(), at[0] + view.getWidth() / 2, at[1] + view.getHeight() / 2));
        }
        Log.i(TAG, places.toString());
    }

    /** Before this moment the screen would ignore a tap. */
    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) page.post(this::reportPlaces);
    }

    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        Log.i(TAG, now.orientation == Configuration.ORIENTATION_LANDSCAPE ? "landscape" : "portrait");
        page.postDelayed(this::reportPlaces, 300);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        open(intent);
    }

    private void open(Intent intent) {
        Uri uri = intent.getData();
        if (uri == null) return;
        link.setText("Opened " + uri);
        Log.i(TAG, "link " + uri);
        String address = "fetch".equals(uri.getHost()) ? uri.getQueryParameter("url") : null;
        if (address != null) new Thread(() -> fetch(address)).start();
    }

    /** harbour://fetch?url=... downloads the address and reports how long it took. */
    private void fetch(String address) {
        long start = System.nanoTime();
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(20000);
            connection.setUseCaches(false);
            int size = 0;
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) > 0; ) size += n;
            }
            Log.i(TAG, "fetched " + size + " bytes in " + (System.nanoTime() - start) / 1_000_000 + " ms");
        } catch (Exception error) {
            Log.w(TAG, "fetch failed: " + error.getClass().getSimpleName());
        }
    }

    private void showLocation() {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
            return;
        }
        LocationListener listener = place -> {
            String text = String.format(Locale.ROOT, "location %.3f,%.3f", place.getLatitude(), place.getLongitude());
            link.setText(text);
            Log.i(TAG, text);
        };
        getSystemService(LocationManager.class).requestLocationUpdates(LocationManager.GPS_PROVIDER, 500, 0, listener);
        Log.i(TAG, "waiting for location");
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        super.onRequestPermissionsResult(request, names, results);
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) showLocation();
    }
}
