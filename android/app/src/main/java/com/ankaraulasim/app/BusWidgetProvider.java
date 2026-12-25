package com.ankaraulasim.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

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

public class BusWidgetProvider extends AppWidgetProvider {

    public static final String PREFS_NAME = "au_widget_prefs";
    public static final String KEY_FAVORITES_JSON = "favorites_json";
    public static final String KEY_PROXY_URL = "proxy_url";
    public static final String DEFAULT_PROXY_URL = "https://ego-canli.doruk-kolegoz1.workers.dev";
    public static final String ACTION_REFRESH = "com.ankaraulasim.app.WIDGET_REFRESH";
    public static final String ACTION_REFRESH_ALL = "com.ankaraulasim.app.WIDGET_REFRESH_ALL";

    public static final String THEME_DARK = "dark";
    public static final String THEME_LIGHT = "light";
    public static final String THEME_TRANSPARENT = "transparent";

    private static final long AUTO_REFRESH_INTERVAL_MS = 5L * 60L * 1000L; // 5 dakika
    private static final int ALARM_REQ_CODE = 3901;

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        scheduleAutoRefresh(context);
    }

    @Override
    public void onDisabled(Context context) {
        cancelAutoRefresh(context);
        super.onDisabled(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        scheduleAutoRefresh(context);
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent == null) return;
        String action = intent.getAction();
        if (ACTION_REFRESH.equals(action)) {
            int widgetId = intent.getIntExtra(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID);
            if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                updateWidget(context, AppWidgetManager.getInstance(context), widgetId);
            }
        } else if (ACTION_REFRESH_ALL.equals(action)) {
            refreshAllWidgets(context);
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences.Editor ed = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit();
        for (int id : appWidgetIds) {
            ed.remove("stop_code_" + id);
            ed.remove("stop_name_" + id);
            ed.remove("route1_" + id);
            ed.remove("route2_" + id);
            ed.remove("theme_" + id);
            ed.remove("updated_" + id);
        }
        ed.apply();
    }

    public static void refreshAllWidgets(Context context) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(context, BusWidgetProvider.class));
            if (ids != null && ids.length > 0) {
                for (int id : ids) {
                    updateWidget(context, mgr, id);
                }
            }
        } catch (RuntimeException ignored) {
        }
    }

    public static void scheduleAutoRefresh(Context context) {
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = getRefreshAllPendingIntent(context);
            am.cancel(pi);
            am.setInexactRepeating(
                    AlarmManager.ELAPSED_REALTIME,
                    SystemClock.elapsedRealtime() + AUTO_REFRESH_INTERVAL_MS,
                    AUTO_REFRESH_INTERVAL_MS,
                    pi
            );
        } catch (RuntimeException ignored) {
        }
    }

    public static void cancelAutoRefresh(Context context) {
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            am.cancel(getRefreshAllPendingIntent(context));
        } catch (RuntimeException ignored) {
        }
    }

    private static PendingIntent getRefreshAllPendingIntent(Context context) {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent intent = new Intent(context, BusWidgetProvider.class).setAction(ACTION_REFRESH_ALL);
        return PendingIntent.getBroadcast(context, ALARM_REQ_CODE, intent, flags);
    }

    public static void saveWidgetConfig(Context ctx, int widgetId, String stopCode, String stopName, String route1, String route2, String theme) {
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString("stop_code_" + widgetId, stopCode == null ? "" : stopCode.trim())
                .putString("stop_name_" + widgetId, stopName == null ? "" : stopName.trim())
                .putString("route1_" + widgetId, route1 == null ? "" : route1.trim().toUpperCase())
                .putString("route2_" + widgetId, route2 == null ? "" : route2.trim().toUpperCase())
                .putString("theme_" + widgetId, normalizeTheme(theme))
                .apply();
    }

    public static String normalizeTheme(String theme) {
        if (THEME_LIGHT.equals(theme)) return THEME_LIGHT;
        if (THEME_TRANSPARENT.equals(theme)) return THEME_TRANSPARENT;
        return THEME_DARK;
    }

    private static void applyTheme(RemoteViews views, String theme) {
        boolean isLight = THEME_LIGHT.equals(theme);
        boolean isTrans = THEME_TRANSPARENT.equals(theme);
        int bgRes = isLight ? R.drawable.widget_bg_light
                : (isTrans ? R.drawable.widget_bg_transparent : R.drawable.widget_bg);
        int rowRes = isLight ? R.drawable.widget_row_bg_light
                : (isTrans ? R.drawable.widget_row_bg_transparent : R.drawable.widget_row_bg);
        int btnRes = isLight ? R.drawable.widget_refresh_bg_light : R.drawable.widget_refresh_bg;
        int primaryText = isLight ? Color.parseColor("#0F172A") : Color.parseColor("#F8FAFC");
        int mutedText = isLight ? Color.parseColor("#475569") : Color.parseColor("#CBD5E1");
        int subText = isLight ? Color.parseColor("#64748B") : Color.parseColor("#94A3B8");

        views.setInt(R.id.widget_root, "setBackgroundResource", bgRes);
        views.setInt(R.id.widget_row_1, "setBackgroundResource", rowRes);
        views.setInt(R.id.widget_row_2, "setBackgroundResource", rowRes);
        views.setInt(R.id.widget_refresh_btn, "setBackgroundResource", btnRes);
        views.setInt(R.id.widget_settings_btn, "setBackgroundResource", btnRes);

        views.setTextColor(R.id.widget_stop_name, primaryText);
        views.setTextColor(R.id.widget_stop_code, mutedText);
        views.setTextColor(R.id.widget_updated_at, subText);
        views.setTextColor(R.id.widget_refresh_btn, primaryText);
        views.setTextColor(R.id.widget_settings_btn, primaryText);
    }

    public static void updateWidget(Context context, AppWidgetManager mgr, int widgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        final String stopCode = prefs.getString("stop_code_" + widgetId, "");
        final String stopName = prefs.getString("stop_name_" + widgetId, "Ankara Ulaşım");
        final String route1 = prefs.getString("route1_" + widgetId, "").trim().toUpperCase();
        final String route2 = prefs.getString("route2_" + widgetId, "").trim().toUpperCase();
        final String theme = normalizeTheme(prefs.getString("theme_" + widgetId, THEME_DARK));
        final String lastUpdated = prefs.getString("updated_" + widgetId, "");
        final String proxyBase = prefs.getString(KEY_PROXY_URL, DEFAULT_PROXY_URL);
        final boolean isLight = THEME_LIGHT.equals(theme);
        final int mutedCol = isLight ? Color.parseColor("#64748B") : Color.parseColor("#94A3B8");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_bus);
        applyTheme(views, theme);
        views.setTextViewText(R.id.widget_stop_name, stopName.isEmpty() ? "Ankara Ulaşım" : stopName);
        views.setTextViewText(R.id.widget_stop_code, stopCode.isEmpty() ? "Durak seçin" : ("Durak " + stopCode));
        views.setTextViewText(R.id.widget_updated_at, lastUpdated.isEmpty() ? "" : ("• " + lastUpdated));
        views.setTextViewText(R.id.widget_route_1, route1.isEmpty() ? "--" : route1);
        views.setTextViewText(R.id.widget_eta_1, "Yenileniyor...");
        views.setTextColor(R.id.widget_eta_1, mutedCol);

        if (!route2.isEmpty()) {
            views.setViewVisibility(R.id.widget_row_2, View.VISIBLE);
            views.setTextViewText(R.id.widget_route_2, route2);
            views.setTextViewText(R.id.widget_eta_2, "...");
            views.setTextColor(R.id.widget_eta_2, mutedCol);
        } else {
            views.setViewVisibility(R.id.widget_row_2, View.GONE);
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!stopCode.isEmpty()) openIntent.putExtra("open_stop_code", stopCode);
        PendingIntent openPi = PendingIntent.getActivity(context, 1000 + widgetId, openIntent, piFlags);
        views.setOnClickPendingIntent(R.id.widget_root, openPi);

        Intent refreshIntent = new Intent(context, BusWidgetProvider.class)
                .setAction(ACTION_REFRESH)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        PendingIntent refreshPi = PendingIntent.getBroadcast(context, 2000 + widgetId, refreshIntent, piFlags);
        views.setOnClickPendingIntent(R.id.widget_refresh_btn, refreshPi);

        Intent cfgIntent = new Intent(context, WidgetConfigActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        PendingIntent cfgPi = PendingIntent.getActivity(context, 3000 + widgetId, cfgIntent, piFlags);
        views.setOnClickPendingIntent(R.id.widget_settings_btn, cfgPi);

        mgr.updateAppWidget(widgetId, views);

        if (stopCode.isEmpty()) return;

        new Thread(() -> {
            String eta1 = "Sefer yok";
            int col1 = mutedCol;
            String eta2 = "Sefer yok";
            int col2 = mutedCol;
            boolean ok = false;

            HttpURLConnection conn = null;
            try {
                String base = (proxyBase == null || proxyBase.isEmpty()) ? DEFAULT_PROXY_URL : proxyBase.replaceAll("/+$", "");
                URL url = new URL(base + "/api/stop?code=" + URLEncoder.encode(stopCode, "UTF-8"));
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setRequestProperty("Accept", "application/json");
                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    StringBuilder sb = new StringBuilder();
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                    }
                    JSONObject json = new JSONObject(sb.toString());
                    JSONArray buses = json.optJSONArray("buses");
                    ok = true;
                    if (buses != null) {
                        if (!route1.isEmpty()) {
                            EtaResult r1 = findNearestForRoute(buses, route1, isLight);
                            eta1 = r1.text;
                            col1 = r1.color;
                        }
                        if (!route2.isEmpty()) {
                            EtaResult r2 = findNearestForRoute(buses, route2, isLight);
                            eta2 = r2.text;
                            col2 = r2.color;
                        }
                    }
                } else {
                    eta1 = "Bağlantı yok";
                    eta2 = "Bağlantı yok";
                }
            } catch (Exception e) {
                eta1 = "Yenilenemedi";
                eta2 = "Yenilenemedi";
            } finally {
                if (conn != null) conn.disconnect();
            }

            String stamp = ok ? new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date()) : lastUpdated;
            if (ok) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putString("updated_" + widgetId, stamp)
                        .apply();
            }

            RemoteViews done = new RemoteViews(context.getPackageName(), R.layout.widget_bus);
            applyTheme(done, theme);
            done.setTextViewText(R.id.widget_stop_name, stopName.isEmpty() ? "Ankara Ulaşım" : stopName);
            done.setTextViewText(R.id.widget_stop_code, "Durak " + stopCode);
            done.setTextViewText(R.id.widget_updated_at, stamp.isEmpty() ? "" : ("• " + stamp));
            done.setTextViewText(R.id.widget_route_1, route1.isEmpty() ? "--" : route1);
            done.setTextViewText(R.id.widget_eta_1, eta1);
            done.setTextColor(R.id.widget_eta_1, col1);
            if (!route2.isEmpty()) {
                done.setViewVisibility(R.id.widget_row_2, View.VISIBLE);
                done.setTextViewText(R.id.widget_route_2, route2);
                done.setTextViewText(R.id.widget_eta_2, eta2);
                done.setTextColor(R.id.widget_eta_2, col2);
            } else {
                done.setViewVisibility(R.id.widget_row_2, View.GONE);
            }
            done.setOnClickPendingIntent(R.id.widget_root, openPi);
            done.setOnClickPendingIntent(R.id.widget_refresh_btn, refreshPi);
            done.setOnClickPendingIntent(R.id.widget_settings_btn, cfgPi);
            mgr.updateAppWidget(widgetId, done);
        }).start();
    }

    private static class EtaResult {
        final String text;
        final int color;
        EtaResult(String text, int color) {
            this.text = text;
            this.color = color;
        }
    }

    /**
     * Picks ONLY the single nearest approaching bus for the given routeNo.
     * Example: if route 632 has both 12 dk and 27 dk live buses, returns ONLY "12 dk".
     */
    private static EtaResult findNearestForRoute(JSONArray buses, String targetRoute, boolean isLight) {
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
            if (bestSec <= 45) return new EtaResult("Şimdi", Color.parseColor(isLight ? "#E11D48" : "#FB7185"));
            int mins = Math.max(1, (int) Math.round(bestSec / 60.0));
            int col = mins <= 5
                    ? Color.parseColor(isLight ? "#059669" : "#34D399")
                    : Color.parseColor(isLight ? "#0F172A" : "#F8FAFC");
            return new EtaResult(mins + " dk", col);
        }
        if (fallbackText != null) {
            return new EtaResult(fallbackText, Color.parseColor(isLight ? "#334155" : "#CBD5E1"));
        }
        return new EtaResult("Aktif sefer yok", Color.parseColor(isLight ? "#64748B" : "#94A3B8"));
    }
}
