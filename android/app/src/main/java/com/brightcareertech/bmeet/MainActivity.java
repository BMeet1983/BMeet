package com.brightcareertech.bmeet;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_RECORD_AUDIO = 4091;
    private boolean voiceBridgeAdded = false;
    private SpeechRecognizer speechRecognizer = null;
    private TextToSpeech nativeTts = null;
    private boolean nativeTtsReady = false;
    private boolean listeningActive = false;
    private boolean continuousMode = false;
    private String activeLang = "bn-IN";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Runnable restartRunnable = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0A1F44"));
        initNativeTts();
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

    @Override
    public void onStart() {
        super.onStart();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#0A1F44"));
            WebSettings settings = webView.getSettings();
            // Always load fresh bundled APK assets (never show stale cached UI after APK update)
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            // Allow immediate playback of remote WebRTC meeting audio/video streams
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
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}

                @Override
                public void onError(int error) {
                    if (!listeningActive) return;
                    if (continuousMode) {
                        scheduleRestart(error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ? 750 : 400);
                    } else {
                        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                            scheduleRestart(350);
                        } else {
                            dispatchJs("__onNativeSpeechError", String.valueOf(error));
                        }
                    }
                }

                @Override
                public void onResults(Bundle results) {
                    ArrayList<String> list = results != null ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                    if (list != null && !list.isEmpty()) {
                        String text = list.get(0);
                        if (text != null && !text.trim().isEmpty()) {
                            dispatchJs("__onNativeSpeechFinal", text.trim());
                        }
                    }
                    if (listeningActive && continuousMode) {
                        scheduleRestart(220);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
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
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1000L);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 900L);
            speechRecognizer.startListening(intent);
        } catch (Exception e) {
            if (listeningActive && continuousMode) {
                scheduleRestart(700);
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
    public void onDestroy() {
        listeningActive = false;
        destroyRecognizer();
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
                        Locale loc = Locale.forLanguageTag((bcp47Lang != null && !bcp47Lang.isEmpty()) ? bcp47Lang : "en-IN");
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
    }
}
