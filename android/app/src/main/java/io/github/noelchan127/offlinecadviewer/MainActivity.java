/*
 * Partscope (formerly Offline CAD Viewer) — Android app shell.
 * Copyright (C) 2026 Noel Chan. GNU GPL v3 or later; see LICENSE.
 *
 * Shows the viewer page (bundled in assets) in a WebView, and adds what a browser page cannot do on its own:
 * opening files from other apps ("Open with" / "Share"), saving and sharing screenshots, full screen and
 * matching the system bars to the app's light/dark theme. The app has no INTERNET permission.
 */
package io.github.noelchan127.offlinecadviewer;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;
import androidx.core.content.IntentCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends ComponentActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/assets/index.html";
    private static final int REQ_OPEN = 1;
    private static final int REQ_SAVE = 2;

    private WebView web;
    private FrameLayout root;
    private WebViewAssetLoader loader;
    private ValueCallback<Uri[]> fileCallback;
    private volatile byte[] pendingSave;
    private volatile boolean fullscreen = false;
    private int openSeq = 0;
    // Kept while the screen is rebuilt after the viewer's process ended (see onRenderProcessGone).
    private static String restartNotice;
    private static int quickFailures = 0;
    private long startedAt;
    private final Map<String, Uri> openedFiles = new ConcurrentHashMap<>();
    private final List<JSONObject> openQueue = new ArrayList<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        startedAt = SystemClock.elapsedRealtime();
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

        // Edge-to-edge (required when targeting Android 15+): the page sits inside the system bars,
        // and the root view's padding keeps it clear of them; its colour fills the bar areas.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        // Back: let the page close dialogs, menus and panels first; otherwise leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web == null) return; // restarting
                web.evaluateJavascript("window.__ocvBack ? window.__ocvBack() : ''", value -> {
                    if (!"\"1\"".equals(value)) {
                        setEnabled(false);
                        getOnBackPressedDispatcher().onBackPressed();
                        setEnabled(true);
                    }
                });
            }
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .addPathHandler("/opened/", this::serveOpenedFile)
                .build();

        web.setWebViewClient(new WebViewClientCompat() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getHost())) {
                    WebResourceResponse r = loader.shouldInterceptRequest(u);
                    if (r != null) return r;
                }
                if ("blob".equals(u.getScheme()) || "data".equals(u.getScheme())) return null;
                // Anything else would be the network, or is not part of the app: refuse it.
                return new WebResourceResponse("text/plain", "utf-8", 403, "Offline", null, new ByteArrayInputStream(new byte[0]));
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                if ("https".equals(u.getScheme())) openExternal(u); // e.g. the project link in About
                return true;
            }

            // The page runs in its own process, which Android ends when memory runs out (e.g. a huge model).
            // Without this the whole app closes. Start again with an empty viewer, not with the same file.
            @RequiresApi(Build.VERSION_CODES.O)
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view != web) return true;
                root.removeView(web);
                web.destroy();
                web = null;
                if (isFinishing() || isDestroyed()) return true;
                // Three times in a row within seconds of starting: it can't run on this phone now, so stop trying.
                quickFailures = SystemClock.elapsedRealtime() - startedAt < 10000 ? quickFailures + 1 : 0;
                if (quickFailures >= 3) {
                    quickFailures = 0;
                    Toast.makeText(MainActivity.this, "The viewer keeps stopping. Try updating Android System WebView.", Toast.LENGTH_LONG).show();
                    finish();
                    return true;
                }
                restartNotice = detail.didCrash() ? "The viewer stopped unexpectedly and was restarted"
                        : "Android stopped the viewer to free memory, so it was restarted";
                setIntent(new Intent(Intent.ACTION_MAIN));
                recreate();
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*"); // CAD extensions have no reliable MIME type on Android, so show every file
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(Intent.createChooser(i, "Open 3D file"), REQ_OPEN);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "OcvAndroid");
        handleIntent(getIntent());
        web.loadUrl(START_URL);
    }

    // Shown once the app is on screen: the viewer's process often ends while another app is in front.
    @Override
    protected void onResume() {
        super.onResume();
        if (restartNotice != null && web != null) {
            Toast.makeText(this, restartNotice, Toast.LENGTH_LONG).show();
            restartNotice = null;
        }
    }

    // ------------------------------------------------------------------ files from other apps
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (handleIntent(intent) && web != null) web.evaluateJavascript("window.__ocvHostEvent && window.__ocvHostEvent('open')", null);
    }

    private boolean handleIntent(Intent intent) {
        if (intent == null || intent.getAction() == null) return false;
        List<Uri> uris = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri u = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (list != null) uris.addAll(list);
        }
        return queueFiles(uris);
    }

    private boolean queueFiles(List<Uri> uris) {
        if (uris.isEmpty()) return false;
        synchronized (openQueue) {
            for (Uri u : uris) {
                String id = String.valueOf(++openSeq);
                openedFiles.put(id, u);
                try {
                    JSONObject o = new JSONObject();
                    o.put("name", displayName(u));
                    o.put("url", "https://" + HOST + "/opened/" + id);
                    openQueue.add(o);
                } catch (Exception ignored) { }
            }
        }
        return true;
    }

    private WebResourceResponse serveOpenedFile(String path) {
        Uri u = openedFiles.remove(path);
        if (u == null) return null;
        try {
            InputStream in = getContentResolver().openInputStream(u);
            if (in == null) throw new java.io.FileNotFoundException();
            return new WebResourceResponse("application/octet-stream", null, in);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    private String displayName(Uri u) {
        String name = null;
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) { }
        if (name == null) name = u.getLastPathSegment();
        return name == null ? "model" : name;
    }

    // ------------------------------------------------------------------ activity results
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_OPEN) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    result = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) result[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            if (fileCallback != null) {
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            } else if (result != null && queueFiles(Arrays.asList(result)) && web != null) {
                // The viewer was restarted while the file list was open: hand the chosen files to the new one.
                web.evaluateJavascript("window.__ocvHostEvent && window.__ocvHostEvent('open')", null);
            }
        } else if (requestCode == REQ_SAVE) {
            byte[] bytes = pendingSave;
            pendingSave = null;
            if (resultCode != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
            try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                out.write(bytes);
                toast("Screenshot saved");
            } catch (Exception e) {
                toast("Could not save: " + e.getMessage());
            }
        }
    }

    @Override
    protected void onDestroy() {
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }

    // ------------------------------------------------------------------ helpers
    private void openExternal(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { }
    }

    private void toast(String msg) {
        runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    private WindowInsetsControllerCompat insets() {
        return WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
    }

    private static String safeName(String name) {
        String n = name == null ? "image" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
        return n.isEmpty() ? "image" : n;
    }

    // ------------------------------------------------------------------ bridge used by the page (window.OcvAndroid)
    private class Bridge {
        @JavascriptInterface
        public String takeOpenedFiles() {
            synchronized (openQueue) {
                JSONArray a = new JSONArray();
                for (JSONObject o : openQueue) a.put(o);
                openQueue.clear();
                return a.toString();
            }
        }

        @JavascriptInterface
        public void saveFile(String base64, String name, String mime) {
            try {
                pendingSave = Base64.decode(base64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                toast("Could not save: the image data was invalid");
                return;
            }
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime == null || mime.isEmpty() ? "image/png" : mime);
                i.putExtra(Intent.EXTRA_TITLE, safeName(name));
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (ActivityNotFoundException e) {
                    pendingSave = null;
                    toast("No app is available to save files");
                }
            });
        }

        @JavascriptInterface
        public void shareFile(String base64, String name, String mime) {
            try {
                File dir = new File(getCacheDir(), "shared");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("no cache folder");
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
                    f.delete();
                File f = new File(dir, safeName(name));
                try (FileOutputStream out = new FileOutputStream(f)) { out.write(Base64.decode(base64, Base64.DEFAULT)); }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", f);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime == null || mime.isEmpty() ? "image/png" : mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> startActivity(Intent.createChooser(send, "Share image")));
            } catch (Exception e) {
                toast("Could not share: " + e.getMessage());
            }
        }

        /** Short tap feedback for button presses; respects the phone's touch-feedback setting. */
        @JavascriptInterface
        public void haptic() {
            runOnUiThread(() -> { if (web != null) web.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP); });
        }

        @JavascriptInterface
        public boolean isFullscreen() {
            return fullscreen;
        }

        @JavascriptInterface
        public void setFullscreen(boolean on) {
            runOnUiThread(() -> {
                fullscreen = on;
                WindowInsetsControllerCompat c = insets();
                if (on) {
                    c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    c.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    c.show(WindowInsetsCompat.Type.systemBars());
                }
                if (web != null) web.evaluateJavascript("window.__ocvHostEvent && window.__ocvHostEvent('fullscreen', " + on + ")", null);
            });
        }

        @JavascriptInterface
        public void setBarsDark(boolean dark, String color) {
            runOnUiThread(() -> {
                try {
                    root.setBackgroundColor(Color.parseColor(color == null ? "" : color.trim()));
                } catch (Exception ignored) { }
                WindowInsetsControllerCompat c = insets();
                c.setAppearanceLightStatusBars(!dark);
                c.setAppearanceLightNavigationBars(!dark);
            });
        }
    }
}
