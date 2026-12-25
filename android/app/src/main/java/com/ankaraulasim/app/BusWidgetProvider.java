package com.ankaraulasim.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;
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

public class BusWidgetProvider extends AppWidgetProvider {

    public static final String PREFS_NAME = "au_widget_prefs";
    public static final String KEY_FAVORITES_JSON = "favorites_json";
    public static final String KEY_PROXY_URL = "proxy_url";
    public static final String DEFAULT_PROXY_URL = "https://ego-canli.doruk-kolegoz1.workers.dev";
    public static final String ACTION_REFRESH = "com.ankaraulasim.app.WIDGET_REFRESH";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_REFRESH.equals(intent.getAction())) {
            int widgetId = intent.getIntExtra(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID);
            if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                updateWidget(context, AppWidgetManager.getInstance(context), widgetId);
            }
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
        }
        ed.apply();
    }

    public static void saveWidgetConfig(Context ctx, int widgetId, String stopCode, String stopName, String route1, String route2) {
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString("stop_code_" + widgetId, stopCode == null ? "" : stopCode.trim())
                .putString("stop_name_" + widgetId, stopName == null ? "" : stopName.trim())
                .putString("route1_" + widgetId, route1 == null ? "" : route1.trim().toUpperCase())
                .putString("route2_" + widgetId, route2 == null ? "" : route2.trim().toUpperCase())
                .apply();
    }

    public static void updateWidget(Context context, AppWidgetManager mgr, int widgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        final String stopCode = prefs.getString("stop_code_" + widgetId, "");
        final String stopName = prefs.getString("stop_name_" + widgetId, "Ankara Ulaşım");
        final String route1 = prefs.getString("route1_" + widgetId, "").trim().toUpperCase();
        final String route2 = prefs.getString("route2_" + widgetId, "").trim().toUpperCase();
        final String proxyBase = prefs.getString(KEY_PROXY_URL, DEFAULT_PROXY_URL);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_bus);
        views.setTextViewText(R.id.widget_stop_name, stopName.isEmpty() ? "Ankara Ulaşım" : stopName);
        views.setTextViewText(R.id.widget_stop_code, stopCode.isEmpty() ? "Durak seçin" : ("Durak " + stopCode));
        views.setTextViewText(R.id.widget_route_1, route1.isEmpty() ? "--" : route1);
        views.setTextViewText(R.id.widget_eta_1, "Yenileniyor...");
        views.setTextColor(R.id.widget_eta_1, Color.parseColor("#94A3B8"));

        if (!route2.isEmpty()) {
            views.setViewVisibility(R.id.widget_row_2, View.VISIBLE);
            views.setTextViewText(R.id.widget_route_2, route2);
            views.setTextViewText(R.id.widget_eta_2, "...");
            views.setTextColor(R.id.widget_eta_2, Color.parseColor("#94A3B8"));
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

        mgr.updateAppWidget(widgetId, views);

        if (stopCode.isEmpty()) return;

        new Thread(() -> {
            String eta1 = "Sefer yok";
            int col1 = Color.parseColor("#94A3B8");
            String eta2 = "Sefer yok";
            int col2 = Color.parseColor("#94A3B8");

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
                    if (buses != null) {
                        if (!route1.isEmpty()) {
                            EtaResult r1 = findNearestForRoute(buses, route1);
                            eta1 = r1.text;
                            col1 = r1.color;
                        }
                        if (!route2.isEmpty()) {
                            EtaResult r2 = findNearestForRoute(buses, route2);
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

            RemoteViews done = new RemoteViews(context.getPackageName(), R.layout.widget_bus);
            done.setTextViewText(R.id.widget_stop_name, stopName.isEmpty() ? "Ankara Ulaşım" : stopName);
            done.setTextViewText(R.id.widget_stop_code, "Durak " + stopCode);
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
    private static EtaResult findNearestForRoute(JSONArray buses, String targetRoute) {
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
            if (bestSec <= 45) return new EtaResult("Şimdi", Color.parseColor("#FB7185"));
            int mins = Math.max(1, (int) Math.round(bestSec / 60.0));
            int col = mins <= 5 ? Color.parseColor("#34D399") : Color.parseColor("#F8FAFC");
            return new EtaResult(mins + " dk", col);
        }
        if (fallbackText != null) {
            return new EtaResult(fallbackText, Color.parseColor("#CBD5E1"));
        }
        return new EtaResult("Aktif sefer yok", Color.parseColor("#94A3B8"));
    }
}
