package com.brightcareertech.bmeet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * BTalk Smart Background Notification & Incoming Call Service.
 * - Approved Android Notification Channels: Incoming Calls, Messages, Missed Calls, App Updates
 * - Respects Android notification permissions, Android 14+ full-screen intent permission & lock-screen privacy
 * - Prevents duplicate notifications across restarts and clears stale ringing call notifications automatically
 */
public class BTalkCallService extends Service {
    public static final String PREFS_NAME = "btalk_bg_service";
    public static final String KEY_TOKEN = "auth_token";
    public static final String KEY_SERVER = "server_url";
    public static final String KEY_HIDE_SENSITIVE = "hide_lock_sensitive";
    public static final String KEY_LANG = "notif_lang";
    private static final String KEY_SEEN_CALLS = "seen_call_ids_v2";
    private static final String KEY_SEEN_MSGS = "seen_msg_ids_v2";
    private static final String KEY_SEEN_MISSED = "seen_missed_ids_v2";
    private static final String KEY_NOTIFIED_UPDATE_VER = "notified_update_ver_code";

    public static final String EXTRA_INCOMING_CALL_JSON = "btalk_incoming_call_json";
    public static final String EXTRA_NOTIF_ACTION = "btalk_notif_action";
    public static final String EXTRA_CONV_ID = "btalk_notif_conv_id";
    public static final String EXTRA_UPDATE_URL = "btalk_notif_update_url";

    public static final String CH_SERVICE = "btalk_bg_keepalive";
    public static final String CH_CALL = "btalk_incoming_calls_v2";
    public static final String CH_MESSAGES = "btalk_messages_v2";
    public static final String CH_MISSED = "btalk_missed_calls_v2";
    public static final String CH_UPDATES = "btalk_updates_v2";

    private static final int NOTIF_ID_SERVICE = 7001;
    private static final int NOTIF_ID_CALL = 7002;
    private static final int NOTIF_ID_MSG_BASE = 7100;
    private static final int NOTIF_ID_MISSED_BASE = 7200;
    private static final int NOTIF_ID_UPDATE = 7300;

