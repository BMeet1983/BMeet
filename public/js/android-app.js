/* BMeet & BTalk — Native Android (Capacitor) Runtime Bridge
   Bright Career Technology Private Limited (BCT)
   Handles:
   1. Transparent API & SSE Server URL routing when running inside Android APK
   2. Native Android Hardware Back Button navigation
   3. Status Bar theming & Splash Screen lifecycle
   4. Live Server Connection settings & diagnostics inside Settings page */

const BMeetAndroid = {
  STORAGE_KEY: 'bmeet_android_server_url',
  CLOUD_MIGRATION_KEY: 'bmeet_migrated_netlify_v34',
  DEFAULT_EMULATOR_URL: 'https://btalk-bctpl.netlify.app',
  DEFAULT_CLOUD_URL: 'https://btalk-bctpl.netlify.app',
  DEFAULT_LAN_URL: 'https://btalk-bctpl.netlify.app',
  APP_VERSION: '5.4',
  PUBLIC_VERSION_JSON_URL: 'https://raw.githubusercontent.com/BMeet1983/BMeet/main/public/version.json',
  PUBLIC_BMEET_APK_URL: 'https://github.com/BMeet1983/BMeet/raw/main/releases/BMeet-latest.apk',
  PUBLIC_BTALK_APK_URL: 'https://github.com/BMeet1983/BMeet/raw/main/releases/BTalk-latest.apk',
  _lastBackPressAt: 0,

  getAppFlavor() {
    const f = String(window.__APP_FLAVOR__ || '').toLowerCase();
    if (f === 'bmeet' || f === 'btalk') return f;
    return 'unified';
  },

  isNative() {
    return Boolean(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
  },

  isLikelyEmulator() {
    const ua = navigator.userAgent || '';
    return /Android SDK built for|Emulator|sdk_gphone/i.test(ua);
  },

  getServerUrl() {
    if (!this.isNative()) return '';
    let saved = (localStorage.getItem(this.STORAGE_KEY) || '').trim().replace(/\/+$/, '');
    // Auto-upgrade any legacy local LAN IP saved from older builds to permanent 24x7 Netlify HTTPS
    if (!localStorage.getItem(this.CLOUD_MIGRATION_KEY)) {
      if (!saved || /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1|localhost)/i.test(saved)) {
        saved = this.DEFAULT_CLOUD_URL;
        localStorage.setItem(this.STORAGE_KEY, saved);
      }
      localStorage.setItem(this.CLOUD_MIGRATION_KEY, '1');
    }
    if (saved && /^https?:\/\//i.test(saved)) return saved;
    return this.DEFAULT_CLOUD_URL;
  },

  setServerUrl(url) {
    const cleaned = String(url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+/i.test(cleaned)) {
      return { ok: false, error: 'Please enter a valid http:// or https:// server URL.' };
    }
    localStorage.setItem(this.STORAGE_KEY, cleaned);
    return { ok: true, url: cleaned };
  },

  resolveUrl(rawUrl) {
    if (!this.isNative()) return rawUrl;
    if (typeof rawUrl !== 'string') return rawUrl;
    if (rawUrl.startsWith('/api/') || rawUrl === '/health' || rawUrl.startsWith('/health?')) {
      return `${this.getServerUrl()}${rawUrl}`;
    }
    return rawUrl;
  },

  /**
   * Returns the real shareable origin for meeting & invite links.
   * Never returns 'https://localhost' when running inside the native Android APK.
   */
  getPublicOrigin() {
    if (typeof AppState !== 'undefined' && AppState.publicUrl && AppState.publicUrl.startsWith('https://')) {
      return AppState.publicUrl.replace(/\/+$/, '');
    }
    if (this.isNative()) {
      return this.getServerUrl();
    }
    return window.location.origin;
  },

  installNetworkBridge() {
    if (!this.isNative() || this._bridgeInstalled) return;
    this._bridgeInstalled = true;

    const origFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (typeof input === 'string') {
        return origFetch(this.resolveUrl(input), init);
      }
      if (input instanceof Request) {
        try {
          const u = new URL(input.url);
          if (u.origin === window.location.origin && (u.pathname.startsWith('/api/') || u.pathname === '/health')) {
            const target = `${this.getServerUrl()}${u.pathname}${u.search}`;
            return origFetch(new Request(target, input), init);
          }
        } catch (_) {}
      }
      return origFetch(input, init);
    };

    const OrigEventSource = window.EventSource;
    if (typeof OrigEventSource === 'function') {
      const self = this;
      window.EventSource = function PatchedEventSource(url, config) {
        return new OrigEventSource(self.resolveUrl(String(url)), config);
      };
      window.EventSource.prototype = OrigEventSource.prototype;
      window.EventSource.CONNECTING = OrigEventSource.CONNECTING;
      window.EventSource.OPEN = OrigEventSource.OPEN;
      window.EventSource.CLOSED = OrigEventSource.CLOSED;
    }
  },

  async initNativeUi() {
    if (!this.isNative()) return;
    document.body.classList.add('bmeet-native-android');
    const flavor = this.getAppFlavor();
    if (flavor !== 'unified') {
      document.body.classList.add(`app-flavor-${flavor}`);
    }

    // Hide browser PWA Install button inside the already-installed Android APK
    document.getElementById('topInstallAppBtn')?.classList.add('hidden');

    // Configure native Android Status Bar
    try {
      const StatusBar = window.Capacitor?.Plugins?.StatusBar;
      if (StatusBar) {
        await StatusBar.setBackgroundColor({ color: '#0A1F44' });
        await StatusBar.setStyle({ style: 'DARK' });
      }
    } catch (_) {}

    // Hide native Splash Screen smoothly once app is ready
    try {
      const SplashScreen = window.Capacitor?.Plugins?.SplashScreen;
      if (SplashScreen) {
        setTimeout(() => SplashScreen.hide().catch(() => {}), 350);
      }
    } catch (_) {}

    // Wire native Android hardware / gesture Back button
    try {
      const CapApp = window.Capacitor?.Plugins?.App;
      if (CapApp && typeof CapApp.addListener === 'function') {
        CapApp.addListener('backButton', () => this.handleAndroidBack());
      }
    } catch (_) {}

    // Aggressively clear any legacy Service Worker or Cache Storage from earlier APK builds
    this.clearLegacyNativeCache();

    // Non-blocking startup connectivity & auto-update check
    this.checkStartupConnectivity();
    this.checkForLiveUpdate(true);
  },

  async checkForLiveUpdate(silent = false) {
    try {
      const base = this.isNative() ? this.getServerUrl() : '';
      const sources = [
        `${this.PUBLIC_VERSION_JSON_URL}?t=${Date.now()}`,
        `${base}/api/app-version?t=${Date.now()}`
      ];
      let bestInfo = null;
      const verNum = (v) => {
        const p = String(v || '0').split('.').map(Number);
        return (p[0] || 0) * 1000 + (p[1] || 0);
      };
      for (const srcUrl of sources) {
        try {
          const r = await fetch(srcUrl, { cache: 'no-store' });
          if (!r.ok) continue;
          const d = await r.json();
          if (d?.version && (!bestInfo || verNum(d.version) > verNum(bestInfo.version))) {
            bestInfo = d;
          }
        } catch (_) {}
      }
      if (!bestInfo?.version) return false;
      this._latestServerInfo = bestInfo;
      const isNewer = verNum(bestInfo.version) > verNum(this.APP_VERSION);
      if (isNewer) {
        const banner = document.getElementById('btAutoUpdateBanner');
        const txt = document.getElementById('btAutoUpdateText');
        if (txt) txt.textContent = `✨ BTalk v${bestInfo.version} Update Ready — Tap to Update!`;
        if (banner) banner.classList.remove('hidden');
        return true;
      } else if (!silent && typeof showToast === 'function') {
        showToast(`✅ You are on the latest version (v${this.APP_VERSION})`);
      }
    } catch (_) {}
    return false;
  },

  async applyLiveUpdate() {
    document.getElementById('btAutoUpdateBanner')?.classList.add('hidden');
    if (this.isNative()) {
      this.downloadLatestApk();
      return;
    }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((reg) => reg.update().catch(() => {})));
      }
    } catch (_) {}
    window.location.reload();
  },

  installPullToRefresh() {
    if (this._ptrInstalled) return;
    this._ptrInstalled = true;
    let startY = 0;
    let pulling = false;
    const pill = () => document.getElementById('btPullRefreshPill');

    window.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const feed = document.getElementById('btMessagesFeed');
      const inScrolledFeed = e.target && feed && feed.contains(e.target) && feed.scrollTop > 10;
      if (scrollTop <= 4 && !inScrolledFeed) {
        startY = e.touches[0].clientY;
        pulling = true;
      } else {
        pulling = false;
      }
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (!pulling || !e.touches || !e.touches.length) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 75) {
        pill()?.classList.remove('hidden');
      }
    }, { passive: true });

    window.addEventListener('touchend', async (e) => {
      if (!pulling) return;
      pulling = false;
      const endY = e.changedTouches?.[0]?.clientY || startY;
      const dy = endY - startY;
      if (dy > 95) {
        const hasNew = await this.checkForLiveUpdate(false);
        setTimeout(() => pill()?.classList.add('hidden'), 600);
        if (!hasNew && !this.isNative()) {
          window.location.reload();
        }
      } else {
        pill()?.classList.add('hidden');
      }
    }, { passive: true });
  },

  async clearLegacyNativeCache() {
    if (!this.isNative()) return;
    let hadLegacySw = false;
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          hadLegacySw = true;
          await reg.unregister().catch(() => {});
        }
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
      }
    } catch (_) {}
    const verKey = 'bmeet_native_loaded_ver';
    const prev = localStorage.getItem(verKey);
    if (prev !== this.APP_VERSION) {
      localStorage.setItem(verKey, this.APP_VERSION);
      if (hadLegacySw) {
        window.location.reload();
      }
    }
  },

  async checkStartupConnectivity() {
    if (!this.isNative()) return;
    const base = this.getServerUrl();
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
      const r = await fetch(`${base}/health`, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
      if (timer) clearTimeout(timer);
      if (!r.ok && typeof showToast === 'function') {
        showToast(`⚠️ Server responded (${r.status}). Check Settings → Server Connection.`);
      }
    } catch (_) {
      if (typeof showToast === 'function') {
        showToast(`⚠️ Cannot reach ${base}. Open Settings → Server Connection to set your Wi-Fi or HTTPS URL.`);
      }
    }
  },

  handleAndroidBack() {
    // 1. Close any visible modal first
    const openModal = document.querySelector('.modal-backdrop:not(.hidden)');
    if (openModal) {
      openModal.classList.add('hidden');
      return;
    }

    // 2. Live Meeting active -> leave cleanly
    const meetView = document.getElementById('meetingView');
    if (meetView && !meetView.classList.contains('hidden')) {
      if (typeof leaveMeeting === 'function') leaveMeeting();
      return;
    }

    // 3. Pre-join Green Room -> close back
    const grView = document.getElementById('greenRoomView');
    if (grView && !grView.classList.contains('hidden')) {
      if (typeof closeGreenRoom === 'function') closeGreenRoom();
      return;
    }

    // 4. Inside mobile BTalk conversation -> return to chat list
    const ws = document.getElementById('btWorkspace');
    if (ws && ws.classList.contains('mobile-chat-open') && typeof BTalkApp !== 'undefined') {
      BTalkApp.closeMobileChat();
      return;
    }

    // 5. Any secondary view -> use app back stack
    if (typeof BimiShell !== 'undefined' && BimiShell.currentRoute !== 'bmit-home') {
      BimiShell.goBack();
      return;
    }

    // 6. On Home screen: double-tap Back to exit Android app
    const now = Date.now();
    if (now - this._lastBackPressAt < 2000) {
      try { window.Capacitor?.Plugins?.App?.exitApp(); } catch (_) {}
    } else {
      this._lastBackPressAt = now;
      if (typeof showToast === 'function') showToast('Press Back again to exit BMeet & BTalk');
    }
  },

  syncSettingsUi() {
    const inp = document.getElementById('androidServerUrlInput');
    const card = document.getElementById('androidServerCard');
    const badge = document.getElementById('androidRuntimeBadge');
    if (inp) {
      inp.value = this.isNative()
        ? this.getServerUrl()
        : (localStorage.getItem(this.STORAGE_KEY) || window.location.origin);
    }
    if (badge) {
      const fl = this.getAppFlavor();
      const label = fl === 'btalk' ? 'BTalk' : fl === 'bmeet' ? 'BMeet' : 'BMeet & BTalk';
      badge.textContent = this.isNative()
        ? `📱 ${label} Native Android App v${this.APP_VERSION}`
        : `🌐 Web / PWA Browser (v${this.APP_VERSION})`;
    }
    if (card) {
      card.classList.remove('hidden');
    }
  },

  applyPresetUrl(url) {
    const inp = document.getElementById('androidServerUrlInput');
    if (inp) inp.value = url;
    this.saveAndTestServerUrl();
  },

  downloadLatestApk(explicitFlavor = null) {
    const fl = explicitFlavor || this.getAppFlavor();
    const base = this.isNative() ? this.getServerUrl() : window.location.origin;
    const hasServer = /^https?:\/\//i.test(base);
    const bust = Date.now();
    let url;
    if (fl === 'btalk') {
      url = hasServer ? `${base}/download/btalk.apk?v=${bust}` : this.PUBLIC_BTALK_APK_URL;
    } else {
      url = hasServer ? `${base}/download/bmeet.apk?v=${bust}` : this.PUBLIC_BMEET_APK_URL;
    }
    if (typeof showToast === 'function') showToast(`⬇️ Downloading latest ${fl === 'btalk' ? 'BTalk' : 'BMeet'} APK...`);
    window.open(url, '_blank');
  },

  async saveAndTestServerUrl() {
    const inp = document.getElementById('androidServerUrlInput');
    const statusEl = document.getElementById('androidServerStatus');
    const val = inp ? inp.value.trim() : '';
    const saved = this.setServerUrl(val);
    if (!saved.ok) {
      if (statusEl) statusEl.innerHTML = `<span style="color:#F87171;">❌ ${saved.error}</span>`;
      return;
    }
    if (statusEl) statusEl.textContent = `Testing connection to ${saved.url}...`;
    try {
      const r = await fetch(`${saved.url}/health`, { cache: 'no-store' });
      const d = await r.json();
      if (r.ok && d.ok) {
        if (statusEl) statusEl.innerHTML = `<span style="color:#4ADE80;">✅ Connected to BMeet &amp; BTalk Server (${saved.url})</span>`;
        if (typeof showToast === 'function') showToast('✅ Server URL saved & verified!');
      } else {
        if (statusEl) statusEl.innerHTML = `<span style="color:#FBBF24;">⚠️ Server responded with status ${r.status}</span>`;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.innerHTML = `<span style="color:#F87171;">❌ Cannot reach ${saved.url}. Make sure your BMeet server is running (or enter your live Render HTTPS URL).</span>`;
      }
    }
  }
};

// Install fetch/EventSource routing immediately BEFORE app.js / btalk.js / shell.js initialize
BMeetAndroid.installNetworkBridge();

window.addEventListener('DOMContentLoaded', () => {
  BMeetAndroid.initNativeUi();
  BMeetAndroid.syncSettingsUi();
  BMeetAndroid.installPullToRefresh();
  if (!BMeetAndroid.isNative()) {
    BMeetAndroid.checkForLiveUpdate(true);
  }
});
