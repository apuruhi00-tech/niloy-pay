package shop.niloypay.gateway;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class Prefs {
    private static final String PREF_NAME = "niloypay_gateway_prefs";
    private static final String KEY_BASE_URL = "base_url";
    private static final String KEY_SMS_TOKEN = "sms_token";
    private static final String KEY_DEVICE_NAME = "device_name";
    private static final String KEY_SYNC_ENABLED = "sync_enabled";
    private static final String KEY_MFS_ONLY = "mfs_only";
    private static final String KEY_FORWARDED_COUNT = "forwarded_count";
    private static final String KEY_FAILED_COUNT = "failed_count";
    private static final String KEY_LOGS = "sync_logs_json";

    public static final String ACTION_LOG_UPDATED = "shop.niloypay.gateway.LOG_UPDATED";

    private static SharedPreferences sp(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static String getBaseUrl(Context ctx) {
        return sp(ctx).getString(KEY_BASE_URL, "https://niloy-pay.onrender.com");
    }

    public static String getSmsToken(Context ctx) {
        return sp(ctx).getString(KEY_SMS_TOKEN, "");
    }

    public static String getDeviceName(Context ctx) {
        String fallback = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        return sp(ctx).getString(KEY_DEVICE_NAME, fallback);
    }

    public static boolean isSyncEnabled(Context ctx) {
        return sp(ctx).getBoolean(KEY_SYNC_ENABLED, true);
    }

    public static boolean isMfsOnly(Context ctx) {
        return sp(ctx).getBoolean(KEY_MFS_ONLY, true);
    }

    public static int getForwardedCount(Context ctx) {
        return sp(ctx).getInt(KEY_FORWARDED_COUNT, 0);
    }

    public static int getFailedCount(Context ctx) {
        return sp(ctx).getInt(KEY_FAILED_COUNT, 0);
    }

    /**
     * Accepts either a base URL (https://niloy-pay.onrender.com) OR a full webhook URL copied from
     * the NiloyPay Admin panel (https://niloy-pay.onrender.com/api/sms/webhook?token=sms_xxxx),
     * automatically splitting out the clean base URL and secret token.
     */
    public static void saveConfig(Context ctx, String rawUrl, String rawToken, String deviceName, boolean syncEnabled, boolean mfsOnly) {
        String url = rawUrl == null ? "" : rawUrl.trim();
        String token = rawToken == null ? "" : rawToken.trim();

        if (!url.isEmpty()) {
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                url = "https://" + url;
            }
            try {
                Uri parsed = Uri.parse(url);
                String qToken = parsed.getQueryParameter("token");
                if (qToken != null && !qToken.trim().isEmpty() && token.isEmpty()) {
                    token = qToken.trim();
                }
                String scheme = parsed.getScheme() != null ? parsed.getScheme() : "https";
                String authority = parsed.getAuthority();
                if (authority != null && !authority.isEmpty()) {
                    url = scheme + "://" + authority;
                }
            } catch (Exception ignored) {
            }
            while (url.endsWith("/")) {
                url = url.substring(0, url.length() - 1);
            }
        }

        String dev = (deviceName == null || deviceName.trim().isEmpty())
                ? (Build.MANUFACTURER + " " + Build.MODEL).trim()
                : deviceName.trim();

        sp(ctx).edit()
                .putString(KEY_BASE_URL, url)
                .putString(KEY_SMS_TOKEN, token)
                .putString(KEY_DEVICE_NAME, dev)
                .putBoolean(KEY_SYNC_ENABLED, syncEnabled)
                .putBoolean(KEY_MFS_ONLY, mfsOnly)
                .apply();
    }

    public static String getWebhookEndpoint(Context ctx) {
        String base = getBaseUrl(ctx);
        String token = getSmsToken(ctx);
        if (base.isEmpty()) return "";
        if (token.isEmpty()) return base + "/api/sms/webhook";
        return base + "/api/sms/webhook?token=" + Uri.encode(token);
    }

    public static synchronized void addLog(Context ctx, String sender, String snippet, boolean ok, int httpCode, String statusText, String matchedInvoice) {
        try {
            SharedPreferences prefs = sp(ctx);
            JSONArray current = new JSONArray(prefs.getString(KEY_LOGS, "[]"));
            JSONObject entry = new JSONObject();
            String now = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
            entry.put("time", now);
            entry.put("sender", sender == null ? "" : sender);
            entry.put("snippet", snippet == null ? "" : snippet);
            entry.put("ok", ok);
            entry.put("code", httpCode);
            entry.put("status", statusText == null ? "" : statusText);
            entry.put("invoice", matchedInvoice == null ? "" : matchedInvoice);

            JSONArray next = new JSONArray();
            next.put(entry);
            int limit = Math.min(current.length(), 29);
            for (int i = 0; i < limit; i++) {
                next.put(current.get(i));
            }

            SharedPreferences.Editor ed = prefs.edit().putString(KEY_LOGS, next.toString());
            if (ok) {
                ed.putInt(KEY_FORWARDED_COUNT, prefs.getInt(KEY_FORWARDED_COUNT, 0) + 1);
            } else {
                ed.putInt(KEY_FAILED_COUNT, prefs.getInt(KEY_FAILED_COUNT, 0) + 1);
            }
            ed.apply();
        } catch (Exception ignored) {
        }
    }

    public static JSONArray getLogs(Context ctx) {
        try {
            return new JSONArray(sp(ctx).getString(KEY_LOGS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static void clearLogs(Context ctx) {
        sp(ctx).edit().putString(KEY_LOGS, "[]").apply();
    }
}