    private volatile boolean running = false;
    private Thread pollThread = null;
    private String activeRingingCallId = "";
    private long lastUpdateCheckAt = 0L;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannels(this);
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
            pollThread = new Thread(this::pollLoop, "BTalkSmartNotifPoll");
            pollThread.start();
        }
        return START_STICKY;
    }

    public static void createNotificationChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel bgCh = new NotificationChannel(
            CH_SERVICE,
            "BTalk Background Sync",
            NotificationManager.IMPORTANCE_MIN
        );
        bgCh.setDescription("Keeps BTalk ready to deliver calls and messages");
        bgCh.setShowBadge(false);
        nm.createNotificationChannel(bgCh);

        NotificationChannel callCh = new NotificationChannel(
            CH_CALL,
            "BTalk Incoming Calls",
            NotificationManager.IMPORTANCE_HIGH
        );
        callCh.setDescription("High-priority alerts for incoming BTalk voice and video calls");
        callCh.enableVibration(true);
        callCh.setVibrationPattern(new long[]{0, 450, 250, 450, 250, 450});
        callCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        Uri ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        callCh.setSound(ringUri, attrs);
        nm.createNotificationChannel(callCh);

        NotificationChannel msgCh = new NotificationChannel(
            CH_MESSAGES,
            "BTalk Messages",
            NotificationManager.IMPORTANCE_HIGH
        );
        msgCh.setDescription("Notifications for new BTalk chat messages");
        msgCh.enableVibration(true);
        msgCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(msgCh);

        NotificationChannel missedCh = new NotificationChannel(
            CH_MISSED,
            "BTalk Missed Calls",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        missedCh.setDescription("Notifications for missed BTalk voice and video calls");
        missedCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(missedCh);

        NotificationChannel updCh = new NotificationChannel(
            CH_UPDATES,
            "BTalk App Updates",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        updCh.setDescription("Notifications when a new BTalk app version is available");
        updCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(updCh);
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
            .setContentText("Connected for messages & calls")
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
                    pollSmartSync(server, token.trim(), prefs);
                }
            } catch (Exception ignored) {}

            try {
                Thread.sleep(3000L);
            } catch (InterruptedException e) {
                break;
            }
        }
    }

    private Set<String> loadSeenSet(SharedPreferences prefs, String key) {
        Set<String> raw = prefs.getStringSet(key, null);
        return raw == null ? new HashSet<>() : new HashSet<>(raw);
    }

    private void saveSeenSet(SharedPreferences prefs, String key, Set<String> set) {
        if (set.size() > 120) {
            Set<String> trimmed = new HashSet<>();
            int count = 0;
            for (String s : set) {
                if (count++ >= 60) trimmed.add(s);
            }
            set = trimmed;
        }
        prefs.edit().putStringSet(key, set).apply();
    }

    private void pollSmartSync(String serverBase, String token, SharedPreferences prefs) {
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
            if (conn.getResponseCode() != 200) return;

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            JSONObject json = new JSONObject(sb.toString());
            boolean hideSensitive = prefs.getBoolean(KEY_HIDE_SENSITIVE, true);
            boolean notificationsOn = NotificationManagerCompat.from(this).areNotificationsEnabled();

            // 1. Incoming Calls + Automatic Cancellation when answered/declined/cancelled/missed!
            JSONArray calls = json.optJSONArray("incomingCalls");
            Set<String> currentActiveIds = new HashSet<>();
            if (calls != null) {
                for (int i = 0; i < calls.length(); i++) {
                    JSONObject item = calls.optJSONObject(i);
                    JSONObject callObj = item != null ? item.optJSONObject("call") : null;
                    if (callObj != null) {
                        String cid = callObj.optString("id", "");
                        if (!cid.isEmpty()) currentActiveIds.add(cid);
                    }
                }
            }
            if (!activeRingingCallId.isEmpty() && !currentActiveIds.contains(activeRingingCallId)) {
                cancelIncomingCallNotification(this);
                activeRingingCallId = "";
            }
            if (notificationsOn && calls != null && calls.length() > 0 && !MainActivity.isAppInForeground()) {
                JSONObject first = calls.optJSONObject(0);
                JSONObject callObj = first != null ? first.optJSONObject("call") : null;
                String callId = callObj != null ? callObj.optString("id", "") : "";
                Set<String> seenCalls = loadSeenSet(prefs, KEY_SEEN_CALLS);
                if (!callId.isEmpty() && !seenCalls.contains(callId)) {
                    seenCalls.add(callId);
                    saveSeenSet(prefs, KEY_SEEN_CALLS, seenCalls);
                    activeRingingCallId = callId;
                    String mode = callObj.optString("mode", "voice");
                    boolean isVideo = "video".equalsIgnoreCase(mode) || "group-video".equalsIgnoreCase(mode);
                    String callerName = first.optString("conversationTitle", callObj.optString("callerName", "BTalk Call"));
                    fireIncomingCallAlert(callerName, isVideo, first.toString(), hideSensitive);
                }
            }

            // 2. Missed Calls Notifications (Respecting Lock-Screen Privacy & Zero Duplicates)
            JSONArray missed = json.optJSONArray("missedCalls");
            if (notificationsOn && missed != null && missed.length() > 0) {
                Set<String> seenMissed = loadSeenSet(prefs, KEY_SEEN_MISSED);
                boolean changed = false;
                for (int i = 0; i < missed.length(); i++) {
                    JSONObject mc = missed.optJSONObject(i);
                    if (mc == null) continue;
                    String mid = mc.optString("id", "");
                    if (mid.isEmpty() || seenMissed.contains(mid)) continue;
                    seenMissed.add(mid);
                    changed = true;
                    // Cancel any ringing call notification for this call
                    if (mid.equals(activeRingingCallId)) {
                        cancelIncomingCallNotification(this);
                        activeRingingCallId = "";
                    }
                    if (!MainActivity.isAppInForeground()) {
                        String caller = mc.optString("callerName", "BTalk Contact");
                        String convId = mc.optString("conversationId", "");
                        String mode = mc.optString("mode", "voice");
                        boolean isVid = "video".equalsIgnoreCase(mode) || "group-video".equalsIgnoreCase(mode);
                        fireMissedCallNotification(mid, caller, isVid, convId, hideSensitive);
                    }
                }
                if (changed) saveSeenSet(prefs, KEY_SEEN_MISSED, seenMissed);
            }

            // 3. New Message Notifications (When app is backgrounded or screen locked, zero duplicates!)
            JSONArray msgs = json.optJSONArray("unreadMessages");
            if (notificationsOn && msgs != null && msgs.length() > 0) {
                Set<String> seenMsgs = loadSeenSet(prefs, KEY_SEEN_MSGS);
                boolean changed = false;
                for (int i = 0; i < msgs.length(); i++) {
                    JSONObject m = msgs.optJSONObject(i);
                    if (m == null) continue;
                    String msgId = m.optString("id", "");
                    if (msgId.isEmpty() || seenMsgs.contains(msgId)) continue;
                    seenMsgs.add(msgId);
                    changed = true;
                    if (!MainActivity.isAppInForeground()) {
                        String sender = m.optString("senderName", "BTalk");
                        String preview = m.optString("preview", "New message");
                        String convId = m.optString("conversationId", "");
                        fireMessageNotification(msgId, sender, preview, convId, hideSensitive);
                    }
                }
                if (changed) saveSeenSet(prefs, KEY_SEEN_MSGS, seenMsgs);
            }

            // 4. App Update Notification (Checks GitHub public/version.json + sync appUpdate every 15m; never duplicates!)
            long now = System.currentTimeMillis();
            if (notificationsOn && (now - lastUpdateCheckAt) > 15L * 60L * 1000L) {
                lastUpdateCheckAt = now;
                JSONObject upd = fetchPublicVersionJson();
                if (upd == null) upd = json.optJSONObject("appUpdate");
                if (upd != null) {
                    int remoteVerCode = upd.optInt("versionCode", 0);
                    String remoteVer = upd.optString("version", "");
                    String dlUrl = upd.optString("downloadUrl", "https://btalk-bctpl.netlify.app/download/btalk.apk");
                    int localVerCode = getLocalVersionCode();
                    int alreadyNotified = prefs.getInt(KEY_NOTIFIED_UPDATE_VER, 0);
                    if (remoteVerCode > localVerCode && remoteVerCode > alreadyNotified) {
                        prefs.edit().putInt(KEY_NOTIFIED_UPDATE_VER, remoteVerCode).apply();
                        fireAppUpdateNotification(remoteVer, dlUrl);
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private JSONObject fetchPublicVersionJson() {
        HttpURLConnection vConn = null;
        try {
            URL url = new URL("https://raw.githubusercontent.com/BMeet1983/BMeet/main/public/version.json?t=" + System.currentTimeMillis());
            vConn = (HttpURLConnection) url.openConnection();
            vConn.setRequestMethod("GET");
            vConn.setConnectTimeout(4000);
            vConn.setReadTimeout(4000);
            if (vConn.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(vConn.getInputStream()))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            return new JSONObject(sb.toString());
        } catch (Exception ignored) {
            return null;
        } finally {
            if (vConn != null) vConn.disconnect();
        }
    }

    private int getLocalVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return (int) pi.getLongVersionCode();
            }
            @SuppressWarnings("deprecation")
            int vc = pi.versionCode;
            return vc;
        } catch (Exception e) {
            return 0;
        }
    }

    private void fireIncomingCallAlert(String callerName, boolean isVideo, String payloadJson, boolean hideSensitive) {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) {
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock wl = pm.newWakeLock(
                    PowerManager.FULL_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                    "btalk:incoming_call_wake"
                );
                wl.acquire(10000L);
            }
        } catch (Exception ignored) {}

        Intent callIntent = new Intent(this, MainActivity.class);
        callIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        callIntent.putExtra(EXTRA_NOTIF_ACTION, "incoming-call");
        callIntent.putExtra(EXTRA_INCOMING_CALL_JSON, payloadJson);

        PendingIntent fullScreenPi = PendingIntent.getActivity(
            this, NOTIF_ID_CALL, callIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification publicRedacted = new NotificationCompat.Builder(this, CH_CALL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("BTalk")
            .setContentText(isVideo ? "Incoming video call" : "Incoming voice call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .build();

        Uri ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CH_CALL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(hideSensitive ? "BTalk" : callerName)
            .setContentText(isVideo ? "Incoming BTalk Video Call" : "Incoming BTalk Voice Call")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(hideSensitive ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC)
            .setPublicVersion(publicRedacted)
            .setAutoCancel(true)
            .setOngoing(true)
            .setSound(ringUri)
            .setVibrate(new long[]{0, 450, 250, 450, 250, 450})
            .setTimeoutAfter(40000L)
            .setContentIntent(fullScreenPi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            boolean allowFullScreen = true;
            if (Build.VERSION.SDK_INT >= 34) {
                try { allowFullScreen = nm.canUseFullScreenIntent(); } catch (Exception ignored) {}
            }
            if (allowFullScreen) {
                nb.setFullScreenIntent(fullScreenPi, true);
            }
            nm.notify(NOTIF_ID_CALL, nb.build());
        }
    }

    private void fireMessageNotification(String msgId, String senderName, String preview, String convId, boolean hideSensitive) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(EXTRA_NOTIF_ACTION, "open-chat");
        intent.putExtra(EXTRA_CONV_ID, convId);

        int reqCode = NOTIF_ID_MSG_BASE + Math.abs(convId.hashCode() % 90);
        PendingIntent pi = PendingIntent.getActivity(
            this, reqCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification publicRedacted = new NotificationCompat.Builder(this, CH_MESSAGES)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("BTalk")
            .setContentText("New BTalk message")
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .build();

        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CH_MESSAGES)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(senderName)
            .setContentText(preview)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(hideSensitive ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC)
            .setPublicVersion(publicRedacted)
            .setAutoCancel(true)
            .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(reqCode, nb.build());
    }

    private void fireMissedCallNotification(String callId, String callerName, boolean isVideo, String convId, boolean hideSensitive) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(EXTRA_NOTIF_ACTION, "open-missed-call");
        intent.putExtra(EXTRA_CONV_ID, convId);

        int reqCode = NOTIF_ID_MISSED_BASE + Math.abs(callId.hashCode() % 90);
        PendingIntent pi = PendingIntent.getActivity(
            this, reqCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String typeLbl = isVideo ? "Missed BTalk Video Call" : "Missed BTalk Voice Call";
        Notification publicRedacted = new NotificationCompat.Builder(this, CH_MISSED)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("BTalk")
            .setContentText(typeLbl)
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .build();

        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CH_MISSED)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(typeLbl)
            .setContentText(hideSensitive ? "Tap to view in BTalk" : callerName)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setVisibility(hideSensitive ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC)
            .setPublicVersion(publicRedacted)
            .setAutoCancel(true)
            .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(reqCode, nb.build());
    }

    private void fireAppUpdateNotification(String newVersion, String downloadUrl) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(EXTRA_NOTIF_ACTION, "open-update");
        intent.putExtra(EXTRA_UPDATE_URL, downloadUrl);

        PendingIntent pi = PendingIntent.getActivity(
            this, NOTIF_ID_UPDATE, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CH_UPDATES)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("BTalk Update Available")
            .setContentText("BTalk v" + newVersion + " is ready. Tap to review and update.")
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIF_ID_UPDATE, nb.build());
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
