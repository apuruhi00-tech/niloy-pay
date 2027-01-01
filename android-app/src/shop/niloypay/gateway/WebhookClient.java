package shop.niloypay.gateway;

import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public final class WebhookClient {

    public static final class Result {
        public final boolean ok;
        public final int httpCode;
        public final String status;
        public final String matchedInvoice;
        public final String detail;

        public Result(boolean ok, int httpCode, String status, String matchedInvoice, String detail) {
            this.ok = ok;
            this.httpCode = httpCode;
            this.status = status;
            this.matchedInvoice = matchedInvoice;
            this.detail = detail;
        }
    }

    public static boolean isMfsPaymentSms(String sender, String body) {
        String s = sender == null ? "" : sender.toLowerCase(Locale.US);
        String m = body == null ? "" : body.toLowerCase(Locale.US);

        // Skip OTP / security PIN alerts
        if (m.contains("otp") || m.contains("verification code") || m.contains("do not share your pin")) {
            return false;
        }

        boolean knownSender = s.contains("bkash")
                || s.contains("nagad")
                || s.contains("16216")
                || s.contains("rocket")
                || s.contains("dbbl")
                || s.contains("upay");

        boolean looksLikeMfsPayment = (m.contains("trxid") || m.contains("txnid") || m.contains("received"))
                && (m.contains("tk") || m.contains("bdt") || m.contains("amount"));

        return knownSender || looksLikeMfsPayment;
    }

    public static Result testConnection(Context ctx) {
        String endpoint = Prefs.getWebhookEndpoint(ctx);
        String token = Prefs.getSmsToken(ctx);
        if (endpoint.isEmpty() || token.isEmpty()) {
            return new Result(false, 0, "NOT_CONFIGURED", "", "আগে Gateway URL এবং SMS Secret Token দিন");
        }

        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(12000);
            conn.setRequestProperty("X-SMS-TOKEN", token);
            conn.setRequestProperty("User-Agent", "NiloyPay-Android/1.0");

            int code = conn.getResponseCode();
            String respText = readStream(code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream());
            if (code == 200) {
                return new Result(true, code, "CONNECTED", "", "সার্ভারের সাথে কানেকশন সফল হয়েছে!");
            }
            if (code == 401) {
                return new Result(false, code, "UNAUTHORIZED", "", "SMS Secret Token মিলছে না (HTTP 401)");
            }
            return new Result(false, code, "HTTP_" + code, "", respText.isEmpty() ? ("HTTP " + code) : respText);
        } catch (Exception e) {
            return new Result(false, 0, "NETWORK_ERROR", "", e.getMessage() != null ? e.getMessage() : "Connection failed");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static Result forwardSms(Context ctx, String sender, String message, String simSlot) {
        String endpoint = Prefs.getWebhookEndpoint(ctx);
        String token = Prefs.getSmsToken(ctx);
        String device = Prefs.getDeviceName(ctx);

        if (endpoint.isEmpty() || token.isEmpty()) {
            Result r = new Result(false, 0, "NO_TOKEN", "", "Gateway URL বা SMS Token সেট করা নেই");
            recordAndNotify(ctx, sender, message, r);
            return r;
        }

        int maxAttempts = 3;
        Result lastResult = new Result(false, 0, "ERROR", "", "Unknown error");

        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            HttpURLConnection conn = null;
            try {
                JSONObject payload = new JSONObject();
                payload.put("sender", sender == null ? "" : sender);
                payload.put("message", message == null ? "" : message);
                payload.put("device", device);
                payload.put("sim", simSlot == null ? "" : simSlot);

                byte[] bodyBytes = payload.toString().getBytes(StandardCharsets.UTF_8);

                URL url = new URL(endpoint);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(12000);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                conn.setRequestProperty("X-SMS-TOKEN", token);
                conn.setRequestProperty("User-Agent", "NiloyPay-Android/1.0");
                conn.setFixedLengthStreamingMode(bodyBytes.length);

                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bodyBytes);
                    os.flush();
                }

                int code = conn.getResponseCode();
                String respText = readStream(code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream());

                if (code >= 200 && code < 300) {
                    String status = "FORWARDED";
                    String matchedInv = "";
                    try {
                        JSONObject json = new JSONObject(respText);
                        status = json.optString("status", json.optBoolean("duplicate") ? "DUPLICATE" : "FORWARDED");
                        matchedInv = json.optString("matched_invoice_id", "");
                        if ("null".equals(matchedInv)) matchedInv = "";
                    } catch (Exception ignored) {
                    }
                    lastResult = new Result(true, code, status, matchedInv, respText);
                    break;
                } else {
                    lastResult = new Result(false, code, "HTTP_" + code, "", respText);
                    if (code == 400 || code == 401 || code == 403) {
                        break; // Do not retry auth/validation errors
                    }
                }
            } catch (Exception e) {
                lastResult = new Result(false, 0, "RETRY_FAIL", "", e.getMessage() != null ? e.getMessage() : "Network error");
            } finally {
                if (conn != null) conn.disconnect();
            }

            if (attempt < maxAttempts) {
                try {
                    Thread.sleep(attempt * 2000L);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
        }

        recordAndNotify(ctx, sender, message, lastResult);
        return lastResult;
    }

    private static void recordAndNotify(Context ctx, String sender, String message, Result r) {
        String cleanMsg = message == null ? "" : message.replace('\n', ' ').trim();
        if (cleanMsg.length() > 110) cleanMsg = cleanMsg.substring(0, 110) + "...";
        Prefs.addLog(ctx, sender, cleanMsg, r.ok, r.httpCode, r.status, r.matchedInvoice);

        Intent broadcast = new Intent(Prefs.ACTION_LOG_UPDATED);
        broadcast.setPackage(ctx.getPackageName());
        ctx.sendBroadcast(broadcast);
    }

    private static String readStream(InputStream is) {
        if (is == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line);
                if (sb.length() > 400) break;
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }
}
