package com.brightcareertech.bmeet;

import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0A1F44"));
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
}
