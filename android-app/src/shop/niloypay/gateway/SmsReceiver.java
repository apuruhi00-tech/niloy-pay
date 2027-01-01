package shop.niloypay.gateway;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class SmsReceiver extends BroadcastReceiver {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) {
            return;
        }
        if (!Prefs.isSyncEnabled(context)) {
            return;
        }

        SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (messages == null || messages.length == 0) {
            return;
        }

        // Reassemble multi-part SMS segments by originating sender
        final Map<String, StringBuilder> grouped = new LinkedHashMap<>();
        for (SmsMessage sms : messages) {
            if (sms == null) continue;
            String addr = sms.getOriginatingAddress();
            if (addr == null) addr = "Unknown";
            String bodyPart = sms.getMessageBody();
            if (bodyPart == null) bodyPart = "";
            StringBuilder sb = grouped.get(addr);
            if (sb == null) {
                sb = new StringBuilder();
                grouped.put(addr, sb);
            }
            sb.append(bodyPart);
        }

        String simSlot = "";
        Bundle extras = intent.getExtras();
        if (extras != null) {
            int sub = extras.getInt("subscription", extras.getInt("slot", -1));
            if (sub >= 0) simSlot = "SIM " + sub;
        }
        final String finalSim = simSlot;
        final boolean mfsOnly = Prefs.isMfsOnly(context);
        final Context appCtx = context.getApplicationContext();
        final PendingResult pendingResult = goAsync();

        EXECUTOR.execute(() -> {
            try {
                for (Map.Entry<String, StringBuilder> entry : grouped.entrySet()) {
                    String sender = entry.getKey();
                    String fullBody = entry.getValue().toString().trim();
                    if (fullBody.isEmpty()) continue;

                    if (mfsOnly && !WebhookClient.isMfsPaymentSms(sender, fullBody)) {
                        continue;
                    }
                    WebhookClient.forwardSms(appCtx, sender, fullBody, finalSim);
                }
            } finally {
                pendingResult.finish();
            }
        });
    }
}
