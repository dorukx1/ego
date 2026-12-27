package com.ankaraulasim.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.content.res.Configuration;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.AlarmClock;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends AppCompatActivity {

    private static final int REQ_LOCATION = 1001;
    private static final int REQ_NOTIF = 1002;
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_URL = "https://" + APP_HOST + "/assets/www/index.html";

    private static final String CHANNEL_LIVE = "au_live_channel";
    private static final String CHANNEL_ALARM = "au_alarm_channel";
    private static final int NOTIF_ID_LIVE = 4001;
    private static final int NOTIF_ID_ALARM = 4002;
    private static final String ACTION_SILENCE_ALARM = "com.ankaraulasim.app.ACTION_SILENCE_ALARM";
    private static final String ACTION_STOP_LIVE_TRACK = "com.ankaraulasim.app.ACTION_STOP_LIVE_TRACK";

    private FrameLayout rootContainer;
    private WebView webView;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private ValueCallback<Uri[]> pendingFileCallback;
    private String pendingSaveContent;
    private boolean keepScreenOnActive = false;
    private long lastBackPressMs = 0L;
    private BroadcastReceiver silenceReceiver;
    private String pendingOpenStopCode = null;
    private boolean pageLoaded = false;
    private final Map<String, byte[]> videoAssetCache = new ConcurrentHashMap<>();

    private ActivityResultLauncher<Intent> fileChooserLauncher;
    private ActivityResultLauncher<Intent> createDocLauncher;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        configureSystemBarTransparency();

        fileChooserLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (pendingFileCallback == null) return;
                    Uri[] uris = WebChromeClient.FileChooserParams.parseResult(
                            result.getResultCode(), result.getData());
                    pendingFileCallback.onReceiveValue(uris);
                    pendingFileCallback = null;
                }
        );

        createDocLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    String content = pendingSaveContent;
                    pendingSaveContent = null;
                    if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) return;
                    Uri uri = result.getData().getData();
                    if (uri == null || content == null) return;
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out != null) {
                            out.write(content.getBytes(StandardCharsets.UTF_8));
                            out.flush();
                            Toast.makeText(this, "Dosya kaydedildi ✓", Toast.LENGTH_SHORT).show();
                        }
                    } catch (Exception e) {
                        Toast.makeText(this, "Dosya kaydedilemedi.", Toast.LENGTH_SHORT).show();
                    }
                }
        );

        rootContainer = new FrameLayout(this);
        rootContainer.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        webView.setVerticalScrollBarEnabled(true);
        webView.setScrollbarFadingEnabled(true);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);

        rootContainer.addView(webView);
        setContentView(rootContainer);

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottomInset = Math.max(bars.bottom, ime.bottom);
            v.setPadding(bars.left, bars.top, bars.right, bottomInset);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(rootContainer);

        boolean isNight = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        applySystemBarStyle(isNight ? "#090D16" : "#F4F6F9", !isNight);

        createNotificationChannels();
        registerSilenceReceiver();

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        int tz = settings.getTextZoom();
        settings.setTextZoom(Math.max(95, Math.min(115, tz)));
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        updateWebViewCacheMode();

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String path = uri.getPath();
                if (APP_HOST.equals(uri.getHost()) && path != null
                        && path.startsWith("/assets/www/media/video/")
                        && path.endsWith(".mp4")) {
                    WebResourceResponse videoResp = serveAssetVideoWithRange(request);
                    if (videoResp != null) {
                        return videoResp;
                    }
                }
                return assetLoader.shouldInterceptRequest(uri);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                String host = uri.getHost() == null ? "" : uri.getHost();
                if (APP_HOST.equals(host)) {
                    return false;
                }
                if ("intent".equals(scheme)) {
                    handleIntentUrl(uri.toString());
                    return true;
                }
                openExternal(uri);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
                flushPendingOpenStopCode();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                } else {
                    if (pendingGeoCallback != null) {
                        pendingGeoCallback.invoke(pendingGeoOrigin, false, false);
                    }
                    pendingGeoOrigin = origin;
                    pendingGeoCallback = callback;
                    ActivityCompat.requestPermissions(MainActivity.this,
                            new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION},
                            REQ_LOCATION);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                    pendingFileCallback = null;
                }
                pendingFileCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    fileChooserLauncher.launch(intent);
                    return true;
                } catch (ActivityNotFoundException | SecurityException e) {
                    pendingFileCallback = null;
                    Toast.makeText(MainActivity.this, "Dosya seçici açılamadı.", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView == null) {
                    finish();
                    return;
                }
                webView.evaluateJavascript(
                        "window.__auHandleAndroidBack ? window.__auHandleAndroidBack() : 'exit'",
                        val -> {
                            if ("\"handled\"".equals(val)) {
                                lastBackPressMs = 0L;
                                return;
                            }
                            if ("\"background\"".equals(val)) {
                                Toast.makeText(MainActivity.this,
                                        "Aktif alarm arka planda çalışmaya devam ediyor.",
                                        Toast.LENGTH_SHORT).show();
                                moveTaskToBack(true);
                                return;
                            }
                            if (val == null || "null".equals(val)) {
                                if (webView.canGoBack()) {
                                    webView.goBack();
                                    return;
                                }
                            }
                            long now = SystemClock.elapsedRealtime();
                            if (now - lastBackPressMs < 2000L) {
                                finish();
                            } else {
                                lastBackPressMs = now;
                                Toast.makeText(MainActivity.this,
                                        "Çıkmak için tekrar geri basın.",
                                        Toast.LENGTH_SHORT).show();
                            }
                        }
                );
            }
        });

        captureOpenStopIntent(getIntent());
        webView.loadUrl(APP_URL);
    }

    @SuppressWarnings("deprecation")
    private void configureSystemBarTransparency() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getWindow().setNavigationBarColor(Color.TRANSPARENT);
            } else {
                getWindow().setNavigationBarColor(Color.parseColor("#0B1120"));
            }
        }
    }

    private void applySystemBarStyle(String bgHex, boolean isLightTheme) {
        int fallback = isLightTheme ? Color.parseColor("#EDF2F9") : Color.parseColor("#0B1120");
        int bgColor = fallback;
        if (bgHex != null && !bgHex.trim().isEmpty()) {
            try {
                bgColor = Color.parseColor(bgHex.trim());
            } catch (IllegalArgumentException ignored) {
                bgColor = fallback;
            }
        }
        if (rootContainer != null) rootContainer.setBackgroundColor(bgColor);
        if (webView != null) webView.setBackgroundColor(bgColor);

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
                getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(isLightTheme);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                controller.setAppearanceLightNavigationBars(isLightTheme);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private boolean isNetworkAvailable() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Network nw = cm.getActiveNetwork();
            if (nw == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(nw);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        }
        NetworkInfo info = cm.getActiveNetworkInfo();
        return info != null && info.isConnected();
    }

    private void updateWebViewCacheMode() {
        if (webView == null) return;
        webView.getSettings().setCacheMode(isNetworkAvailable()
                ? WebSettings.LOAD_DEFAULT
                : WebSettings.LOAD_CACHE_ELSE_NETWORK);
    }

    private byte[] loadVideoAssetBytes(String assetPath) throws IOException {
        byte[] cached = videoAssetCache.get(assetPath);
        if (cached != null) return cached;
        try (InputStream in = getAssets().open(assetPath);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            byte[] bytes = out.toByteArray();
            if (bytes.length > 0) {
                videoAssetCache.put(assetPath, bytes);
            }
            return bytes;
        }
    }

    private WebResourceResponse serveAssetVideoWithRange(WebResourceRequest request) {
        Uri uri = request.getUrl();
        String path = uri.getPath();
        if (path == null || path.contains("..") || !path.startsWith("/assets/")) {
            return null;
        }
        String assetPath = path.substring("/assets/".length());
        try {
            byte[] data = loadVideoAssetBytes(assetPath);
            if (data == null || data.length == 0) {
                return null;
            }
            long total = data.length;

            String rangeHeader = null;
            Map<String, String> reqHeaders = request.getRequestHeaders();
            if (reqHeaders != null) {
                for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                    if (entry.getKey() != null && "range".equalsIgnoreCase(entry.getKey())) {
                        rangeHeader = entry.getValue();
                        break;
                    }
                }
            }

            long start = 0L;
            long end = total - 1L;
            boolean isPartial = false;
            if (rangeHeader != null && rangeHeader.toLowerCase().startsWith("bytes=")) {
                String spec = rangeHeader.substring(6).trim();
                int comma = spec.indexOf(',');
                if (comma >= 0) spec = spec.substring(0, comma).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String sPart = spec.substring(0, dash).trim();
                    String ePart = spec.substring(dash + 1).trim();
                    try {
                        if (sPart.isEmpty() && !ePart.isEmpty()) {
                            long suffix = Long.parseLong(ePart);
                            start = Math.max(0L, total - suffix);
                        } else if (!sPart.isEmpty()) {
                            start = Long.parseLong(sPart);
                            if (!ePart.isEmpty()) {
                                end = Math.min(total - 1L, Long.parseLong(ePart));
                            }
                        }
                        if (start < 0L || start >= total || end < start || start > Integer.MAX_VALUE) {
                            Map<String, String> errHeaders = new HashMap<>();
                            errHeaders.put("Content-Range", "bytes */" + total);
                            errHeaders.put("Accept-Ranges", "bytes");
                            errHeaders.put("Cache-Control", "no-store");
                            return new WebResourceResponse("text/plain", "UTF-8", 416,
                                    "Range Not Satisfiable", errHeaders, null);
                        }
                        isPartial = true;
                    } catch (NumberFormatException ignored) {
                        start = 0L;
                        end = total - 1L;
                        isPartial = false;
                    }
                }
            }

            int contentLength = (int) ((end - start) + 1L);
            ByteArrayInputStream stream = new ByteArrayInputStream(data, (int) start, contentLength);

            Map<String, String> respHeaders = new HashMap<>();
            respHeaders.put("Accept-Ranges", "bytes");
            respHeaders.put("Content-Length", String.valueOf(contentLength));
            respHeaders.put("Cache-Control", "public, max-age=31536000, immutable");
            if (isPartial) {
                respHeaders.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
                return new WebResourceResponse("video/mp4", null, 206, "Partial Content", respHeaders, stream);
            }
            return new WebResourceResponse("video/mp4", null, 200, "OK", respHeaders, stream);
        } catch (IOException ignored) {
            return null;
        }
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isNotifGrantedInternal() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return NotificationManagerCompat.from(this).areNotificationsEnabled();
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel live = new NotificationChannel(
                CHANNEL_LIVE, "Canlı Takip", NotificationManager.IMPORTANCE_LOW);
        live.setDescription("Aktif otobüs veya tren geri sayımı");
        live.enableVibration(false);
        live.setSound(null, null);
        nm.createNotificationChannel(live);

        NotificationChannel alarm = new NotificationChannel(
                CHANNEL_ALARM, "Acil Ulaşım Alarmı", NotificationManager.IMPORTANCE_HIGH);
        alarm.setDescription("Yaklaşma ve iniş alarmları");
        alarm.enableVibration(true);
        alarm.setVibrationPattern(new long[]{0, 500, 180, 500, 180, 650});
        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmSound == null) {
            alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        if (alarmSound != null) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            alarm.setSound(alarmSound, attrs);
        }
        nm.createNotificationChannel(alarm);
    }

    private void registerSilenceReceiver() {
        silenceReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent != null ? intent.getAction() : "";
                if (ACTION_STOP_LIVE_TRACK.equals(action)) {
                    LiveTrackService.stop(MainActivity.this);
                    if (webView != null) {
                        webView.post(() -> webView.evaluateJavascript(
                                "window.__auStopLiveTrack && window.__auStopLiveTrack()", null));
                    }
                    return;
                }
                cancelNotificationsInternal();
                cancelVibrationInternal();
                if (webView != null) {
                    webView.post(() -> webView.evaluateJavascript(
                            "window.__auSilenceAlarm && window.__auSilenceAlarm()", null));
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_SILENCE_ALARM);
        filter.addAction(ACTION_STOP_LIVE_TRACK);
        ContextCompat.registerReceiver(
                this,
                silenceReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    private void showNotificationInternal(String title, String body, boolean urgent) {
        if (!isNotifGrantedInternal()) return;
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(this, urgent ? 2 : 1, openIntent, piFlags);

        String channelId = urgent ? CHANNEL_ALARM : CHANNEL_LIVE;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title == null ? "Kours" : title)
                .setContentText(body == null ? "" : body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body == null ? "" : body))
                .setContentIntent(contentPi)
                .setOnlyAlertOnce(!urgent)
                .setOngoing(false)
                .setAutoCancel(true)
                .setPriority(urgent ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_LOW)
                .setCategory(urgent ? NotificationCompat.CATEGORY_ALARM : NotificationCompat.CATEGORY_STATUS);

        if (urgent) {
            Intent silenceIntent = new Intent(ACTION_SILENCE_ALARM).setPackage(getPackageName());
            PendingIntent silencePi = PendingIntent.getBroadcast(this, 3, silenceIntent, piFlags);
            builder.addAction(android.R.drawable.ic_lock_silent_mode, "🔇 Alarmı Sustur", silencePi);
            builder.setVibrate(new long[]{0, 500, 180, 500, 180, 650});
        }

        try {
            NotificationManagerCompat.from(this).notify(urgent ? NOTIF_ID_ALARM : NOTIF_ID_LIVE, builder.build());
        } catch (SecurityException ignored) {
        }
    }

    private void cancelNotificationsInternal() {
        NotificationManagerCompat nm = NotificationManagerCompat.from(this);
        nm.cancel(NOTIF_ID_LIVE);
        nm.cancel(NOTIF_ID_ALARM);
    }

    private void showLiveTrackNotificationInternal(String title, String body, String stopCode) {
        if (!isNotifGrantedInternal()) return;
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (stopCode != null && !stopCode.trim().isEmpty()) {
            openIntent.putExtra("open_stop_code", stopCode.trim());
        }
        PendingIntent contentPi = PendingIntent.getActivity(this, 41, openIntent, piFlags);

        Intent stopIntent = new Intent(ACTION_STOP_LIVE_TRACK).setPackage(getPackageName());
        PendingIntent stopPi = PendingIntent.getBroadcast(this, 42, stopIntent, piFlags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_LIVE)
                .setSmallIcon(android.R.drawable.ic_menu_directions)
                .setContentTitle(title == null ? "Kours Canlı Takip" : title)
                .setContentText(body == null ? "" : body)
                .setContentIntent(contentPi)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .setAutoCancel(false)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Durdur", stopPi);

        try {
            NotificationManagerCompat.from(this).notify(NOTIF_ID_LIVE, builder.build());
        } catch (SecurityException ignored) {
        }
    }

    private Vibrator getVibrator() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm != null ? vm.getDefaultVibrator() : null;
        }
        return (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
    }

    @SuppressWarnings("deprecation")
    private void vibratePatternInternal(String csv) {
        Vibrator vibrator = getVibrator();
        if (vibrator == null || !vibrator.hasVibrator()) return;
        List<Long> parsed = new ArrayList<>();
        if (csv != null) {
            for (String part : csv.split(",")) {
                try {
                    long val = Long.parseLong(part.trim());
                    if (val >= 0L) parsed.add(Math.min(val, 5000L));
                } catch (NumberFormatException ignored) {
                }
            }
        }
        long[] pattern;
        if (parsed.isEmpty()) {
            pattern = new long[]{0, 500, 180, 500, 180, 650};
        } else {
            pattern = new long[parsed.size()];
            for (int i = 0; i < parsed.size(); i++) pattern[i] = parsed.get(i);
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
            } else {
                vibrator.vibrate(pattern, -1);
            }
        } catch (SecurityException ignored) {
        }
    }

    private void cancelVibrationInternal() {
        Vibrator vibrator = getVibrator();
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
        }
    }

    private void handleIntentUrl(String rawUrl) {
        try {
            Intent intent = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
            try {
                startActivity(intent);
            } catch (ActivityNotFoundException e) {
                String fallback = intent.getStringExtra("browser_fallback_url");
                if (fallback != null && !fallback.isEmpty()) {
                    openExternal(Uri.parse(fallback));
                } else {
                    Toast.makeText(this, "Uygulama bulunamadı.", Toast.LENGTH_SHORT).show();
                }
            }
        } catch (URISyntaxException e) {
            Toast.makeText(this, "Bağlantı açılamadı.", Toast.LENGTH_SHORT).show();
        }
    }

    private void openExternal(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Bağlantı açılamadı.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureOpenStopIntent(intent);
        flushPendingOpenStopCode();
    }

    private void captureOpenStopIntent(Intent intent) {
        if (intent == null) return;
        String code = intent.getStringExtra("open_stop_code");
        if (code != null) {
            String digits = code.replaceAll("\\D", "");
            if (!digits.isEmpty()) {
                pendingOpenStopCode = digits;
            }
            intent.removeExtra("open_stop_code");
        }
    }

    private void flushPendingOpenStopCode() {
        if (!pageLoaded || webView == null || pendingOpenStopCode == null || pendingOpenStopCode.isEmpty()) {
            return;
        }
        final String code = pendingOpenStopCode;
        pendingOpenStopCode = null;
        webView.postDelayed(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.__auOpenStopFromIntent && window.__auOpenStopFromIntent('" + code + "')",
                        null);
            }
        }, 120);
    }

    @Override
    protected void onResume() {
        super.onResume();
        updateWebViewCacheMode();
        BusWidgetProvider.refreshAllWidgets(this);
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
            flushPendingOpenStopCode();
            if (pageLoaded) {
                webView.postDelayed(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript("window.syncActiveSceneVideos && window.syncActiveSceneVideos()", null);
                    }
                }, 150);
            }
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null && !keepScreenOnActive) {
            webView.onPause();
        }
    }

    @Override
    protected void onDestroy() {
        if (silenceReceiver != null) {
            try {
                unregisterReceiver(silenceReceiver);
            } catch (IllegalArgumentException ignored) {
            }
            silenceReceiver = null;
        }
        if (pendingGeoCallback != null) {
            pendingGeoCallback.invoke(pendingGeoOrigin, false, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        }
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = null;
        }
        cancelVibrationInternal();
        if (webView != null) {
            webView.stopLoading();
            webView.removeJavascriptInterface("AndroidBridge");
            if (rootContainer != null) rootContainer.removeView(webView);
            webView.destroy();
            webView = null;
        }
        videoAssetCache.clear();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION && pendingGeoCallback != null) {
            boolean granted = false;
            for (int r : grantResults) {
                if (r == PackageManager.PERMISSION_GRANTED) {
                    granted = true;
                    break;
                }
            }
            pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        } else if (requestCode == REQ_NOTIF && webView != null) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            webView.evaluateJavascript(
                    "window.__auOnNotifPermission && window.__auOnNotifPermission(" + granted + ")", null);
        }
    }

    public class AndroidBridge {
        @JavascriptInterface
        public void setAlarm(int hour, int minute, String message) {
            runOnUiThread(() -> {
                int clampedHour = Math.max(0, Math.min(23, hour));
                int clampedMin = Math.max(0, Math.min(59, minute));
                Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM)
                        .putExtra(AlarmClock.EXTRA_HOUR, clampedHour)
                        .putExtra(AlarmClock.EXTRA_MINUTES, clampedMin)
                        .putExtra(AlarmClock.EXTRA_MESSAGE,
                                (message == null || message.trim().isEmpty()) ? "Kours Alarmı" : message)
                        .putExtra(AlarmClock.EXTRA_SKIP_UI, false);
                try {
                    startActivity(intent);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Saat uygulaması bulunamadı.", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setSystemBarStyle(String bgHex, boolean isLightTheme) {
            runOnUiThread(() -> applySystemBarStyle(bgHex, isLightTheme));
        }

        @JavascriptInterface
        public boolean isNotificationGranted() {
            return isNotifGrantedInternal();
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    if (isNotifGrantedInternal()) {
                        if (webView != null) {
                            webView.evaluateJavascript(
                                    "window.__auOnNotifPermission && window.__auOnNotifPermission(true)", null);
                        }
                    } else {
                        ActivityCompat.requestPermissions(MainActivity.this,
                                new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
                    }
                } else {
                    boolean enabled = NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled();
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__auOnNotifPermission && window.__auOnNotifPermission(" + enabled + ")", null);
                    }
                }
            });
        }

        @JavascriptInterface
        public void showNotification(String title, String body, boolean urgent) {
            runOnUiThread(() -> showNotificationInternal(title, body, urgent));
        }

        @JavascriptInterface
        public void cancelNotification() {
            runOnUiThread(MainActivity.this::cancelNotificationsInternal);
        }

        @JavascriptInterface
        public void setKeepScreenOn(boolean keepOn) {
            runOnUiThread(() -> {
                keepScreenOnActive = keepOn;
                if (keepOn) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void vibratePattern(String csv) {
            runOnUiThread(() -> vibratePatternInternal(csv));
        }

        @JavascriptInterface
        public void cancelVibration() {
            runOnUiThread(MainActivity.this::cancelVibrationInternal);
        }

        @JavascriptInterface
        public void saveFile(String filename, String mimeType, String content) {
            runOnUiThread(() -> {
                pendingSaveContent = content == null ? "" : content;
                String safeName = (filename == null || filename.trim().isEmpty()) ? "ankara_ulasim.txt" : filename.trim();
                String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "text/plain" : mimeType.trim();
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(safeMime)
                        .putExtra(Intent.EXTRA_TITLE, safeName);
                try {
                    createDocLauncher.launch(intent);
                } catch (ActivityNotFoundException e) {
                    pendingSaveContent = null;
                    Toast.makeText(MainActivity.this, "Dosya kaydetme ekranı açılamadı.", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND)
                        .setType("text/plain")
                        .putExtra(Intent.EXTRA_SUBJECT, title == null ? "Kours" : title)
                        .putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
                Intent chooser = Intent.createChooser(send, title == null ? "Paylaş" : title);
                try {
                    startActivity(chooser);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Paylaşım uygulaması bulunamadı.", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void copyToClipboard(String text) {
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("Kours", text == null ? "" : text));
                }
            });
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            if (url == null) return;
            String trimmed = url.trim();
            if (!(trimmed.startsWith("https://") || trimmed.startsWith("http://") || trimmed.startsWith("geo:"))) {
                return;
            }
            runOnUiThread(() -> openExternal(Uri.parse(trimmed)));
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface
        public void haptic(String style) {
            runOnUiThread(() -> {
                Vibrator vibrator = getVibrator();
                if (vibrator == null || !vibrator.hasVibrator()) return;
                boolean medium = "medium".equals(style);
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        vibrator.vibrate(VibrationEffect.createPredefined(
                                medium ? VibrationEffect.EFFECT_CLICK : VibrationEffect.EFFECT_TICK));
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vibrator.vibrate(VibrationEffect.createOneShot(medium ? 18L : 10L, medium ? 110 : 65));
                    } else {
                        vibrator.vibrate(medium ? 18L : 10L);
                    }
                } catch (RuntimeException ignored) {
                }
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName != null ? info.versionName : "5.8";
            } catch (Exception e) {
                return "5.8";
            }
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface
        public int getAppVersionCode() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return (int) info.getLongVersionCode();
                }
                return info.versionCode;
            } catch (Exception e) {
                return 0;
            }
        }

        @JavascriptInterface
        public boolean canInstallUpdates() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                return getPackageManager().canRequestPackageInstalls();
            }
            return true;
        }

        @JavascriptInterface
        public void openInstallPermissionSettings() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    try {
                        startActivity(intent);
                    } catch (ActivityNotFoundException e) {
                        Toast.makeText(MainActivity.this, "Yükleme izni ayarları açılamadı.", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String downloadUrl, String versionName) {
            if (downloadUrl == null) return;
            final String urlStr = downloadUrl.trim();
            if (!(urlStr.startsWith("https://github.com/dorukx1/ego/")
                    || urlStr.startsWith("https://objects.githubusercontent.com/")
                    || urlStr.startsWith("https://release-assets.githubusercontent.com/"))) {
                emitUpdateStatus("error", 0, "Geçersiz güncelleme bağlantısı.");
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                emitUpdateStatus("permission", 0, "Güncelleme için önce yükleme iznini açın.");
                openInstallPermissionSettings();
                return;
            }
            final String safeVer = (versionName == null ? "latest" : versionName)
                    .replaceAll("[^0-9A-Za-z._-]", "");
            emitUpdateStatus("downloading", 0, "İndirme başlatılıyor...");
            new Thread(() -> {
                HttpURLConnection conn = null;
                File outFile = null;
                try {
                    File dir = new File(getCacheDir(), "updates");
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new IllegalStateException("Önbellek klasörü oluşturulamadı.");
                    }
                    File[] oldFiles = dir.listFiles();
                    if (oldFiles != null) {
                        for (File f : oldFiles) {
                            if (f.isFile() && f.getName().endsWith(".apk")) {
                                //noinspection ResultOfMethodCallIgnored
                                f.delete();
                            }
                        }
                    }
                    outFile = new File(dir, "AnkaraUlasim-" + (safeVer.isEmpty() ? "latest" : safeVer) + ".apk");

                    String currentUrl = urlStr;
                    int redirects = 0;
                    while (true) {
                        conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("User-Agent", "AnkaraUlasim-Android");
                        int code = conn.getResponseCode();
                        if (code == HttpURLConnection.HTTP_MOVED_TEMP
                                || code == HttpURLConnection.HTTP_MOVED_PERM
                                || code == HttpURLConnection.HTTP_SEE_OTHER
                                || code == 307 || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null || !loc.startsWith("https://") || ++redirects > 6) {
                                throw new IllegalStateException("Yönlendirme hatası.");
                            }
                            currentUrl = loc;
                            continue;
                        }
                        if (code != HttpURLConnection.HTTP_OK) {
                            throw new IllegalStateException("Sunucu hatası (HTTP " + code + ").");
                        }
                        break;
                    }

                    long total = conn.getContentLengthLong();
                    long downloaded = 0;
                    int lastPct = -1;
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                            downloaded += n;
                            if (total > 0) {
                                int pct = (int) Math.min(99, (downloaded * 100L) / total);
                                if (pct != lastPct && (pct % 4 == 0 || pct >= 98)) {
                                    lastPct = pct;
                                    emitUpdateStatus("downloading", pct, "İndiriliyor... %" + pct);
                                }
                            }
                        }
                        out.flush();
                    }

                    if (outFile.length() < 100_000L) {
                        throw new IllegalStateException("İndirilen APK dosyası eksik görünüyor.");
                    }

                    emitUpdateStatus("installing", 100, "Kurulum ekranı açılıyor...");
                    final File apkToInstall = outFile;
                    runOnUiThread(() -> {
                        try {
                            Uri apkUri = FileProvider.getUriForFile(
                                    MainActivity.this,
                                    getPackageName() + ".fileprovider",
                                    apkToInstall);
                            Intent installIntent = new Intent(Intent.ACTION_VIEW)
                                    .setDataAndType(apkUri, "application/vnd.android.package-archive")
                                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(installIntent);
                        } catch (Exception ex) {
                            emitUpdateStatus("error", 0, "Kurulum ekranı açılamadı: " + ex.getMessage());
                        }
                    });
                } catch (Exception e) {
                    if (outFile != null && outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                    }
                    String msg = e.getMessage() != null ? e.getMessage() : "İndirme başarısız.";
                    emitUpdateStatus("error", 0, msg);
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
        }

        @JavascriptInterface
        public void syncFavoritesForWidget(String favsJson, String proxyUrl) {
            try {
                getSharedPreferences(BusWidgetProvider.PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putString(BusWidgetProvider.KEY_FAVORITES_JSON, favsJson == null ? "[]" : favsJson)
                        .putString(BusWidgetProvider.KEY_PROXY_URL,
                                (proxyUrl == null || proxyUrl.trim().isEmpty())
                                        ? BusWidgetProvider.DEFAULT_PROXY_URL
                                        : proxyUrl.trim())
                        .apply();
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void startLiveTrackService(String stopCode, String stopName, String routeNo, String proxyUrl) {
            runOnUiThread(() -> {
                if (!isNotifGrantedInternal()) {
                    requestNotificationPermission();
                }
                LiveTrackService.start(MainActivity.this, stopCode, stopName, routeNo, proxyUrl);
            });
        }

        @JavascriptInterface
        public void updateLiveTrackNotification(String title, String body, String stopCode) {
            runOnUiThread(() -> showLiveTrackNotificationInternal(title, body, stopCode));
        }

        @JavascriptInterface
        public void stopLiveTrackNotification() {
            runOnUiThread(() -> {
                LiveTrackService.stop(MainActivity.this);
                NotificationManagerCompat.from(MainActivity.this).cancel(NOTIF_ID_LIVE);
            });
        }

        @JavascriptInterface
        public void refreshWidgets() {
            BusWidgetProvider.refreshAllWidgets(MainActivity.this);
        }

        @JavascriptInterface
        public void requestPinBusWidget() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        AppWidgetManager mgr = AppWidgetManager.getInstance(MainActivity.this);
                        if (mgr != null && mgr.isRequestPinAppWidgetSupported()) {
                            ComponentName provider = new ComponentName(MainActivity.this, BusWidgetProvider.class);
                            mgr.requestPinAppWidget(provider, null, null);
                            return;
                        }
                    }
                    Toast.makeText(MainActivity.this,
                            "Ana ekrana uzun basıp Widget'lar menüsünden Kours'u ekleyebilirsiniz.",
                            Toast.LENGTH_LONG).show();
                } catch (RuntimeException e) {
                    Toast.makeText(MainActivity.this,
                            "Widget eklenemedi. Ana ekrandan manuel ekleyebilirsiniz.",
                            Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public String getAppIcon() {
            try {
                PackageManager pm = getPackageManager();
                ComponentName darkAlias = new ComponentName(MainActivity.this, "com.ankaraulasim.app.MainActivityAliasDark");
                int state = pm.getComponentEnabledSetting(darkAlias);
                if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                    return "dark";
                }
            } catch (RuntimeException ignored) {}
            return "white";
        }

        @JavascriptInterface
        public boolean setAppIcon(String style) {
            final boolean useDark = "dark".equalsIgnoreCase(style);
            try {
                PackageManager pm = getPackageManager();
                ComponentName whiteAlias = new ComponentName(MainActivity.this, "com.ankaraulasim.app.MainActivityAliasWhite");
                ComponentName darkAlias = new ComponentName(MainActivity.this, "com.ankaraulasim.app.MainActivityAliasDark");
                ComponentName toEnable = useDark ? darkAlias : whiteAlias;
                ComponentName toDisable = useDark ? whiteAlias : darkAlias;
                pm.setComponentEnabledSetting(
                        toEnable,
                        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                        PackageManager.DONT_KILL_APP
                );
                pm.setComponentEnabledSetting(
                        toDisable,
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP
                );
                return true;
            } catch (RuntimeException e) {
                return false;
            }
        }
    }

    private void emitUpdateStatus(String status, int pct, String message) {
        final String safeMsg = (message == null ? "" : message)
                .replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\n", " ")
                .replace("\r", " ");
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.__auOnUpdateStatus && window.__auOnUpdateStatus('"
                                + status + "'," + pct + ",'" + safeMsg + "')",
                        null);
            }
        });
    }
}
