package com.brightcareertech.bmeet;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_RECORD_AUDIO = 4091;
    private static final int REQ_CALL_PERMS = 4092;
    private static final int REQ_NOTIF_PERM = 4093;
    private static volatile boolean appInForeground = false;
    private volatile boolean inCallAudioActive = false;
    private String pendingIncomingCallJson = null;
    private String pendingNotifActionJson = null;

    public static boolean isAppInForeground() {
        return appInForeground;
    }
    private boolean voiceBridgeAdded = false;
    private SpeechRecognizer speechRecognizer = null;
    private TextToSpeech nativeTts = null;
    private boolean nativeTtsReady = false;
    private boolean listeningActive = false;
    private boolean continuousMode = false;
    private boolean beepMuted = false;
    private int consecutiveEmptyErrors = 0;
    private String activeLang = "bn-IN";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Runnable restartRunnable = null;
    private Runnable unmuteBeepRunnable = null;
    private Ringtone incomingRingtone = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0A1F44"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
        initNativeTts();
        BTalkCallService.createNotificationChannels(this);
        handleIncomingCallIntent(getIntent());
    }

    private void handleIncomingCallIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(BTalkCallService.EXTRA_NOTIF_ACTION);
        String callJson = intent.getStringExtra(BTalkCallService.EXTRA_INCOMING_CALL_JSON);
        String convId = intent.getStringExtra(BTalkCallService.EXTRA_CONV_ID);
        String updUrl = intent.getStringExtra(BTalkCallService.EXTRA_UPDATE_URL);

        if ((action != null && !action.trim().isEmpty()) || (callJson != null && !callJson.trim().isEmpty())) {
            intent.removeExtra(BTalkCallService.EXTRA_NOTIF_ACTION);
            intent.removeExtra(BTalkCallService.EXTRA_INCOMING_CALL_JSON);
            intent.removeExtra(BTalkCallService.EXTRA_CONV_ID);
            intent.removeExtra(BTalkCallService.EXTRA_UPDATE_URL);
            try {
                JSONObject obj = new JSONObject();
                String resolvedAction = (action != null && !action.trim().isEmpty()) ? action.trim() : "incoming-call";
                obj.put("action", resolvedAction);
                if (convId != null && !convId.isEmpty()) obj.put("convId", convId);
                if (callJson != null && !callJson.isEmpty()) obj.put("callJson", callJson);
                if (updUrl != null && !updUrl.isEmpty()) obj.put("updateUrl", updUrl);
                pendingNotifActionJson = obj.toString();
            } catch (Exception ignored) {}
            if ("incoming-call".equals(action) || (callJson != null && !callJson.isEmpty())) {
                BTalkCallService.cancelIncomingCallNotification(this);
            }
            mainHandler.postDelayed(() -> {
                if (pendingNotifActionJson != null) {
                    String payload = pendingNotifActionJson;
                    pendingNotifActionJson = null;
                    dispatchJs("__onNativeNotificationAction", payload);
                }
            }, 600);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingCallIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        appInForeground = true;
        BTalkCallService.cancelIncomingCallNotification(this);
        // Ensure Gboard / Android Keyboard microphone is NEVER blocked by stale call/speech audio mode!
        if (!inCallAudioActive && !listeningActive) {
            destroyRecognizer();
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (am != null && am.getMode() != AudioManager.MODE_NORMAL) {
                    am.setSpeakerphoneOn(false);
                    am.setMode(AudioManager.MODE_NORMAL);
                }
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onPause() {
        appInForeground = false;
        super.onPause();
    }

    private void initNativeTts() {
        try {
            nativeTts = new TextToSpeech(this, status -> {
                nativeTtsReady = (status == TextToSpeech.SUCCESS);
            });
        } catch (Exception ignored) {
            nativeTtsReady = false;
        }
    }

    // Silence Android's built-in Google SpeechRecognizer "tung-tung / ding" system beep
    // without touching STREAM_VOICE_CALL so call audio stays crystal-clear.
    private void muteRecognizerBeep(boolean mute) {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (unmuteBeepRunnable != null) {
                mainHandler.removeCallbacks(unmuteBeepRunnable);
                unmuteBeepRunnable = null;
            }
            if (mute && !beepMuted) {
                beepMuted = true;
                am.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_MUTE, 0);
                am.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_MUTE, 0);
            } else if (!mute && beepMuted) {
                beepMuted = false;
                am.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_UNMUTE, 0);
                am.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_UNMUTE, 0);
            }
        } catch (Exception ignored) {}
    }

    private void scheduleUnmuteBeep(long delayMs) {
        if (unmuteBeepRunnable != null) mainHandler.removeCallbacks(unmuteBeepRunnable);
        unmuteBeepRunnable = () -> muteRecognizerBeep(false);
        mainHandler.postDelayed(unmuteBeepRunnable, delayMs);
    }

    @Override
    public void onStart() {
        super.onStart();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#0A1F44"));
            WebSettings settings = webView.getSettings();
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(true);
            settings.setDomStorageEnabled(true);

            if (!voiceBridgeAdded) {
                webView.addJavascriptInterface(new NativeVoiceBridge(), "BMeetNativeVoice");
                voiceBridgeAdded = true;
            }

            try {
                int curVer = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
                SharedPreferences prefs = getSharedPreferences("bmeet_app_prefs", MODE_PRIVATE);
                int lastVer = prefs.getInt("last_version_code", 0);
                if (lastVer != curVer) {
                    webView.clearCache(true);
                    prefs.edit().putInt("last_version_code", curVer).apply();
                }
            } catch (Exception ignored) {
                webView.clearCache(true);
            }
        }
    }

    private void dispatchJs(String fnName, String arg) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String js = "try{if(typeof window." + fnName + "==='function'){window." + fnName + "(" + JSONObject.quote(arg == null ? "" : arg) + ");}}catch(e){}";
        mainHandler.post(() -> {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    private void destroyRecognizer() {
        if (restartRunnable != null) {
            mainHandler.removeCallbacks(restartRunnable);
            restartRunnable = null;
        }
        if (speechRecognizer != null) {
            try {
                speechRecognizer.cancel();
                speechRecognizer.destroy();
            } catch (Exception ignored) {}
            speechRecognizer = null;
        }
        muteRecognizerBeep(false);
    }

    private void startRecognizerInternal() {
        if (!listeningActive) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO);
            dispatchJs("__onNativeSpeechError", "permission-requested");
            return;
        }
        destroyRecognizer();
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            listeningActive = false;
            dispatchJs("__onNativeSpeechError", "unavailable");
            return;
        }
        try {
            // Mute system beep strictly around startListening / stopListening so user NEVER hears "tung-tung"!
            muteRecognizerBeep(true);
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    scheduleUnmuteBeep(280);
                }
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override
                public void onEndOfSpeech() {
                    muteRecognizerBeep(true);
                    scheduleUnmuteBeep(420);
                }

                @Override
                public void onError(int error) {
                    muteRecognizerBeep(true);
                    scheduleUnmuteBeep(350);
                    if (!listeningActive) return;
                    if (continuousMode) {
                        consecutiveEmptyErrors++;
                        // Back off smoothly when silent so it NEVER spams restarts every second!
                        long delay = Math.min(3500L, 900L + (consecutiveEmptyErrors * 450L));
                        scheduleRestart(delay);
                    } else {
                        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                            scheduleRestart(900L);
                        } else {
                            dispatchJs("__onNativeSpeechError", String.valueOf(error));
                        }
                    }
                }

                @Override
                public void onResults(Bundle results) {
                    consecutiveEmptyErrors = 0;
                    ArrayList<String> list = results != null ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                    if (list != null && !list.isEmpty()) {
                        String text = list.get(0);
                        if (text != null && !text.trim().isEmpty()) {
                            dispatchJs("__onNativeSpeechFinal", text.trim());
                        }
                    }
                    if (listeningActive && continuousMode) {
                        scheduleRestart(350L);
                    } else {
                        scheduleUnmuteBeep(300);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    consecutiveEmptyErrors = 0;
                    ArrayList<String> list = partialResults != null ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                    if (list != null && !list.isEmpty()) {
                        String text = list.get(0);
                        if (text != null && !text.trim().isEmpty()) {
                            dispatchJs("__onNativeSpeechPartial", text.trim());
                        }
                    }
                }

                @Override public void onEvent(int eventType, Bundle params) {}
            });

            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, activeLang);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, activeLang);
            intent.putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            // Longer silence windows prevent repeated stop/start cycles & beeps
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 2200L);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2600L);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2200L);
            speechRecognizer.startListening(intent);
            scheduleUnmuteBeep(600);
        } catch (Exception e) {
            scheduleUnmuteBeep(300);
            if (listeningActive && continuousMode) {
                scheduleRestart(1400L);
            } else {
                dispatchJs("__onNativeSpeechError", e.getMessage());
            }
        }
    }

    private void scheduleRestart(long delayMs) {
        if (restartRunnable != null) mainHandler.removeCallbacks(restartRunnable);
        restartRunnable = () -> {
            if (listeningActive) startRecognizerInternal();
        };
        mainHandler.postDelayed(restartRunnable, delayMs);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CALL_PERMS || requestCode == REQ_RECORD_AUDIO) {
            boolean allGranted = grantResults != null && grantResults.length > 0;
            if (allGranted) {
                for (int r : grantResults) {
                    if (r != PackageManager.PERMISSION_GRANTED) {
                        allGranted = false;
                        break;
                    }
                }
            }
            dispatchJs("__onNativeCallPermsResult", allGranted ? "granted" : "denied");
        } else if (requestCode == REQ_NOTIF_PERM) {
            boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            dispatchJs("__onNativeNotifPermResult", granted ? "granted" : "denied");
        }
    }

    private void stopNativeRingtoneInternal() {
        if (incomingRingtone != null) {
            try {
                if (incomingRingtone.isPlaying()) incomingRingtone.stop();
            } catch (Exception ignored) {}
            incomingRingtone = null;
        }
    }

    @Override
    public void onDestroy() {
        listeningActive = false;
        destroyRecognizer();
        stopNativeRingtoneInternal();
        muteRecognizerBeep(false);
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.setSpeakerphoneOn(false);
                am.setMode(AudioManager.MODE_NORMAL);
            }
        } catch (Exception ignored) {}
        if (nativeTts != null) {
            try {
                nativeTts.stop();
                nativeTts.shutdown();
            } catch (Exception ignored) {}
            nativeTts = null;
        }
        super.onDestroy();
    }

    public class NativeVoiceBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            try {
                return SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean startListen(String bcp47Lang, boolean continuous) {
            activeLang = (bcp47Lang != null && !bcp47Lang.trim().isEmpty()) ? bcp47Lang.trim() : "bn-IN";
            continuousMode = continuous;
            consecutiveEmptyErrors = 0;
            listeningActive = true;
            mainHandler.post(() -> startRecognizerInternal());
            return true;
        }

        @JavascriptInterface
        public void stopListen() {
            listeningActive = false;
            continuousMode = false;
            mainHandler.post(() -> destroyRecognizer());
        }

        @JavascriptInterface
        public boolean speak(String text, String bcp47Lang) {
            if (text == null || text.trim().isEmpty()) return false;
            mainHandler.post(() -> {
                if (nativeTts != null && nativeTtsReady) {
                    try {
                        Locale loc = Locale.forLanguageTag((bcp47Lang != null && !bcp47Lang.isEmpty()) ? bcp47Lang : "bn-IN");
                        nativeTts.setLanguage(loc);
                        nativeTts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "bmeet_" + System.currentTimeMillis());
                    } catch (Exception ignored) {}
                }
            });
            return true;
        }

        @JavascriptInterface
        public void stopSpeak() {
            mainHandler.post(() -> {
                if (nativeTts != null) {
                    try { nativeTts.stop(); } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public boolean requestCallPermissions(boolean needVideo) {
            boolean hasMic = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            boolean hasCam = !needVideo || ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
            if (hasMic && hasCam) return true;
            mainHandler.post(() -> {
                ArrayList<String> req = new ArrayList<>();
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    req.add(Manifest.permission.RECORD_AUDIO);
                }
                if (needVideo && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    req.add(Manifest.permission.CAMERA);
                }
                if (!req.isEmpty()) {
                    ActivityCompat.requestPermissions(MainActivity.this, req.toArray(new String[0]), REQ_CALL_PERMS);
                }
            });
            return false;
        }

        @JavascriptInterface
        public void setCallAudioMode(boolean inCall, boolean speakerOn) {
            inCallAudioActive = inCall;
            mainHandler.post(() -> {
                try {
                    AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                    if (am == null) return;
                    if (inCall) {
                        muteRecognizerBeep(false);
                        am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                        am.setSpeakerphoneOn(speakerOn);
                        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    } else {
                        am.setSpeakerphoneOn(false);
                        am.setMode(AudioManager.MODE_NORMAL);
                        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void setCallAuth(String token, String serverUrl) {
            mainHandler.post(() -> {
                try {
                    SharedPreferences prefs = getSharedPreferences(BTalkCallService.PREFS_NAME, MODE_PRIVATE);
                    SharedPreferences.Editor ed = prefs.edit();
                    if (token == null || token.trim().isEmpty()) {
                        ed.remove(BTalkCallService.KEY_TOKEN);
                        ed.apply();
                        stopService(new Intent(MainActivity.this, BTalkCallService.class));
                        return;
                    }
                    ed.putString(BTalkCallService.KEY_TOKEN, token.trim());
                    if (serverUrl != null && !serverUrl.trim().isEmpty()) {
                        ed.putString(BTalkCallService.KEY_SERVER, serverUrl.trim());
                    }
                    ed.apply();
                    BTalkCallService.createNotificationChannels(MainActivity.this);
                    Intent svc = new Intent(MainActivity.this, BTalkCallService.class);
                    ContextCompat.startForegroundService(MainActivity.this, svc);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public String getNotificationStatus() {
            try {
                boolean permGranted = Build.VERSION.SDK_INT < 33 ||
                    ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
                boolean enabled = NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled();
                SharedPreferences prefs = getSharedPreferences(BTalkCallService.PREFS_NAME, MODE_PRIVATE);
                boolean hideSens = prefs.getBoolean(BTalkCallService.KEY_HIDE_SENSITIVE, true);
                boolean canFullScreen = true;
                if (Build.VERSION.SDK_INT >= 34) {
                    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm != null) canFullScreen = nm.canUseFullScreenIntent();
                }
                JSONObject res = new JSONObject();
                res.put("permissionGranted", permGranted);
                res.put("notificationsEnabled", enabled);
                res.put("lockScreenPrivacy", hideSens);
                res.put("canFullScreenIntent", canFullScreen);
                res.put("sdkInt", Build.VERSION.SDK_INT);
                return res.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            mainHandler.post(() -> {
                if (Build.VERSION.SDK_INT >= 33) {
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                        dispatchJs("__onNativeNotifPermResult", "granted");
                    } else {
                        ActivityCompat.requestPermissions(MainActivity.this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
                    }
                } else {
                    boolean enabled = NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled();
                    dispatchJs("__onNativeNotifPermResult", enabled ? "granted" : "denied");
                }
            });
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            mainHandler.post(() -> {
                try {
                    Intent intent = new Intent();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    } else {
                        intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.fromParts("package", getPackageName(), null));
                    }
                    startActivity(intent);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void setNotificationPrefs(boolean hideSensitive, String lang) {
            try {
                SharedPreferences prefs = getSharedPreferences(BTalkCallService.PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .putBoolean(BTalkCallService.KEY_HIDE_SENSITIVE, hideSensitive)
                    .putString(BTalkCallService.KEY_LANG, (lang != null && !lang.isEmpty()) ? lang : "en")
                    .apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void clearIncomingCallNotification() {
            BTalkCallService.cancelIncomingCallNotification(MainActivity.this);
        }

        @JavascriptInterface
        public void startNativeRingtone() {
            mainHandler.post(() -> {
                try {
                    stopNativeRingtoneInternal();
                    Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                    if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                    if (uri == null) return;
                    incomingRingtone = RingtoneManager.getRingtone(MainActivity.this, uri);
                    if (incomingRingtone != null) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            incomingRingtone.setLooping(true);
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            incomingRingtone.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build());
                        }
                        incomingRingtone.play();
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void stopNativeRingtone() {
            mainHandler.post(() -> stopNativeRingtoneInternal());
        }

        @JavascriptInterface
        public void setScreenOrientation(String mode) {
            mainHandler.post(() -> {
                try {
                    if ("landscape".equals(mode)) {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    } else if ("portrait".equals(mode)) {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                    } else {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                    }
                } catch (Exception ignored) {}
            });
        }
    }
}
