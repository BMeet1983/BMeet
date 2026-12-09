package com.brightcareertech.bmeet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Lightweight Native Android Background Call Listener for BTalk.
 * Runs cleanly even when the phone screen is LOCKED or another app is open,
 * waking the screen and firing a high-priority full-screen incoming call alert
 * with native ringtone & vibration whenever a BTalk Audio or Video call arrives!
 */
public class BTalkCallService extends Service {
    public static final String PREFS_NAME = "btalk_bg_service";
    public static final String KEY_TOKEN = "auth_token";
    public static final String KEY_SERVER = "server_url";
    public static final String EXTRA_INCOMING_CALL_JSON = "btalk_incoming_call_json";

    private static final String CH_SERVICE = "btalk_bg_keepalive";
    private static final String CH_CALL = "btalk_incoming_calls_v2";
    private static final int NOTIF_ID_SERVICE = 7001;
    private static final int NOTIF_ID_CALL = 7002;

    private volatile boolean running = false;
    private Thread pollThread = null;
    private final Set<String> alertedCallIds = new HashSet<>();

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification fgNotif = buildServiceNotification();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID_SERVICE, fgNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_ID_SERVICE, fgNotif);
            }
        } catch (Exception ignored) {
            try { startForeground(NOTIF_ID_SERVICE, fgNotif); } catch (Exception ignored2) {}
        }

        if (!running) {
            running = true;
            pollThread = new Thread(this::pollLoop, "BTalkCallPoll");
            pollThread.start();
        }
        return START_STICKY;
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel bgCh = new NotificationChannel(
            CH_SERVICE,
            "BTalk Background Call Service",
            NotificationManager.IMPORTANCE_MIN
        );
        bgCh.setDescription("Keeps BTalk ready to receive calls when screen is locked");
        bgCh.setShowBadge(false);
        nm.createNotificationChannel(bgCh);

        NotificationChannel callCh = new NotificationChannel(
            CH_CALL,
            "BTalk Incoming Calls",
            NotificationManager.IMPORTANCE_HIGH
        );
        callCh.setDescription("Incoming BTalk audio and video calls");
        callCh.enableVibration(true);
        callCh.setVibrationPattern(new long[]{0, 450, 250, 450, 250, 450});
        callCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        Uri ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        callCh.setSound(ringUri, attrs);
        nm.createNotificationChannel(callCh);
    }

    private Notification buildServiceNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this, 0, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        return new NotificationCompat.Builder(this, CH_SERVICE)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("BTalk")
            .setContentText("কল ও মেসেজ রিসিভ করার জন্য সচল আছে")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(pi)
            .build();
    }

    private void pollLoop() {
        while (running) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String token = prefs.getString(KEY_TOKEN, "");
                String server = prefs.getString(KEY_SERVER, "https://btalk-bctpl.netlify.app");
                if (token != null && !token.trim().isEmpty()) {
                    checkIncomingCalls(server, token.trim());
                }
            } catch (Exception ignored) {}

            try {
                Thread.sleep(2500L);
            } catch (InterruptedException e) {
                break;
            }
        }
    }

    private void checkIncomingCalls(String serverBase, String token) {
        HttpURLConnection conn = null;
        try {
            String base = serverBase.endsWith("/") ? serverBase.substring(0, serverBase.length() - 1) : serverBase;
            URL url = new URL(base + "/api/btalk/sync");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(4500);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");
            int code = conn.getResponseCode();
            if (code != 200) return;

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            JSONObject json = new JSONObject(sb.toString());
            JSONArray calls = json.optJSONArray("incomingCalls");
            if (calls == null || calls.length() == 0) return;

            JSONObject first = calls.optJSONObject(0);
            if (first == null) return;
            JSONObject callObj = first.optJSONObject("call");
            if (callObj == null) return;
            String callId = callObj.optString("id", "");
            if (callId.isEmpty() || alertedCallIds.contains(callId)) return;
            alertedCallIds.add(callId);
            if (alertedCallIds.size() > 80) alertedCallIds.clear();

            // Only wake/notify when screen is locked or app is not in foreground
            if (!MainActivity.isAppInForeground()) {
                String mode = callObj.optString("mode", "voice");
                boolean isVideo = "video".equalsIgnoreCase(mode) || "group-video".equalsIgnoreCase(mode);
                String callerName = first.optString("conversationTitle", callObj.optString("callerName", "BTalk Call"));
                fireIncomingCallAlert(callerName, isVideo, first.toString());
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void fireIncomingCallAlert(String callerName, boolean isVideo, String payloadJson) {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) {
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock wl = pm.newWakeLock(
                    PowerManager.FULL_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                    "btalk:incoming_call_wake"
                );
                wl.acquire(12000L);
            }
        } catch (Exception ignored) {}

        Intent callIntent = new Intent(this, MainActivity.class);
        callIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        callIntent.putExtra(EXTRA_INCOMING_CALL_JSON, payloadJson);

        PendingIntent fullScreenPi = PendingIntent.getActivity(
            this, 7002, callIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Uri ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CH_CALL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(callerName)
            .setContentText(isVideo ? "📹 BTalk ভিডিও কল আসছে..." : "📞 BTalk অডিও কল আসছে...")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setOngoing(true)
            .setSound(ringUri)
            .setVibrate(new long[]{0, 450, 250, 450, 250, 450})
            .setTimeoutAfter(35000L)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIF_ID_CALL, nb.build());
        }
        try {
            startActivity(callIntent);
        } catch (Exception ignored) {}
    }

    public static void cancelIncomingCallNotification(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIF_ID_CALL);
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        running = false;
        if (pollThread != null) pollThread.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
