package com.ankaraulasim.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class LiveTrackService extends Service {

    public static final String CHANNEL_LIVE = "au_live_channel";
    public static final int NOTIF_ID_LIVE = 4001;
    public static final String ACTION_START = "com.ankaraulasim.app.LIVE_TRACK_START";
    public static final String ACTION_STOP = "com.ankaraulasim.app.ACTION_STOP_LIVE_TRACK";

    public static final String EXTRA_STOP_CODE = "stop_code";
    public static final String EXTRA_STOP_NAME = "stop_name";
    public static final String EXTRA_ROUTE_NO = "route_no";
    public static final String EXTRA_PROXY_URL = "proxy_url";

    private static final long POLL_INTERVAL_MS = 20_000L;
    private static final long MAX_DURATION_MS = 60L * 60L * 1000L; // 60 dk güvenli limit

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean running = false;
    private long startedAtMs = 0L;
    private int generation = 0;

    private String stopCode = "";
    private String stopName = "";
    private String routeNo = "";
    private String proxyUrl = BusWidgetProvider.DEFAULT_PROXY_URL;

    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            if (System.currentTimeMillis() - startedAtMs > MAX_DURATION_MS) {
                stopTracking();
                return;
            }
            final int gen = generation;
            final String sc = stopCode;
            final String sn = stopName;
            final String rn = routeNo;
            final String px = proxyUrl;
            new Thread(() -> {
                String body = fetchLiveStatus(px, sc, rn);
                handler.post(() -> {
                    if (!running || gen != generation) return;
                    updateNotification(buildTitle(rn, sn), body, sc);
                    handler.postDelayed(pollTask, POLL_INTERVAL_MS);
                });
            }).start();
        }
    };

    public static void start(Context ctx, String stopCode, String stopName, String routeNo, String proxyUrl) {
        if (stopCode == null || stopCode.trim().isEmpty() || routeNo == null || routeNo.trim().isEmpty()) {
            return;
        }
        Intent i = new Intent(ctx, LiveTrackService.class)
                .setAction(ACTION_START)
                .putExtra(EXTRA_STOP_CODE, stopCode.trim())
                .putExtra(EXTRA_STOP_NAME, stopName == null ? "" : stopName.trim())
                .putExtra(EXTRA_ROUTE_NO, routeNo.trim().toUpperCase())
                .putExtra(EXTRA_PROXY_URL, (proxyUrl == null || proxyUrl.trim().isEmpty())
                        ? BusWidgetProvider.DEFAULT_PROXY_URL : proxyUrl.trim());
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(i);
            } else {
                ctx.startService(i);
            }
        } catch (RuntimeException ignored) {
        }
    }

    public static void stop(Context ctx) {
        try {
            Intent i = new Intent(ctx, LiveTrackService.class).setAction(ACTION_STOP);
            ctx.startService(i);
        } catch (RuntimeException ignored) {
        }
        try {
            NotificationManagerCompat.from(ctx).cancel(NOTIF_ID_LIVE);
        } catch (RuntimeException ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopTracking();
            return START_NOT_STICKY;
        }
        if (intent != null && intent.hasExtra(EXTRA_STOP_CODE)) {
            stopCode = safe(intent.getStringExtra(EXTRA_STOP_CODE));
            stopName = safe(intent.getStringExtra(EXTRA_STOP_NAME));
            routeNo = safe(intent.getStringExtra(EXTRA_ROUTE_NO)).toUpperCase();
            String px = safe(intent.getStringExtra(EXTRA_PROXY_URL));
            proxyUrl = px.isEmpty() ? BusWidgetProvider.DEFAULT_PROXY_URL : px;
        }
        if (stopCode.isEmpty() || routeNo.isEmpty()) {
            stopTracking();
            return START_NOT_STICKY;
        }

        generation++;
        startedAtMs = System.currentTimeMillis();
        running = true;
        handler.removeCallbacks(pollTask);

        Notification notif = buildNotification(buildTitle(routeNo, stopName), "Canlı süre alınıyor...", stopCode);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID_LIVE, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_ID_LIVE, notif);
            }
        } catch (RuntimeException e) {
            stopTracking();
            return START_NOT_STICKY;
        }

        handler.post(pollTask);
        return START_REDELIVER_INTENT;
    }

    @Override
    public void onDestroy() {
        running = false;
        generation++;
        handler.removeCallbacks(pollTask);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopTracking() {
        running = false;
        generation++;
        handler.removeCallbacks(pollTask);
        try {
            stopForeground(true);
        } catch (RuntimeException ignored) {
        }
        try {
            NotificationManagerCompat.from(this).cancel(NOTIF_ID_LIVE);
        } catch (RuntimeException ignored) {
        }
        stopSelf();
    }

    private String buildTitle(String rn, String sn) {
        String label = sn.isEmpty() ? ("Durak " + stopCode) : sn;
        return "Hat " + rn + " • " + label;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_LIVE) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_LIVE, "Canlı Takip", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Takip edilen otobüsün canlı varış süresi");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification(String title, String body, String code) {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!code.isEmpty()) {
            openIntent.putExtra("open_stop_code", code);
        }
        PendingIntent contentPi = PendingIntent.getActivity(this, 41, openIntent, piFlags);

        Intent stopIntent = new Intent(this, LiveTrackService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 42, stopIntent, piFlags);

        return new NotificationCompat.Builder(this, CHANNEL_LIVE)
                .setSmallIcon(android.R.drawable.ic_menu_directions)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(contentPi)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .setAutoCancel(false)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Durdur", stopPi)
                .build();
    }

    private void updateNotification(String title, String body, String code) {
        try {
            NotificationManagerCompat.from(this).notify(NOTIF_ID_LIVE, buildNotification(title, body, code));
        } catch (RuntimeException ignored) {
        }
    }

    private String fetchLiveStatus(String baseUrl, String code, String targetRoute) {
        String timeStr = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date());
        HttpURLConnection conn = null;
        try {
            String base = (baseUrl == null || baseUrl.isEmpty())
                    ? BusWidgetProvider.DEFAULT_PROXY_URL : baseUrl.replaceAll("/+$", "");
            URL url = new URL(base + "/api/stop?code=" + URLEncoder.encode(code, "UTF-8"));
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");
            int resp = conn.getResponseCode();
            if (resp >= 200 && resp < 300) {
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject json = new JSONObject(sb.toString());
                JSONArray buses = json.optJSONArray("buses");
                if (buses != null) {
                    int bestSec = Integer.MAX_VALUE;
                    String fallbackText = null;
                    for (int i = 0; i < buses.length(); i++) {
                        JSONObject b = buses.optJSONObject(i);
                        if (b == null) continue;
                        String rn = b.optString("routeNo", "").trim().toUpperCase();
                        if (!targetRoute.equals(rn)) continue;
                        boolean isLive = b.optBoolean("isLive", false);
                        int secLeft = b.has("secLeft") && !b.isNull("secLeft") ? b.optInt("secLeft", -1) : -1;
                        if (isLive && secLeft >= 0) {
                            if (secLeft < bestSec) bestSec = secLeft;
                        } else if (fallbackText == null) {
                            String st = b.optString("sureText", "").trim();
                            if (!st.isEmpty()) fallbackText = st;
                        }
                    }
                    if (bestSec != Integer.MAX_VALUE) {
                        if (bestSec <= 45) return "Otobüs durağa yaklaşıyor! • " + timeStr;
                        int mins = Math.max(1, (int) Math.round(bestSec / 60.0));
                        return "Yaklaşık " + mins + " dk kaldı • " + timeStr;
                    }
                    if (fallbackText != null) {
                        return fallbackText + " • " + timeStr;
                    }
                    return "Aktif sefer bulunamadı • " + timeStr;
                }
            }
            return "Bağlantı bekleniyor • " + timeStr;
        } catch (Exception e) {
            return "Yenilenemedi • " + timeStr;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String safe(String s) {
        return s == null ? "" : s.trim();
    }
}
