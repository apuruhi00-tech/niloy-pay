package shop.niloypay.gateway;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int REQ_PERMS = 2001;

    private static final int COL_BG = Color.parseColor("#F5F7FA");
    private static final int COL_SURFACE = Color.parseColor("#FFFFFF");
    private static final int COL_SUBTLE = Color.parseColor("#F1F5F9");
    private static final int COL_BORDER = Color.parseColor("#E2E8F0");
    private static final int COL_INK = Color.parseColor("#0F172A");
    private static final int COL_MUTED = Color.parseColor("#64748B");
    private static final int COL_ACCENT = Color.parseColor("#059669");
    private static final int COL_ACCENT_SOFT = Color.parseColor("#ECFDF5");
    private static final int COL_ACCENT_DARK = Color.parseColor("#065F46");
    private static final int COL_WARN_SOFT = Color.parseColor("#FFFBEB");
    private static final int COL_WARN_TEXT = Color.parseColor("#92400E");
    private static final int COL_ERR_SOFT = Color.parseColor("#FEF2F2");
    private static final int COL_ERR_TEXT = Color.parseColor("#991B1B");

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

    private TextView headerStatusPill;
    private Button reloadWebBtn;
    private Button tabSmsBtn;
    private Button tabDashBtn;
    private ScrollView smsScrollView;
    private LinearLayout dashContainer;
    private WebView webView;
    private ProgressBar webProgress;
    private boolean webLoadedOnce = false;

    private TextView statusTitleView;
    private TextView statusSubView;
    private TextView statsCountView;
    private EditText urlInput;
    private EditText tokenInput;
    private EditText deviceInput;
    private CheckBox syncEnabledCheck;
    private CheckBox mfsOnlyCheck;
    private Button permBtn;
    private Button batteryBtn;
    private LinearLayout logsContainer;

    private final BroadcastReceiver logReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            refreshStatusAndLogs();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        buildUi();
        populateSavedConfig();
        refreshStatusAndLogs();

        // Auto-start foreground service if already configured & permitted
        if (Prefs.isSyncEnabled(this) && !Prefs.getSmsToken(this).isEmpty() && hasSmsPermissions()) {
            try {
                SmsSyncService.start(this);
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        IntentFilter filter = new IntentFilter(Prefs.ACTION_LOG_UPDATED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(logReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(logReceiver, filter);
        }
        refreshStatusAndLogs();
    }

    @Override
    protected void onStop() {
        try {
            unregisterReceiver(logReceiver);
        } catch (Exception ignored) {
        }
        super.onStop();
    }

    @Override
    public void onBackPressed() {
        if (dashContainer.getVisibility() == View.VISIBLE && webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private GradientDrawable roundedBox(int fill, int stroke, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(COL_BG);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 1. TOP APP BAR
        LinearLayout appBar = new LinearLayout(this);
        appBar.setOrientation(LinearLayout.HORIZONTAL);
        appBar.setBackgroundColor(COL_ACCENT);
        appBar.setGravity(Gravity.CENTER_VERTICAL);
        appBar.setPadding(dp(16), dp(14), dp(16), dp(14));

        LinearLayout titleWrap = new LinearLayout(this);
        titleWrap.setOrientation(LinearLayout.VERTICAL);
        titleWrap.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView appTitle = new TextView(this);
        appTitle.setText("NiloyPay Gateway");
        appTitle.setTextColor(Color.WHITE);
        appTitle.setTextSize(18f);
        appTitle.setTypeface(Typeface.DEFAULT_BOLD);
        titleWrap.addView(appTitle);

        TextView appSub = new TextView(this);
        appSub.setText("Auto SMS Verifier & Merchant Panel");
        appSub.setTextColor(Color.parseColor("#D1FAE5"));
        appSub.setTextSize(12f);
        titleWrap.addView(appSub);
        appBar.addView(titleWrap);

        reloadWebBtn = new Button(this);
        reloadWebBtn.setText("রিফ্রেশ");
        reloadWebBtn.setTextSize(12f);
        reloadWebBtn.setTextColor(Color.WHITE);
        reloadWebBtn.setAllCaps(false);
        reloadWebBtn.setBackground(roundedBox(Color.parseColor("#047857"), 0, 8));
        reloadWebBtn.setPadding(dp(10), dp(4), dp(10), dp(4));
        reloadWebBtn.setMinHeight(0);
        reloadWebBtn.setMinimumHeight(dp(30));
        reloadWebBtn.setVisibility(View.GONE);
        reloadWebBtn.setOnClickListener(v -> {
            if (webView != null) webView.reload();
        });
        LinearLayout.LayoutParams rlLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rlLp.rightMargin = dp(8);
        reloadWebBtn.setLayoutParams(rlLp);
        appBar.addView(reloadWebBtn);

        headerStatusPill = new TextView(this);
        headerStatusPill.setText("PAUSED");
        headerStatusPill.setTextSize(11f);
        headerStatusPill.setTypeface(Typeface.DEFAULT_BOLD);
        headerStatusPill.setPadding(dp(10), dp(4), dp(10), dp(4));
        headerStatusPill.setTextColor(COL_ACCENT_DARK);
        headerStatusPill.setBackground(roundedBox(Color.WHITE, 0, 20));
        appBar.addView(headerStatusPill);
        root.addView(appBar);

        // 2. TAB SWITCHER
        LinearLayout tabBar = new LinearLayout(this);
        tabBar.setOrientation(LinearLayout.HORIZONTAL);
        tabBar.setBackgroundColor(COL_SURFACE);
        tabBar.setPadding(dp(12), dp(8), dp(12), dp(8));

        tabSmsBtn = createTabButton("SMS অটো-সিঙ্ক", true);
        tabDashBtn = createTabButton("গেটওয়ে ড্যাশবোর্ড", false);
        LinearLayout.LayoutParams tabLp1 = new LinearLayout.LayoutParams(0, dp(38), 1f);
        tabLp1.rightMargin = dp(6);
        LinearLayout.LayoutParams tabLp2 = new LinearLayout.LayoutParams(0, dp(38), 1f);
        tabLp2.leftMargin = dp(6);
        tabSmsBtn.setLayoutParams(tabLp1);
        tabDashBtn.setLayoutParams(tabLp2);

        tabSmsBtn.setOnClickListener(v -> showTab(0));
        tabDashBtn.setOnClickListener(v -> showTab(1));
        tabBar.addView(tabSmsBtn);
        tabBar.addView(tabDashBtn);
        root.addView(tabBar);

        View divider = new View(this);
        divider.setBackgroundColor(COL_BORDER);
        divider.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));
        root.addView(divider);

        // 3. CONTENT FRAME
        FrameLayout contentFrame = new FrameLayout(this);
        contentFrame.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // --- TAB 0: SMS AUTO-SYNC ---
        smsScrollView = new ScrollView(this);
        smsScrollView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout smsCol = new LinearLayout(this);
        smsCol.setOrientation(LinearLayout.VERTICAL);
        smsCol.setPadding(dp(14), dp(14), dp(14), dp(28));

        // Status Card
        LinearLayout statusCard = createCard();
        statusTitleView = new TextView(this);
        statusTitleView.setText("SMS অটো-ভেরিফিকেশন প্রস্তুত");
        statusTitleView.setTextSize(15.5f);
        statusTitleView.setTypeface(Typeface.DEFAULT_BOLD);
        statusTitleView.setTextColor(COL_INK);
        statusCard.addView(statusTitleView);

        statusSubView = new TextView(this);
        statusSubView.setText("নিচে আপনার NiloyPay ওয়েবসাইটের Webhook URL বসিয়ে সার্ভিস চালু করুন।");
        statusSubView.setTextSize(13f);
        statusSubView.setTextColor(COL_MUTED);
        statusSubView.setPadding(0, dp(4), 0, dp(10));
        statusCard.addView(statusSubView);

        statsCountView = new TextView(this);
        statsCountView.setText("Forwarded: 0  •  Failed: 0");
        statsCountView.setTextSize(12.5f);
        statsCountView.setTypeface(Typeface.MONOSPACE);
        statsCountView.setTextColor(COL_ACCENT_DARK);
        statsCountView.setBackground(roundedBox(COL_ACCENT_SOFT, Color.parseColor("#A7F3D0"), 8));
        statsCountView.setPadding(dp(10), dp(7), dp(10), dp(7));
        statusCard.addView(statsCountView);

        LinearLayout permRow = new LinearLayout(this);
        permRow.setOrientation(LinearLayout.HORIZONTAL);
        permRow.setPadding(0, dp(10), 0, 0);

        permBtn = createOutlineBtn("SMS পারমিশন দিন");
        permBtn.setOnClickListener(v -> requestNeededPermissions());
        LinearLayout.LayoutParams pLp1 = new LinearLayout.LayoutParams(0, dp(38), 1f);
        pLp1.rightMargin = dp(6);
        permBtn.setLayoutParams(pLp1);

        batteryBtn = createOutlineBtn("ব্যাটারি অপটিমাইজ অফ");
        batteryBtn.setOnClickListener(v -> requestIgnoreBatteryOptimization());
        LinearLayout.LayoutParams pLp2 = new LinearLayout.LayoutParams(0, dp(38), 1f);
        pLp2.leftMargin = dp(6);
        batteryBtn.setLayoutParams(pLp2);

        permRow.addView(permBtn);
        permRow.addView(batteryBtn);
        statusCard.addView(permRow);
        smsCol.addView(statusCard);

        // Configuration Card
        LinearLayout cfgCard = createCard();
        TextView cfgHeading = new TextView(this);
        cfgHeading.setText("সার্ভার ও Webhook কনফিগারেশন");
        cfgHeading.setTextSize(15f);
        cfgHeading.setTypeface(Typeface.DEFAULT_BOLD);
        cfgHeading.setTextColor(COL_INK);
        cfgHeading.setPadding(0, 0, 0, dp(10));
        cfgCard.addView(cfgHeading);

        cfgCard.addView(createFieldLabel("NiloyPay URL অথবা সম্পূর্ণ SMS Webhook URL"));
        urlInput = createInput("https://niloy-pay.onrender.com", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        cfgCard.addView(urlInput);

        TextView urlHint = new TextView(this);
        urlHint.setText("টিপস: অ্যাডমিন প্যানেল থেকে টোকেনসহ পুরো Webhook URL পেস্ট করলে টোকেন অটো বসে যাবে।");
        urlHint.setTextSize(11.5f);
        urlHint.setTextColor(COL_MUTED);
        urlHint.setPadding(0, dp(3), 0, dp(10));
        cfgCard.addView(urlHint);

        cfgCard.addView(createFieldLabel("SMS Secret Token (sms_...)"));
        tokenInput = createInput("sms_xxxxxxxxxxxxxxxxxxxx", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        tokenInput.setTypeface(Typeface.MONOSPACE);
        cfgCard.addView(tokenInput);

        cfgCard.addView(createFieldLabel("ডিভাইসের নাম"));
        deviceInput = createInput("My Android Phone", InputType.TYPE_CLASS_TEXT);
        cfgCard.addView(deviceInput);

        syncEnabledCheck = new CheckBox(this);
        syncEnabledCheck.setText("ব্যাকগ্রাউন্ডে অটো SMS ফরওয়ার্ড চালু রাখুন");
        syncEnabledCheck.setTextColor(COL_INK);
        syncEnabledCheck.setTextSize(13.5f);
        syncEnabledCheck.setPadding(0, dp(6), 0, dp(2));
        cfgCard.addView(syncEnabledCheck);

        mfsOnlyCheck = new CheckBox(this);
        mfsOnlyCheck.setText("শুধুমাত্র bKash / Nagad / Rocket / Upay পেমেন্ট SMS পাঠান");
        mfsOnlyCheck.setTextColor(COL_INK);
        mfsOnlyCheck.setTextSize(13.5f);
        mfsOnlyCheck.setPadding(0, dp(2), 0, dp(10));
        cfgCard.addView(mfsOnlyCheck);

        Button saveStartBtn = createPrimaryBtn("সেভ ও অটো-সিঙ্ক সার্ভিস চালু করুন");
        saveStartBtn.setOnClickListener(v -> handleSaveAndStart());
        cfgCard.addView(saveStartBtn);

        LinearLayout testRow = new LinearLayout(this);
        testRow.setOrientation(LinearLayout.HORIZONTAL);
        testRow.setPadding(0, dp(10), 0, 0);

        Button testConnBtn = createOutlineBtn("কানেকশন টেস্ট");
        testConnBtn.setOnClickListener(v -> handleTestConnection());
        LinearLayout.LayoutParams tLp1 = new LinearLayout.LayoutParams(0, dp(40), 1f);
        tLp1.rightMargin = dp(6);
        testConnBtn.setLayoutParams(tLp1);

        Button testSmsBtn = createOutlineBtn("টেস্ট SMS পাঠান");
        testSmsBtn.setOnClickListener(v -> handleSendTestSms());
        LinearLayout.LayoutParams tLp2 = new LinearLayout.LayoutParams(0, dp(40), 1f);
        tLp2.leftMargin = dp(6);
        testSmsBtn.setLayoutParams(tLp2);

        testRow.addView(testConnBtn);
        testRow.addView(testSmsBtn);
        cfgCard.addView(testRow);
        smsCol.addView(cfgCard);

        // Recent Logs Card
        LinearLayout logsCard = createCard();
        LinearLayout logsHead = new LinearLayout(this);
        logsHead.setOrientation(LinearLayout.HORIZONTAL);
        logsHead.setGravity(Gravity.CENTER_VERTICAL);
        logsHead.setPadding(0, 0, 0, dp(8));

        TextView logsHeading = new TextView(this);
        logsHeading.setText("সাম্প্রতিক ফরওয়ার্ড লগ");
        logsHeading.setTextSize(15f);
        logsHeading.setTypeface(Typeface.DEFAULT_BOLD);
        logsHeading.setTextColor(COL_INK);
        logsHeading.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        logsHead.addView(logsHeading);

        Button clearLogsBtn = createOutlineBtn("ক্লিয়ার");
        clearLogsBtn.setPadding(dp(12), dp(2), dp(12), dp(2));
        clearLogsBtn.setMinHeight(0);
        clearLogsBtn.setMinimumHeight(dp(30));
        clearLogsBtn.setOnClickListener(v -> {
            Prefs.clearLogs(this);
            refreshStatusAndLogs();
        });
        logsHead.addView(clearLogsBtn);
        logsCard.addView(logsHead);

        logsContainer = new LinearLayout(this);
        logsContainer.setOrientation(LinearLayout.VERTICAL);
        logsCard.addView(logsContainer);
        smsCol.addView(logsCard);

        smsScrollView.addView(smsCol);
        contentFrame.addView(smsScrollView);

        // --- TAB 1: BUILT-IN ADMIN DASHBOARD WEBVIEW ---
        dashContainer = new LinearLayout(this);
        dashContainer.setOrientation(LinearLayout.VERTICAL);
        dashContainer.setVisibility(View.GONE);
        dashContainer.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        webProgress.setMax(100);
        webProgress.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        webProgress.setVisibility(View.GONE);
        dashContainer.addView(webProgress);

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        CookieManager.getInstance().setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        }
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    webProgress.setVisibility(View.VISIBLE);
                    webProgress.setProgress(newProgress);
                } else {
                    webProgress.setVisibility(View.GONE);
                }
            }
        });
        dashContainer.addView(webView);
        contentFrame.addView(dashContainer);

        root.addView(contentFrame);
        setContentView(root);
    }

    private LinearLayout createCard() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBox(COL_SURFACE, COL_BORDER, 14));
        card.setPadding(dp(16), dp(16), dp(16), dp(16));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(14);
        card.setLayoutParams(lp);
        return card;
    }

    private Button createTabButton(String text, boolean active) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(13.5f);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        styleTabButton(b, active);
        return b;
    }

    private void styleTabButton(Button b, boolean active) {
        if (active) {
            b.setBackground(roundedBox(COL_ACCENT_SOFT, Color.parseColor("#A7F3D0"), 9));
            b.setTextColor(COL_ACCENT_DARK);
        } else {
            b.setBackground(roundedBox(COL_SUBTLE, 0, 9));
            b.setTextColor(COL_MUTED);
        }
    }

    private TextView createFieldLabel(String text) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(12.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setTextColor(COL_MUTED);
        tv.setPadding(0, dp(4), 0, dp(4));
        return tv;
    }

    private EditText createInput(String hint, int inputType) {
        EditText et = new EditText(this);
        et.setHint(hint);
        et.setInputType(inputType);
        et.setTextSize(14f);
        et.setTextColor(COL_INK);
        et.setHintTextColor(Color.parseColor("#94A3B8"));
        et.setBackground(roundedBox(COL_SURFACE, Color.parseColor("#CBD5E1"), 9));
        et.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(6);
        et.setLayoutParams(lp);
        return et;
    }

    private Button createPrimaryBtn(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(14f);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(Color.WHITE);
        b.setBackground(roundedBox(COL_ACCENT, 0, 10));
        b.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44)));
        return b;
    }

    private Button createOutlineBtn(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(13f);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(COL_INK);
        b.setBackground(roundedBox(COL_SURFACE, Color.parseColor("#CBD5E1"), 9));
        return b;
    }

    private void showTab(int index) {
        boolean isSms = (index == 0);
        smsScrollView.setVisibility(isSms ? View.VISIBLE : View.GONE);
        dashContainer.setVisibility(isSms ? View.GONE : View.VISIBLE);
        reloadWebBtn.setVisibility(isSms ? View.GONE : View.VISIBLE);
        styleTabButton(tabSmsBtn, isSms);
        styleTabButton(tabDashBtn, !isSms);

        if (!isSms) {
            String baseUrl = Prefs.getBaseUrl(this);
            if (baseUrl.isEmpty()) {
                Toast.makeText(this, "প্রথমে আপনার NiloyPay ওয়েবসাইট URL সেভ করুন", Toast.LENGTH_LONG).show();
                showTab(0);
                return;
            }
            String adminUrl = baseUrl + "/admin";
            if (!webLoadedOnce || (webView.getUrl() != null && !webView.getUrl().startsWith(baseUrl))) {
                webView.loadUrl(adminUrl);
                webLoadedOnce = true;
            }
        }
    }

    private void populateSavedConfig() {
        urlInput.setText(Prefs.getBaseUrl(this));
        tokenInput.setText(Prefs.getSmsToken(this));
        deviceInput.setText(Prefs.getDeviceName(this));
        syncEnabledCheck.setChecked(Prefs.isSyncEnabled(this));
        mfsOnlyCheck.setChecked(Prefs.isMfsOnly(this));
    }

    private boolean hasSmsPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestNeededPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        List<String> needed = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECEIVE_SMS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECEIVE_SMS);
        }
        if (checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.READ_SMS);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (needed.isEmpty()) {
            Toast.makeText(this, "সব প্রয়োজনীয় পারমিশন ইতিমধ্যেই দেওয়া আছে!", Toast.LENGTH_SHORT).show();
        } else {
            requestPermissions(needed.toArray(new String[0]), REQ_PERMS);
        }
    }

    @SuppressLint("BatteryLife")
    private void requestIgnoreBatteryOptimization() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && pm.isIgnoringBatteryOptimizations(getPackageName())) {
                Toast.makeText(this, "ব্যাটারি অপটিমাইজেশন ইতিমধ্যেই বন্ধ করা আছে!", Toast.LENGTH_SHORT).show();
                return;
            }
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "সেটিংস থেকে ব্যাটারি অপটিমাইজেশন বন্ধ করে দিন", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_PERMS) {
            if (hasSmsPermissions() && Prefs.isSyncEnabled(this) && !Prefs.getSmsToken(this).isEmpty()) {
                try {
                    SmsSyncService.start(this);
                } catch (Exception ignored) {
                }
            }
            refreshStatusAndLogs();
        }
    }

    private void handleSaveAndStart() {
        Prefs.saveConfig(
                this,
                urlInput.getText().toString(),
                tokenInput.getText().toString(),
                deviceInput.getText().toString(),
                syncEnabledCheck.isChecked(),
                mfsOnlyCheck.isChecked()
        );
        populateSavedConfig();

        if (Prefs.getBaseUrl(this).isEmpty() || Prefs.getSmsToken(this).isEmpty()) {
            Toast.makeText(this, "অনুগ্রহ করে Gateway URL এবং SMS Secret Token দিন", Toast.LENGTH_LONG).show();
            refreshStatusAndLogs();
            return;
        }

        if (!hasSmsPermissions()) {
            requestNeededPermissions();
        }

        if (Prefs.isSyncEnabled(this)) {
            try {
                SmsSyncService.start(this);
                Toast.makeText(this, "সেভ হয়েছে এবং ব্যাকগ্রাউন্ড SMS সিঙ্ক চালু হয়েছে!", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "সার্ভিস চালু করতে পারমিশন প্রয়োজন: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        } else {
            SmsSyncService.stop(this);
            Toast.makeText(this, "সেটিংস সেভ হয়েছে (SMS সিঙ্ক পজ করা আছে)", Toast.LENGTH_SHORT).show();
        }
        refreshStatusAndLogs();
    }

    private void handleTestConnection() {
        Prefs.saveConfig(
                this,
                urlInput.getText().toString(),
                tokenInput.getText().toString(),
                deviceInput.getText().toString(),
                syncEnabledCheck.isChecked(),
                mfsOnlyCheck.isChecked()
        );
        populateSavedConfig();
        Toast.makeText(this, "সার্ভার কানেকশন চেক করা হচ্ছে...", Toast.LENGTH_SHORT).show();

        ioExecutor.execute(() -> {
            WebhookClient.Result res = WebhookClient.testConnection(this);
            uiHandler.post(() -> Toast.makeText(this,
                    (res.ok ? "✓ " : "✕ ") + res.detail,
                    Toast.LENGTH_LONG).show());
        });
    }

    private void handleSendTestSms() {
        Prefs.saveConfig(
                this,
                urlInput.getText().toString(),
                tokenInput.getText().toString(),
                deviceInput.getText().toString(),
                syncEnabledCheck.isChecked(),
                mfsOnlyCheck.isChecked()
        );
        populateSavedConfig();
        Toast.makeText(this, "টেস্ট bKash SMS সার্ভারে পাঠানো হচ্ছে...", Toast.LENGTH_SHORT).show();

        final String randomTrx = "APK" + Long.toString(System.currentTimeMillis() % 10000000L, 36).toUpperCase();
        final String sampleMsg = "You have received Tk 100.00 from 01712345678. Ref APKTest. Fee Tk 0.00. Balance Tk 5,000.00. TrxID " + randomTrx;

        ioExecutor.execute(() -> {
            WebhookClient.Result res = WebhookClient.forwardSms(this, "bKash", sampleMsg, "TEST");
            uiHandler.post(() -> {
                String msg = res.ok
                        ? "✓ টেস্ট SMS সফলভাবে সার্ভারে পৌঁছেছে (" + res.status + ")"
                        : "✕ ব্যর্থ হয়েছে: " + res.detail;
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
                refreshStatusAndLogs();
            });
        });
    }

    private void refreshStatusAndLogs() {
        boolean smsOk = hasSmsPermissions();
        boolean configured = !Prefs.getBaseUrl(this).isEmpty() && !Prefs.getSmsToken(this).isEmpty();
        boolean active = Prefs.isSyncEnabled(this) && smsOk && configured && SmsSyncService.isRunning;

        if (active) {
            headerStatusPill.setText("ACTIVE");
            headerStatusPill.setTextColor(COL_ACCENT_DARK);
            headerStatusPill.setBackground(roundedBox(Color.WHITE, 0, 20));
            statusTitleView.setText("✓ অটো SMS ভেরিফিকেশন সক্রিয় আছে");
            statusTitleView.setTextColor(COL_ACCENT_DARK);
            statusSubView.setText("কানেক্টেড সার্ভার: " + Prefs.getBaseUrl(this));
        } else if (!smsOk) {
            headerStatusPill.setText("NO PERM");
            headerStatusPill.setTextColor(COL_ERR_TEXT);
            headerStatusPill.setBackground(roundedBox(COL_ERR_SOFT, 0, 20));
            statusTitleView.setText("SMS পারমিশন প্রয়োজন");
            statusTitleView.setTextColor(COL_ERR_TEXT);
            statusSubView.setText("অটোমেটিক bKash/Nagad SMS পড়ার জন্য নিচের 'SMS পারমিশন দিন' বাটনে চাপুন।");
        } else if (!configured) {
            headerStatusPill.setText("SETUP");
            headerStatusPill.setTextColor(COL_WARN_TEXT);
            headerStatusPill.setBackground(roundedBox(COL_WARN_SOFT, 0, 20));
            statusTitleView.setText("সেটআপ বাকি আছে");
            statusTitleView.setTextColor(COL_INK);
            statusSubView.setText("NiloyPay অ্যাডমিন প্যানেলের 'Android SMS' ট্যাব থেকে Webhook URL কপি করে নিচে বসান।");
        } else {
            headerStatusPill.setText("PAUSED");
            headerStatusPill.setTextColor(COL_WARN_TEXT);
            headerStatusPill.setBackground(roundedBox(COL_WARN_SOFT, 0, 20));
            statusTitleView.setText("SMS অটো-সিঙ্ক বন্ধ আছে");
            statusTitleView.setTextColor(COL_INK);
            statusSubView.setText("চালু করতে 'সেভ ও অটো-সিঙ্ক সার্ভিস চালু করুন' বাটনে চাপুন।");
        }

        permBtn.setText(smsOk ? "✓ SMS পারমিশন OK" : "SMS পারমিশন দিন");
        statsCountView.setText("Forwarded: " + Prefs.getForwardedCount(this) + "   •   Failed: " + Prefs.getFailedCount(this));

        // Render recent logs
        logsContainer.removeAllViews();
        JSONArray logs = Prefs.getLogs(this);
        if (logs.length() == 0) {
            TextView empty = new TextView(this);
            empty.setText("এখনো কোনো SMS ফরওয়ার্ড হয়নি। কানেকশন সেটআপ করে 'টেস্ট SMS পাঠান' বাটনে চেক করুন।");
            empty.setTextSize(13f);
            empty.setTextColor(COL_MUTED);
            empty.setPadding(0, dp(8), 0, dp(4));
            logsContainer.addView(empty);
            return;
        }

        for (int i = 0; i < logs.length(); i++) {
            try {
                JSONObject item = logs.getJSONObject(i);
                LinearLayout row = new LinearLayout(this);
                row.setOrientation(LinearLayout.VERTICAL);
                boolean ok = item.optBoolean("ok", false);
                row.setBackground(roundedBox(ok ? COL_SUBTLE : COL_ERR_SOFT, COL_BORDER, 9));
                row.setPadding(dp(11), dp(9), dp(11), dp(9));
                LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rlp.bottomMargin = dp(8);
                row.setLayoutParams(rlp);

                String inv = item.optString("invoice", "");
                String badgeText = item.optString("status", ok ? "OK" : "ERR")
                        + (inv.isEmpty() ? "" : (" • " + inv));

                TextView top = new TextView(this);
                top.setText(item.optString("time") + "  |  " + item.optString("sender") + "  →  " + badgeText);
                top.setTextSize(12f);
                top.setTypeface(Typeface.DEFAULT_BOLD);
                top.setTextColor(ok ? COL_ACCENT_DARK : COL_ERR_TEXT);
                row.addView(top);

                TextView msg = new TextView(this);
                msg.setText(item.optString("snippet"));
                msg.setTextSize(12f);
                msg.setTextColor(COL_MUTED);
                msg.setPadding(0, dp(3), 0, 0);
                row.addView(msg);

                logsContainer.addView(row);
            } catch (Exception ignored) {
            }
        }
    }
}
