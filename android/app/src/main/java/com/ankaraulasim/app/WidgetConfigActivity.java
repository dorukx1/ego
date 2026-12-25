package com.ankaraulasim.app;

import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class WidgetConfigActivity extends AppCompatActivity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;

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
        List<FavItem> favs = parseFavs(prefs.getString(BusWidgetProvider.KEY_FAVORITES_JSON, "[]"));

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#090D16"));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, dp(42), pad, dp(28));
        scroll.addView(root);

        TextView title = new TextView(this);
        title.setText("Widget Ayarları");
        title.setTextColor(Color.parseColor("#F8FAFC"));
        title.setTextSize(22f);
        title.setTypeface(null, Typeface.BOLD);
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Favori durağınızı ve takip etmek istediğiniz otobüsü seçin. Aynı hattan birden fazla araç varsa yalnızca en yakın olan gösterilir.");
        sub.setTextColor(Color.parseColor("#94A3B8"));
        sub.setTextSize(13f);
        sub.setPadding(0, dp(6), 0, dp(18));
        root.addView(sub);

        EditText stopCodeInput = makeInput("5 haneli durak kodu (örn. 11487)");
        stopCodeInput.setInputType(InputType.TYPE_CLASS_NUMBER);
        EditText stopNameInput = makeInput("Durak adı (örn. AKKÖPRÜ)");
        EditText route1Input = makeInput("1. Otobüs / Hat no (örn. 632)");
        EditText route2Input = makeInput("2. Otobüs / Hat no (isteğe bağlı, örn. 413)");

        if (!favs.isEmpty()) {
            root.addView(makeLabel("Favori Durak"));
            Spinner favSpinner = new Spinner(this);
            ArrayAdapter<FavItem> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, favs);
            favSpinner.setAdapter(adapter);
            favSpinner.setBackgroundColor(Color.parseColor("#1A2333"));
            LinearLayout.LayoutParams spLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(46));
            spLp.setMargins(0, dp(6), 0, dp(12));
            root.addView(favSpinner, spLp);

            favSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                @Override
                public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) {
                    FavItem fi = favs.get(pos);
                    stopCodeInput.setText(fi.code);
                    stopNameInput.setText(fi.name);
                    if (route1Input.getText().toString().trim().isEmpty() && !fi.routes.isEmpty()) {
                        route1Input.setText(fi.routes.get(0));
                    }
                    if (route2Input.getText().toString().trim().isEmpty() && fi.routes.size() > 1) {
                        route2Input.setText(fi.routes.get(1));
                    }
                }
                @Override
                public void onNothingSelected(AdapterView<?> parent) {}
            });
        } else {
            root.addView(makeLabel("Durak Kodu"));
            root.addView(stopCodeInput);
            root.addView(makeLabel("Durak Adı"));
            root.addView(stopNameInput);
        }

        root.addView(makeLabel("1. Otobüs (Zorunlu)"));
        root.addView(route1Input);

        root.addView(makeLabel("2. Otobüs (İsteğe Bağlı)"));
        root.addView(route2Input);

        Button saveBtn = new Button(this);
        saveBtn.setText("Widget'ı Kaydet ve Ekle");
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
        bLp.setMargins(0, dp(18), 0, 0);
        root.addView(saveBtn, bLp);

        saveBtn.setOnClickListener(v -> {
            String sc = stopCodeInput.getText().toString().replaceAll("\\D", "");
            String sn = stopNameInput.getText().toString().trim();
            String r1 = route1Input.getText().toString().trim().toUpperCase();
            String r2 = route2Input.getText().toString().trim().toUpperCase();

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

            BusWidgetProvider.saveWidgetConfig(this, appWidgetId, sc, sn, r1, r2);
            BusWidgetProvider.updateWidget(this, AppWidgetManager.getInstance(this), appWidgetId);

            Intent resultValue = new Intent();
            resultValue.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            setResult(RESULT_OK, resultValue);
            finish();
        });

        setContentView(scroll);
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
