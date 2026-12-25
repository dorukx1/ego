package com.ankaraulasim.app;

import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public class WidgetConfigActivity extends AppCompatActivity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private String proxyBase = BusWidgetProvider.DEFAULT_PROXY_URL;
    private int routeFetchSeq = 0;

    private LinearLayout routeChipsRow;
    private TextView routeChipsHint;
    private EditText route1Input;
    private EditText route2Input;
    private final List<String> currentRoutes = new ArrayList<>();

    private static class FavItem {
        final String code;
        final String name;
        final List<String> routes;
        FavItem(String code, String name, List<String> routes) {
            this.code = code;
            this.name = name;
            this.routes = routes;
        }
        @Override
        public String toString() {
            return code + " — " + name;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        if (intent != null && intent.getExtras() != null) {
            appWidgetId = intent.getExtras().getInt(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }

        SharedPreferences prefs = getSharedPreferences(BusWidgetProvider.PREFS_NAME, MODE_PRIVATE);
        proxyBase = prefs.getString(BusWidgetProvider.KEY_PROXY_URL, BusWidgetProvider.DEFAULT_PROXY_URL);
        if (proxyBase == null || proxyBase.trim().isEmpty()) {
            proxyBase = BusWidgetProvider.DEFAULT_PROXY_URL;
        }

        List<FavItem> favs = parseFavs(prefs.getString(BusWidgetProvider.KEY_FAVORITES_JSON, "[]"));
        String existingCode = prefs.getString("stop_code_" + appWidgetId, "");
        String existingName = prefs.getString("stop_name_" + appWidgetId, "");
        String existingR1 = prefs.getString("route1_" + appWidgetId, "");
        String existingR2 = prefs.getString("route2_" + appWidgetId, "");
        String existingTheme = BusWidgetProvider.normalizeTheme(
                prefs.getString("theme_" + appWidgetId, BusWidgetProvider.THEME_DARK));
        boolean isEdit = !existingCode.isEmpty();

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#090D16"));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, dp(42), pad, dp(28));
        scroll.addView(root);

        TextView title = new TextView(this);
        title.setText(isEdit ? "Widget'ı Düzenle" : "Widget Ayarları");
        title.setTextColor(Color.parseColor("#F8FAFC"));
        title.setTextSize(22f);
        title.setTypeface(null, Typeface.BOLD);
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Favori durağınızı, en fazla 2 otobüsü ve widget temasını seçin. Aynı hattan birden fazla araç varsa yalnızca en yakın olan gösterilir. Widget 5 dakikada bir otomatik güncellenir.");
        sub.setTextColor(Color.parseColor("#94A3B8"));
        sub.setTextSize(13f);
        sub.setPadding(0, dp(6), 0, dp(16));
        root.addView(sub);

        EditText stopCodeInput = makeInput("5 haneli durak kodu (örn. 11487)");
        stopCodeInput.setInputType(InputType.TYPE_CLASS_NUMBER);
        EditText stopNameInput = makeInput("Durak adı (örn. AKKÖPRÜ)");
        route1Input = makeInput("1. Otobüs / Hat no (örn. 632)");
        route2Input = makeInput("2. Otobüs / Hat no (isteğe bağlı, örn. 413)");

        if (isEdit) {
            stopCodeInput.setText(existingCode);
            stopNameInput.setText(existingName);
            route1Input.setText(existingR1);
            route2Input.setText(existingR2);
        }

        if (!favs.isEmpty()) {
            root.addView(makeLabel("Favori Durak"));
            Spinner favSpinner = new Spinner(this);
            ArrayAdapter<FavItem> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, favs);
            favSpinner.setAdapter(adapter);
            favSpinner.setBackgroundColor(Color.parseColor("#1A2333"));
            LinearLayout.LayoutParams spLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(46));
            spLp.setMargins(0, dp(6), 0, dp(10));
            root.addView(favSpinner, spLp);

            if (isEdit) {
                for (int i = 0; i < favs.size(); i++) {
                    if (existingCode.equals(favs.get(i).code)) {
                        favSpinner.setSelection(i, false);
                        break;
                    }
                }
            }

            final boolean[] firstEvent = {isEdit};
            favSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                @Override
                public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) {
                    if (firstEvent[0]) {
                        firstEvent[0] = false;
                        return;
                    }
                    FavItem fi = favs.get(pos);
                    stopCodeInput.setText(fi.code);
                    stopNameInput.setText(fi.name);
                    route1Input.setText(!fi.routes.isEmpty() ? fi.routes.get(0) : "");
                    route2Input.setText(fi.routes.size() > 1 ? fi.routes.get(1) : "");
                    loadRoutesForStop(fi.code, fi.routes);
                }
                @Override
                public void onNothingSelected(AdapterView<?> parent) {}
            });
        }

        root.addView(makeLabel("Durak Kodu"));
        root.addView(stopCodeInput);
        root.addView(makeLabel("Durak Adı"));
        root.addView(stopNameInput);

        // Live route picker chips
        routeChipsHint = makeLabel("Bu Duraktan Geçen Hatlar");
        routeChipsHint.setVisibility(View.GONE);
        root.addView(routeChipsHint);

        HorizontalScrollView chipsScroll = new HorizontalScrollView(this);
        chipsScroll.setHorizontalScrollBarEnabled(false);
        routeChipsRow = new LinearLayout(this);
        routeChipsRow.setOrientation(LinearLayout.HORIZONTAL);
        chipsScroll.addView(routeChipsRow);
        LinearLayout.LayoutParams csLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        csLp.setMargins(0, dp(2), 0, dp(10));
        root.addView(chipsScroll, csLp);

        root.addView(makeLabel("1. Otobüs (Zorunlu)"));
        root.addView(route1Input);

        root.addView(makeLabel("2. Otobüs (İsteğe Bağlı)"));
        root.addView(route2Input);

        TextWatcher chipSyncWatcher = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) { renderRouteChips(); }
        };
        route1Input.addTextChangedListener(chipSyncWatcher);
        route2Input.addTextChangedListener(chipSyncWatcher);

        stopCodeInput.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override
            public void afterTextChanged(Editable s) {
                String digits = s == null ? "" : s.toString().replaceAll("\\D", "");
                if (digits.length() == 5) {
                    loadRoutesForStop(digits, findSavedRoutes(favs, digits));
                }
            }
        });

        root.addView(makeLabel("Widget Teması"));
        RadioGroup themeGroup = new RadioGroup(this);
        themeGroup.setOrientation(RadioGroup.HORIZONTAL);
        LinearLayout.LayoutParams tgLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        tgLp.setMargins(0, dp(4), 0, dp(8));

        RadioButton rbDark = makeRadio("Koyu", BusWidgetProvider.THEME_DARK.equals(existingTheme));
        RadioButton rbLight = makeRadio("Açık", BusWidgetProvider.THEME_LIGHT.equals(existingTheme));
        RadioButton rbTrans = makeRadio("Şeffaf", BusWidgetProvider.THEME_TRANSPARENT.equals(existingTheme));
        themeGroup.addView(rbDark);
        themeGroup.addView(rbLight);
        themeGroup.addView(rbTrans);
        root.addView(themeGroup, tgLp);

        Button saveBtn = new Button(this);
        saveBtn.setText(isEdit ? "Değişiklikleri Kaydet" : "Widget'ı Kaydet ve Ekle");
        saveBtn.setTextColor(Color.WHITE);
        saveBtn.setAllCaps(false);
        saveBtn.setTextSize(15f);
        saveBtn.setTypeface(null, Typeface.BOLD);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#C8102E"));
        btnBg.setCornerRadius(dp(12));
        saveBtn.setBackground(btnBg);
        LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
        bLp.setMargins(0, dp(16), 0, 0);
        root.addView(saveBtn, bLp);

        saveBtn.setOnClickListener(v -> {
            String sc = stopCodeInput.getText().toString().replaceAll("\\D", "");
            String sn = stopNameInput.getText().toString().trim();
            String r1 = route1Input.getText().toString().trim().toUpperCase();
            String r2 = route2Input.getText().toString().trim().toUpperCase();
            String selectedTheme = rbLight.isChecked() ? BusWidgetProvider.THEME_LIGHT
                    : (rbTrans.isChecked() ? BusWidgetProvider.THEME_TRANSPARENT : BusWidgetProvider.THEME_DARK);

            if (sc.length() < 4) {
                Toast.makeText(this, "Lütfen geçerli bir durak seçin veya girin.", Toast.LENGTH_SHORT).show();
                return;
            }
            if (r1.isEmpty()) {
                Toast.makeText(this, "Lütfen en az 1 hat numarası girin (örn. 632).", Toast.LENGTH_SHORT).show();
                return;
            }
            if (sn.isEmpty()) sn = "DURAK " + sc;
            if (r2.equals(r1)) r2 = "";

            BusWidgetProvider.saveWidgetConfig(this, appWidgetId, sc, sn, r1, r2, selectedTheme);
            BusWidgetProvider.scheduleAutoRefresh(this);
            BusWidgetProvider.updateWidget(this, AppWidgetManager.getInstance(this), appWidgetId);

            Intent resultValue = new Intent();
            resultValue.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            setResult(RESULT_OK, resultValue);
            finish();
        });

        setContentView(scroll);

        if (isEdit) {
            loadRoutesForStop(existingCode, findSavedRoutes(favs, existingCode));
        } else if (!favs.isEmpty()) {
            loadRoutesForStop(favs.get(0).code, favs.get(0).routes);
        }
    }

    private List<String> findSavedRoutes(List<FavItem> favs, String code) {
        for (FavItem fi : favs) {
            if (code.equals(fi.code)) return fi.routes;
        }
        return new ArrayList<>();
    }

    private void loadRoutesForStop(String stopCode, List<String> savedRoutes) {
        final int seq = ++routeFetchSeq;
        currentRoutes.clear();
        Set<String> seed = new LinkedHashSet<>();
        if (savedRoutes != null) {
            for (String r : savedRoutes) {
                String c = r == null ? "" : r.trim().toUpperCase();
                if (!c.isEmpty()) seed.add(c);
            }
        }
        currentRoutes.addAll(seed);
        routeChipsHint.setVisibility(View.VISIBLE);
        routeChipsHint.setText(currentRoutes.isEmpty()
                ? "Bu duraktan geçen hatlar yükleniyor..."
                : "Bu Duraktan Geçen Hatlar (dokunarak seç • canlı kontrol ediliyor)");
        renderRouteChips();

        new Thread(() -> {
            Set<String> fetched = new LinkedHashSet<>(seed);
            HttpURLConnection conn = null;
            try {
                String base = proxyBase.replaceAll("/+$", "");
                URL url = new URL(base + "/api/stop?code=" + URLEncoder.encode(stopCode, "UTF-8"));
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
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
                        for (int i = 0; i < buses.length(); i++) {
                            JSONObject b = buses.optJSONObject(i);
                            if (b == null) continue;
                            String rn = b.optString("routeNo", "").trim().toUpperCase();
                            if (!rn.isEmpty()) fetched.add(rn);
                        }
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }

            runOnUiThread(() -> {
                if (seq != routeFetchSeq) return;
                currentRoutes.clear();
                currentRoutes.addAll(fetched);
                if (currentRoutes.isEmpty()) {
                    routeChipsHint.setVisibility(View.GONE);
                } else {
                    routeChipsHint.setVisibility(View.VISIBLE);
                    routeChipsHint.setText("Bu Duraktan Geçen Hatlar (dokunarak 1. ve 2. otobüsü seç)");
                }
                renderRouteChips();
            });
        }).start();
    }

    private void renderRouteChips() {
        if (routeChipsRow == null) return;
        routeChipsRow.removeAllViews();
        String r1 = route1Input != null ? route1Input.getText().toString().trim().toUpperCase() : "";
        String r2 = route2Input != null ? route2Input.getText().toString().trim().toUpperCase() : "";
        for (String rn : currentRoutes) {
            boolean is1 = rn.equals(r1);
            boolean is2 = rn.equals(r2);
            TextView chip = new TextView(this);
            chip.setText(is1 ? ("1. " + rn) : (is2 ? ("2. " + rn) : rn));
            chip.setTextSize(13f);
            chip.setTypeface(null, Typeface.BOLD);
            chip.setTextColor(Color.parseColor(is1 || is2 ? "#FFFFFF" : "#CBD5E1"));
            GradientDrawable bg = new GradientDrawable();
            bg.setCornerRadius(dp(999));
            if (is1) {
                bg.setColor(Color.parseColor("#C8102E"));
            } else if (is2) {
                bg.setColor(Color.parseColor("#2563EB"));
            } else {
                bg.setColor(Color.parseColor("#1E293B"));
                bg.setStroke(dp(1), Color.parseColor("#334155"));
            }
            chip.setBackground(bg);
            chip.setPadding(dp(13), dp(7), dp(13), dp(7));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.setMargins(0, 0, dp(7), 0);
            chip.setLayoutParams(lp);
            chip.setOnClickListener(v -> onRouteChipClicked(rn));
            routeChipsRow.addView(chip);
        }
    }

    private void onRouteChipClicked(String rn) {
        String r1 = route1Input.getText().toString().trim().toUpperCase();
        String r2 = route2Input.getText().toString().trim().toUpperCase();
        if (rn.equals(r1)) {
            route1Input.setText(r2);
            route2Input.setText("");
        } else if (rn.equals(r2)) {
            route2Input.setText("");
        } else if (r1.isEmpty()) {
            route1Input.setText(rn);
        } else if (r2.isEmpty()) {
            route2Input.setText(rn);
        } else {
            route2Input.setText(rn);
        }
    }

    private RadioButton makeRadio(String text, boolean checked) {
        RadioButton rb = new RadioButton(this);
        rb.setText(text);
        rb.setTextColor(Color.parseColor("#E2E8F0"));
        rb.setTextSize(14f);
        rb.setChecked(checked);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        rb.setLayoutParams(lp);
        return rb;
    }

    private List<FavItem> parseFavs(String jsonStr) {
        List<FavItem> list = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(jsonStr == null ? "[]" : jsonStr);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String code = o.optString("code", "").trim();
                String name = o.optString("name", "DURAK " + code).trim();
                List<String> routes = new ArrayList<>();
                JSONArray rArr = o.optJSONArray("routes");
                if (rArr != null) {
                    for (int j = 0; j < rArr.length(); j++) {
                        String rn = rArr.optString(j, "").trim().toUpperCase();
                        if (!rn.isEmpty()) routes.add(rn);
                    }
                }
                if (!code.isEmpty()) list.add(new FavItem(code, name, routes));
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private TextView makeLabel(String txt) {
        TextView tv = new TextView(this);
        tv.setText(txt);
        tv.setTextColor(Color.parseColor("#CBD5E1"));
        tv.setTextSize(12f);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setPadding(0, dp(8), 0, dp(4));
        return tv;
    }

    private EditText makeInput(String hint) {
        EditText et = new EditText(this);
        et.setHint(hint);
        et.setHintTextColor(Color.parseColor("#64748B"));
        et.setTextColor(Color.parseColor("#F8FAFC"));
        et.setTextSize(14f);
        et.setSingleLine(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#111827"));
        bg.setCornerRadius(dp(10));
        bg.setStroke(dp(1), Color.parseColor("#334155"));
        et.setBackground(bg);
        et.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(46));
        lp.setMargins(0, dp(2), 0, dp(8));
        et.setLayoutParams(lp);
        return et;
    }

    private int dp(int val) {
        return Math.round(val * getResources().getDisplayMetrics().density);
    }
}
