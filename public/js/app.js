/* BMeet Complete Application Controller
   Bright Career Technology Private Limited (BCT) */

const AppState = {
  peerId: 'peer-' + Math.random().toString(36).slice(2, 9),
  roomCode: 'BCT-2026',
  displayName: 'Shyam (Host)',
  speakLang: 'bn',
  listenLang: 'en',
  callTranslationEnabled: true,
  role: 'host',
  handRaised: false,
  spotlightMode: false,
  spotlightId: null,
  locked: false,
  waitingRoomEnabled: false,
  participants: [],
  waitingGuests: [],
  chat: [],
  unreadChat: 0,
  activeDrawerTab: 'people',
  transcript: [],
  polls: [],
  notes: [],
  breakoutRooms: [],
  sse: null,
  clockInterval: null,
  clockSeconds: 0,
  lanIp: null,
  port: 3001,
  demoTilesActive: false,
  pendingAutoDemo: false,
  lowNetworkMode: false,
  returnToBTalk: false,
  activeModule: 'bmeet',
  assistMode: localStorage.getItem('bimi_assist_mode') || 'standard',
  interimClearTimer: null
};

// ==================== INITIALIZATION ====================
window.addEventListener('DOMContentLoaded', () => {
  initSiteLang();
  initTheme();
  applyAssistModeUI(AppState.assistMode, false);
  registerPWA();
  fetchHealthInfo();
  BMeetRTC.loadIceConfig();

  window.addEventListener('offline', () => {
    setReconnectBanner(true, '⚠️ Network offline — waiting to reconnect automatically...');
    updateNetworkQualityUI({ level: 'weak', rttMs: null, offline: true });
  });
  window.addEventListener('online', () => {
    if (!document.getElementById('meetingView')?.classList.contains('hidden')) {
      setReconnectBanner(true, '🔄 Back online — restoring live BMeet room...');
      connectRoomStream(true);
    } else {
      setReconnectBanner(false);
    }
  });

  // Support direct room URLs like /?room=BCT-2026 or /room/BCT-2026
  const params = new URLSearchParams(window.location.search);
  const pathMatch = window.location.pathname.match(/^\/room\/([A-Za-z0-9-]+)/i);
  const roomFromUrl = params.get('room') || (pathMatch && pathMatch[1]);
  if (roomFromUrl) {
    AppState.joinedViaLink = true;
    const nameInp = document.getElementById('grNameInput');
    if (nameInp && nameInp.value === 'Shyam (Host)') {
      nameInp.value = '';
      nameInp.placeholder = 'Enter your name to join...';
    }
    openGreenRoom(roomFromUrl.toUpperCase());
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeShareModal();
      closeSideDrawer();
      closeMobileDockMore();
      document.getElementById('reactionPicker')?.classList.add('hidden');
    }
    // Accessible Keyboard Shortcuts for Blind / Voice-First & Power Users
    if (e.altKey) {
      const k = e.key.toLowerCase();
      const inMeeting = !document.getElementById('meetingView')?.classList.contains('hidden');
      if (k === 'r') {
        e.preventDefault();
        VoiceAI.repeatLastSpoken();
      } else if (k === 'm' && inMeeting) {
        e.preventDefault();
        toggleMeetingMic();
      } else if (k === 't' && inMeeting) {
        e.preventDefault();
        toggleLiveVoiceRecognition();
      } else if (k === 'l' && inMeeting) {
        e.preventDefault();
        leaveMeeting();
      } else if (k === 'a' && typeof BTalkApp !== 'undefined' && BTalkApp.incomingCall) {
        e.preventDefault();
        BTalkApp.acceptIncomingCall('voice');
      } else if (k === 'd' && typeof BTalkApp !== 'undefined' && BTalkApp.incomingCall) {
        e.preventDefault();
        BTalkApp.declineIncomingCall();
      }
    }
  });
});

let deferredPwaPrompt = null;
let pwaSwRegistered = false;
let pwaSwError = '';

function isRunningAsInstalledApp() {
  return (
    (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.isNative()) ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.navigator.standalone === true
  );
}

function updatePwaInstallButtons() {
  const installed = isRunningAsInstalledApp();
  const topBtn = document.getElementById('topInstallAppBtn');
  const homeBtn = document.getElementById('installPwaBtn');
  if (installed) {
    topBtn?.classList.add('hidden');
    homeBtn?.classList.add('hidden');
  } else {
    topBtn?.classList.remove('hidden');
    if (deferredPwaPrompt) homeBtn?.classList.remove('hidden');
  }
}

async function triggerPwaInstall() {
  if (isRunningAsInstalledApp()) {
    updatePwaInstallButtons();
    showToast('✅ BMeet & BTalk is already installed and running in standalone app mode!');
    return;
  }

  // 1. Trigger genuine native browser PWA installation prompt when available (Android Chrome/Edge & Desktop Chrome/Edge)
  if (deferredPwaPrompt) {
    try {
      await deferredPwaPrompt.prompt();
      const choice = await deferredPwaPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        deferredPwaPrompt = null;
        document.getElementById('topInstallAppBtn')?.classList.add('hidden');
        document.getElementById('installPwaBtn')?.classList.add('hidden');
        showToast('📲 Installing BMeet & BTalk App to your Home Screen...');
      } else {
        showToast('Installation dismissed — you can tap Install App anytime.');
      }
      return;
    } catch (err) {
      pwaSwError = err?.message || 'Install prompt failed.';
    }
  }

  // 2. Honest diagnostic modal when native prompt is unavailable (NEVER fake success or show a dead/local IP URL)
  const isHttps = location.protocol === 'https:';
  const isLocalhost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const isInsecureLan = !isHttps && !isLocalhost;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const deployedHttps = (AppState.publicUrl && AppState.publicUrl.startsWith('https://'))
    ? AppState.publicUrl.replace(/\/$/, '') + '/'
    : (isHttps ? (window.location.origin + '/') : '');

  const urlBlock = document.getElementById('pwaUrlRowWrap');
  const urlEl = document.getElementById('pwaInstallUrlInput');
  const openHttpsBtn = document.getElementById('pwaOpenHttpsBtn');
  if (deployedHttps) {
    urlBlock?.classList.remove('hidden');
    if (urlEl) urlEl.value = deployedHttps;
    if (openHttpsBtn) {
      openHttpsBtn.href = deployedHttps;
      openHttpsBtn.classList.toggle('hidden', isHttps);
    }
  } else {
    // Do NOT show a local LAN IP (192.168.x.x) or unverified hardcoded URL as an install URL
    urlBlock?.classList.add('hidden');
    openHttpsBtn?.classList.add('hidden');
  }

  const warnEl = document.getElementById('pwaHttpsWarnBox');
  if (warnEl) {
    const reasons = [];
    if (isInsecureLan) {
      reasons.push(`Current address (${location.origin}) uses insecure HTTP over a local Wi-Fi IP. Android Chrome/Edge requires HTTPS for Service Workers and PWA app installation.`);
      if (!deployedHttps) {
        reasons.push('No live HTTPS deployment URL is configured yet. Deploy this project over HTTPS (e.g. Render Blueprint via render.yaml) or set PUBLIC_URL=https://your-domain to enable 1-tap Android installation.');
      }
    } else if (isLocalhost) {
      reasons.push('You are testing on PC localhost. Desktop Chrome/Edge supports PWA install from the address bar icon, while Android phones require your deployed HTTPS URL.');
    } else if (isHttps && !pwaSwRegistered) {
      reasons.push(`Service Worker is not active yet${pwaSwError ? ' (' + pwaSwError + ')' : ''}. Refresh once and tap Install App again.`);
    } else if (isHttps && isIOS) {
      reasons.push('iOS Safari does not provide an automatic install button — use the Share (↑) → Add to Home Screen steps below.');
    } else if (isHttps) {
      reasons.push('Your browser did not fire the automatic install banner (the app may already be installed, or use the browser menu ⋮ → Install App below).');
    }
    warnEl.innerHTML = reasons.map((r) => `<div>⚠️ ${escapeHtml(r)}</div>`).join('');
    warnEl.classList.toggle('hidden', reasons.length === 0);
  }

  const statusEl = document.getElementById('pwaDiagStatus');
  if (statusEl) {
    const httpsBadge = isHttps ? '✅ HTTPS Active' : (isLocalhost ? '⚠️ Localhost (PC only)' : '❌ Insecure Local HTTP');
    const swBadge = pwaSwRegistered ? '✅ Service Worker Ready' : '⏳ Service Worker Pending';
    statusEl.textContent = `${httpsBadge} • ${swBadge} • Display: Standalone`;
  }

  document.getElementById('pwaInstallGuideModal')?.classList.remove('hidden');
}

// Global Password Show/Hide Eye Toggle (used across Unified Login, Register & Admin Login)
function togglePasswordVisibility(inputId, btnEl) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const showing = inp.type === 'text';
  inp.type = showing ? 'password' : 'text';
  if (btnEl) {
    btnEl.setAttribute('aria-pressed', showing ? 'false' : 'true');
    btnEl.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    btnEl.title = showing ? 'Show password' : 'Hide password';
    btnEl.innerHTML = showing
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  }
}

function registerPWA() {
  // Inside native Android Capacitor APK, bundled assets are served locally; skip browser Service Worker
  if (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.isNative()) {
    pwaSwRegistered = false;
    pwaSwError = '';
    updatePwaInstallButtons();
    return;
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((reg) => {
        pwaSwRegistered = Boolean(reg);
        pwaSwError = '';
      })
      .catch((err) => {
        pwaSwRegistered = false;
        pwaSwError = err?.message || 'Registration blocked';
      });
  } else if (!('serviceWorker' in navigator)) {
    pwaSwError = 'Browser does not support Service Workers (requires HTTPS).';
  } else {
    pwaSwError = 'HTTPS required for Service Worker on non-localhost addresses.';
  }
  updatePwaInstallButtons();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    const homeBtn = document.getElementById('installPwaBtn');
    if (homeBtn) {
      homeBtn.onclick = triggerPwaInstall;
    }
    updatePwaInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    deferredPwaPrompt = null;
    document.getElementById('topInstallAppBtn')?.classList.add('hidden');
    document.getElementById('installPwaBtn')?.classList.add('hidden');
    showToast('✅ BMeet & BTalk App installed! Open it anytime from your Home Screen.');
  });

  try {
    window.matchMedia('(display-mode: standalone)').addEventListener('change', updatePwaInstallButtons);
  } catch (_) {}
}

async function fetchHealthInfo() {
  try {
    const r = await fetch('/api/health');
    if (r.ok) {
      const d = await r.json();
      AppState.lanIp = d.lanIp;
      AppState.port = d.port;
      AppState.publicUrl = (d.publicUrl && d.publicUrl.startsWith('https://')) ? d.publicUrl : null;
    }
  } catch (_) {}
}

function initTheme() {
  const saved = localStorage.getItem('bmeet_theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcons(saved);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('bmeet_theme', next);
  updateThemeIcons(next);
}

function updateThemeIcons(theme) {
  const ico = theme === 'dark' ? '☀️' : '🌙';
  ['themeToggleBtn', 'meetThemeToggleBtn'].forEach((id) => {
    const btn = document.getElementById(id);
    if (btn) btn.textContent = ico;
  });
}

function updateGreenRoomAvatar() {
  const name = document.getElementById('grNameInput')?.value || AppState.displayName;
  const el = document.getElementById('grAvatarInitials');
  if (el) el.textContent = getInitials(name);
}

function generateRoomCode() {
  const n = Math.floor(1000 + Math.random() * 9000);
  return `BCT-${n}`;
}

function getInitials(name) {
  return String(name || 'BM').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'BM';
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showToast(msg, onClickFn = null) {
  const wrap = document.getElementById('toastWrap');
  if (!wrap || !msg) return;
  const text = String(msg).trim();
  if (!text) return;
  // Deduplicate & keep at most 1 clean toast on screen (eliminates stacked toast spam!)
  wrap.innerHTML = '';
  clearTimeout(showToast._timer);
  const el = document.createElement('div');
  el.className = onClickFn ? 'toast clickable' : 'toast';
  el.textContent = text;
  if (onClickFn) {
    el.onclick = () => {
      onClickFn();
      el.remove();
    };
  }
  wrap.appendChild(el);
  showToast._timer = setTimeout(() => {
    try { el.remove(); } catch (_) {}
  }, 3200);
}

function copyTextFallback(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
  }
  legacyCopy(text);
}

function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (_) {}
  ta.remove();
}

function getShareableRoomUrl() {
  const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
    ? BMeetAndroid.getPublicOrigin()
    : window.location.origin;
  return `${origin}/room/${encodeURIComponent(AppState.roomCode)}`;
}

function copyMeetingLinkQuick() {
  const link = getShareableRoomUrl();
  copyTextFallback(link);
  showToast(`🔗 Meeting link copied! Pick WhatsApp, BTalk, LinkedIn, or any app to share.`);
  const btn = document.getElementById('copyRoomLinkBtn');
  if (btn) {
    const old = btn.textContent;
    btn.textContent = '✓ Copied!';
    setTimeout(() => { btn.textContent = old; }, 1800);
  }
  closeMobileDockMore();
  openShareModal();
}

function toggleMobileDockMore() {
  const sec = document.getElementById('dockSecondary');
  const btn = document.getElementById('btnDockMore');
  if (!sec) return;
  const isOpen = sec.classList.toggle('mobile-expanded');
  btn?.classList.toggle('active', isOpen);
}

function closeMobileDockMore() {
  document.getElementById('dockSecondary')?.classList.remove('mobile-expanded');
  document.getElementById('btnDockMore')?.classList.remove('active');
}

// ==================== BIMI CONNECT MODULE SWITCHER (BMEET <-> BTALK) ====================
function switchBimiModule(mod) {
  if (typeof BimiShell !== 'undefined') {
    BimiShell.openModule(mod === 'btalk' || mod === 'bitk' ? 'bitk' : 'bmit');
    return;
  }
  const target = mod === 'btalk' ? 'btalk' : 'bmeet';
  AppState.activeModule = target;

  if (!document.getElementById('meetingView')?.classList.contains('hidden')) {
    leaveMeeting();
  }
  if (!document.getElementById('greenRoomView')?.classList.contains('hidden')) {
    BMeetRTC.stopLocalMedia();
    document.getElementById('greenRoomView').classList.add('hidden');
  }

  document.getElementById('navTabBMeet')?.classList.toggle('active', target === 'bmeet');
  document.getElementById('navTabBTalk')?.classList.toggle('active', target === 'btalk');
  document.getElementById('navTabContacts')?.classList.remove('active');
  document.getElementById('homeView')?.classList.toggle('hidden', target !== 'bmeet');
  document.getElementById('btalkView')?.classList.toggle('hidden', target !== 'btalk');

  if (target === 'btalk' && typeof BTalkApp !== 'undefined') {
    BTalkApp.onModuleOpened();
  }
}

// ==================== CALL AUDIO TONES (RINGBACK + INCOMING RING) & CLEAN UI CONTROLS ====================
let _btRingbackTimer = null;
let _btRingbackCtx = null;
let _btIncomingToneTimer = null;

function _playToneBurst(freq1, freq2, durSec, gainVal = 0.08) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!_btRingbackCtx || _btRingbackCtx.state === 'closed') {
      _btRingbackCtx = new AudioCtx();
    }
    if (_btRingbackCtx.state === 'suspended') {
      _btRingbackCtx.resume().catch(() => {});
    }
    const now = _btRingbackCtx.currentTime;
    const g = _btRingbackCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + 0.025);
    g.gain.setValueAtTime(gainVal, now + Math.max(0.05, durSec - 0.03));
    g.gain.linearRampToValueAtTime(0.0001, now + durSec);
    g.connect(_btRingbackCtx.destination);
    [freq1, freq2].filter(Boolean).forEach((f) => {
      const osc = _btRingbackCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(g);
      osc.start(now);
      osc.stop(now + durSec + 0.02);
    });
  } catch (_) {}
}

function startCallRingbackTone() {
  stopCallRingbackTone();
  const playPattern = () => {
    _playToneBurst(440, 480, 0.38, 0.075);
    setTimeout(() => {
      if (_btRingbackTimer) _playToneBurst(440, 480, 0.38, 0.075);
    }, 520);
  };
  playPattern();
  _btRingbackTimer = setInterval(playPattern, 3200);
}

function stopCallRingbackTone() {
  if (_btRingbackTimer) {
    clearInterval(_btRingbackTimer);
    _btRingbackTimer = null;
  }
}

function startIncomingCallTone() {
  stopIncomingCallTone();
  // Use real native Android ringtone when running inside BTalk Android APK!
  try {
    if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.startNativeRingtone === 'function') {
      window.BMeetNativeVoice.startNativeRingtone();
      return;
    }
  } catch (_) {}
  const playRing = () => {
    _playToneBurst(523.25, 659.25, 0.28, 0.11);
    setTimeout(() => {
      if (_btIncomingToneTimer) _playToneBurst(659.25, 783.99, 0.34, 0.11);
    }, 340);
  };
  playRing();
  _btIncomingToneTimer = setInterval(playRing, 2400);
}

function stopIncomingCallTone() {
  try {
    if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.stopNativeRingtone === 'function') {
      window.BMeetNativeVoice.stopNativeRingtone();
    }
  } catch (_) {}
  if (_btIncomingToneTimer) {
    clearInterval(_btIncomingToneTimer);
    _btIncomingToneTimer = null;
  }
}

function toggleCallLangPanel() {
  const drawer = document.getElementById('btCallLangDrawer');
  if (!drawer) return;
  const willShow = drawer.classList.contains('hidden');
  drawer.classList.toggle('hidden', !willShow);
  const sub = document.getElementById('subtitlesBox');
  if (sub && !willShow && !VoiceAI.listening) {
    sub.classList.add('hidden');
  }
}

function toggleCallSpeaker() {
  AppState.speakerOn = !AppState.speakerOn;
  const btn = document.getElementById('btnSpeaker');
  if (btn) {
    btn.classList.toggle('active', AppState.speakerOn);
    btn.classList.toggle('off', !AppState.speakerOn);
    const sp = btn.querySelector('span');
    const sm = btn.querySelector('small');
    if (sp) sp.textContent = AppState.speakerOn ? '🔊' : '🔈';
    if (sm) sm.textContent = AppState.speakerOn ? 'স্পিকার' : 'ইয়ারপিস';
  }
  try {
    window.BMeetNativeVoice?.setCallAudioMode?.(true, Boolean(AppState.speakerOn));
  } catch (_) {}
  showToast(AppState.speakerOn ? '🔊 স্পিকার চালু হয়েছে' : '🔈 ইয়ারপিস চালু হয়েছে');
}

let _nativePermsResolver = null;
window.__onNativeCallPermsResult = function (result) {
  if (typeof _nativePermsResolver === 'function') {
    const fn = _nativePermsResolver;
    _nativePermsResolver = null;
    fn(result === 'granted');
  }
};

function waitForNativeCallPermissions(needVideo = false) {
  return new Promise((resolve) => {
    try {
      if (!window.BMeetNativeVoice || typeof window.BMeetNativeVoice.requestCallPermissions !== 'function') {
        return resolve(true);
      }
      const already = window.BMeetNativeVoice.requestCallPermissions(Boolean(needVideo));
      if (already) return resolve(true);
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        _nativePermsResolver = null;
        resolve(Boolean(ok));
      };
      _nativePermsResolver = finish;
      setTimeout(() => finish(false), 15000);
    } catch (_) {
      resolve(true);
    }
  });
}

async function launchBMeetDirect(opts = {}) {
  AppState.roomCode = String(opts.roomCode || generateRoomCode()).replace(/[^A-Z0-9-]/g, '').toUpperCase() || 'BT-CALL';
  AppState.returnToBTalk = true;
  AppState.callAudioOnly = Boolean(opts.audioOnly);
  AppState.callTitle = opts.callTitle || 'BTalk Call';
  AppState.isIncomingCallJoin = Boolean(opts.isIncoming);
  AppState.speakerOn = true;
  AppState.callTranslationEnabled = opts.translationEnabled !== false;
  updateCallTranslationBtn();
  const titleEl = document.getElementById('btCallTitleName');
  if (titleEl) titleEl.textContent = AppState.callTitle;
  const clockEl = document.getElementById('meetClockText');
  if (clockEl) clockEl.textContent = AppState.isIncomingCallJoin ? 'সংযুক্ত হচ্ছে...' : 'রিং হচ্ছে...';
  const nameInp = document.getElementById('grNameInput');
  if (nameInp && opts.displayName) nameInp.value = opts.displayName;
  const spk = document.getElementById('grSpeakLang');
  if (spk && opts.speakLang) spk.value = opts.speakLang;
  const lst = document.getElementById('grListenLang');
  if (lst && opts.listenLang) lst.value = opts.listenLang;

  document.getElementById('btalkView')?.classList.add('hidden');
  document.getElementById('homeView')?.classList.add('hidden');
  document.getElementById('contactsFullView')?.classList.add('hidden');
  document.getElementById('myProfileView')?.classList.add('hidden');
  document.getElementById('notificationsView')?.classList.add('hidden');
  document.getElementById('settingsView')?.classList.add('hidden');
  document.getElementById('incomingCallModal')?.classList.add('hidden');
  document.getElementById('btCallLangDrawer')?.classList.add('hidden');
  document.getElementById('subtitlesBox')?.classList.add('hidden');

  const meetEl = document.getElementById('meetingView');
  if (meetEl) {
    meetEl.classList.toggle('bt-audio-call-mode', AppState.callAudioOnly);
  }
  const camBtn = document.getElementById('btnCam');
  if (camBtn) camBtn.classList.toggle('hidden', AppState.callAudioOnly);

  // Wait cleanly for Android runtime Mic (+ Camera for Video Call) permission before calling getUserMedia!
  try {
    await waitForNativeCallPermissions(!AppState.callAudioOnly);
    window.BMeetNativeVoice?.setCallAudioMode?.(true, true);
  } catch (_) {}

  // Play gentle outgoing ringback sound immediately so caller hears ringing while waiting for pickup!
  if (!AppState.isIncomingCallJoin) {
    startCallRingbackTone();
  }

  // Audio calls acquire microphone ONLY; Video calls acquire Camera + Mic cleanly!
  let stream = await BMeetRTC.acquireLocalMedia(AppState.callAudioOnly);
  if (!stream) {
    await new Promise((r) => setTimeout(r, 500));
    stream = await BMeetRTC.acquireLocalMedia(AppState.callAudioOnly);
  }
  if (!stream) {
    showToast(AppState.callAudioOnly
      ? '🎙️ মাইক্রোফোন পারমিশন Allow করুন।'
      : '📹 ক্যামেরা ও মাইক্রোফোন পারমিশন Allow করুন।');
  }
  if (AppState.callAudioOnly) {
    BMeetRTC.setCam(false);
    AppState.lowNetworkMode = true;
  } else {
    BMeetRTC.setCam(true);
    AppState.lowNetworkMode = false;
  }
  await enterMeetingRoom();
  const lowBtn = document.getElementById('lowNetBtn');
  if (lowBtn) lowBtn.classList.toggle('btn-teal-soft', AppState.lowNetworkMode);
  if (!AppState.callAudioOnly && opts.autoScreenShare && typeof toggleScreenShare === 'function') {
    setTimeout(() => toggleScreenShare(), 450);
  }
}

function toggleLowNetworkMode() {
  AppState.lowNetworkMode = !AppState.lowNetworkMode;
  const btn = document.getElementById('lowNetBtn');
  if (AppState.lowNetworkMode) {
    BMeetRTC.setCam(false);
    postRoomEvent({ type: 'media-state', cam: false });
    btn?.classList.add('btn-teal-soft');
    if (btn) btn.textContent = '📶 Low Data: ON';
    showToast('📶 Low Network Mode ON — Audio prioritized, video paused.');
  } else {
    BMeetRTC.setCam(true);
    postRoomEvent({ type: 'media-state', cam: true });
    btn?.classList.remove('btn-teal-soft');
    if (btn) btn.textContent = '📶 Low Data';
    showToast('📹 Low Network Mode OFF — HD video restored.');
  }
  updateDockButtons();
  renderVideoGrid();
}

// ==================== ASSISTIVE MODES (NON-SPEAKING / DEAF & BLIND / VOICE-FIRST) ====================
function setAssistMode(mode, syncProfile = true) {
  const valid = ['standard', 'text-assist', 'voice-assist'].includes(mode) ? mode : 'standard';
  AppState.assistMode = valid;
  localStorage.setItem('bimi_assist_mode', valid);
  applyAssistModeUI(valid, true);

  if (AppState.sse) {
    postRoomEvent({ type: 'media-state', assistMode: valid });
  }
  if (syncProfile && typeof BTalkApp !== 'undefined' && BTalkApp.user) {
    BTalkApp.syncAssistMode(valid);
  }
}

function applyAssistModeUI(mode, announce = false) {
  ['assistModeSelect', 'grAssistMode', 'liveAssistMode', 'setAssistModeDd'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = mode;
  });

  document.body.classList.toggle('assist-text-mode', mode === 'text-assist');
  document.body.classList.toggle('assist-voice-mode', mode === 'voice-assist');
  document.body.classList.toggle('bimi-accessible', mode !== 'standard');

  const blindDeck = document.getElementById('blindVoiceDeck');
  const quickRow = document.getElementById('assistQuickPhrases');
  const subTag = document.getElementById('subBoxTag');

  if (blindDeck) blindDeck.classList.toggle('hidden', mode !== 'voice-assist');
  if (quickRow) quickRow.classList.toggle('hidden', mode !== 'text-assist');

  if (mode === 'text-assist') {
    document.getElementById('subtitlesBox')?.classList.remove('hidden');
    if (subTag) subTag.textContent = '✍️ ' + (typeof tSite === 'function' ? tSite('assistDeafTitle') : 'Deaf & Hard-of-Hearing Assist');
    renderAssistQuickPhrases();
    if (announce) {
      const msg = typeof tSite === 'function' ? tSite('toastDeafOn') : 'Deaf & Hard-of-Hearing Mode ON';
      showToast(`✍️ ${msg}`);
      if (typeof BTalkApp !== 'undefined' && typeof BTalkApp.triggerVisualAlert === 'function') {
        BTalkApp.triggerVisualAlert(`✍️ ${msg}`, false);
      }
    }
  } else if (mode === 'voice-assist') {
    VoiceAI.ttsEnabled = true;
    const ttsBtn = document.getElementById('ttsToggleBtn');
    if (ttsBtn) {
      ttsBtn.textContent = '🔊';
      ttsBtn.classList.add('active');
    }
    if (subTag) subTag.textContent = '🔊 ' + (typeof tSite === 'function' ? tSite('assistBlindTitle') : 'Blind & Low-Vision Assist');
    if (announce) {
      const msg = typeof tSite === 'function' ? tSite('toastBlindOn') : 'Blind & Low-Vision Mode ON';
      showToast(`🔊 ${msg}`);
      VoiceAI.announceStatus(msg, typeof getSiteLang === 'function' ? getSiteLang() : (AppState.listenLang || 'en'), true);
    }
  } else {
    if (subTag) subTag.textContent = '🌐 BTalk Live Voice Translator';
    if (announce) {
      const msg = typeof tSite === 'function' ? tSite('toastStdOn') : 'Standard Mode active';
      showToast(`♿ ${msg}`);
    }
  }
  if (typeof BTalkApp !== 'undefined' && typeof BTalkApp.syncAssistHeaderBadge === 'function') {
    BTalkApp.syncAssistHeaderBadge();
  }

  if (typeof BTalkApp !== 'undefined' && typeof BTalkApp.renderQuickPhrases === 'function') {
    BTalkApp.renderQuickPhrases();
  }
}

function renderAssistQuickPhrases() {
  const row = document.getElementById('assistQuickPhrases');
  if (!row) return;
  const lang = AppState.speakLang || 'bn';
  const list = (typeof ASSIST_QUICK_PHRASES !== 'undefined' && ASSIST_QUICK_PHRASES[lang]) || ASSIST_QUICK_PHRASES?.en || [];
  row.innerHTML = list.map((phrase, idx) =>
    `<button class="assist-phrase-chip" onclick="sendAssistQuickPhrase(${idx})">${escapeHtml(phrase)}</button>`
  ).join('');
}

function sendAssistQuickPhrase(idx) {
  const lang = AppState.speakLang || 'bn';
  const list = (typeof ASSIST_QUICK_PHRASES !== 'undefined' && ASSIST_QUICK_PHRASES[lang]) || ASSIST_QUICK_PHRASES?.en || [];
  const text = list[idx];
  if (text) sendManualVoicePhrase(text);
}

function checkAssistPeerBanner() {
  const banner = document.getElementById('assistPeerBanner');
  const txt = document.getElementById('assistPeerBannerText');
  if (!banner) return;
  const textPeer = (AppState.participants || []).find(
    (p) => p.id !== AppState.peerId && p.assistMode === 'text-assist'
  );
  if (textPeer && !VoiceAI.listening) {
    if (txt) {
      txt.textContent = `✍️ ${textPeer.name} is in Text & Captions Mode — Enable Live Captions so your spoken words appear as live writing on their screen!`;
    }
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function enableLiveCaptionsForPeer() {
  if (!VoiceAI.listening) toggleLiveVoiceRecognition();
  document.getElementById('assistPeerBanner')?.classList.add('hidden');
}

// ==================== NAVIGATION & GREEN ROOM ====================
function goHome() {
  switchBimiModule('bmeet');
}

function joinFromHome() {
  const raw = document.getElementById('homeRoomInput')?.value.trim() || 'BCT-2026';
  openGreenRoom(raw.toUpperCase());
}

function startFourLanguageDemo() {
  AppState.pendingAutoDemo = true;
  openGreenRoom('BCT-DEMO');
}

function syncGreenRoomUnifiedIdentity() {
  const user = (typeof BTalkApp !== 'undefined' && BTalkApp.user) ? BTalkApp.user : null;
  const badge = document.getElementById('grSignedInBadge');
  const guestRow = document.getElementById('grGuestNameRow');
  const inp = document.getElementById('grNameInput');
  if (user) {
    if (badge) badge.classList.remove('hidden');
    if (guestRow) guestRow.classList.add('hidden');
    const nmEl = document.getElementById('grSignedInName');
    const idEl = document.getElementById('grSignedInId');
    if (nmEl) nmEl.textContent = user.displayName;
    if (idEl) idEl.textContent = user.btalkId;
    if (inp) inp.value = user.displayName;
  } else {
    if (badge) badge.classList.add('hidden');
    if (guestRow) guestRow.classList.remove('hidden');
  }
  updateGreenRoomAvatar();
}

async function openGreenRoom(roomCode) {
  AppState.roomCode = roomCode.replace(/[^A-Z0-9-]/g, '') || 'BCT-2026';
  document.getElementById('grRoomCode').textContent = AppState.roomCode;
  const homeInp = document.getElementById('homeRoomInput');
  if (homeInp) homeInp.value = AppState.roomCode;
  syncGreenRoomUnifiedIdentity();
  document.getElementById('homeView').classList.add('hidden');
  document.getElementById('btalkView')?.classList.add('hidden');
  document.getElementById('greenRoomView').classList.remove('hidden');

  const stream = await BMeetRTC.acquireLocalMedia();
  const vid = document.getElementById('grPreviewVideo');
  const offOverlay = document.getElementById('grVideoOffOverlay');
  if (stream && vid) {
    vid.srcObject = stream;
    offOverlay.classList.add('hidden');
  } else {
    offOverlay.classList.remove('hidden');
  }
  updatePreJoinButtons();

  if (AppState.pendingAutoDemo) {
    // Let user jump straight into demo if clicked "Try 4-Language Demo"
    enterMeetingRoom();
  }
}

function closeGreenRoom() {
  AppState.pendingAutoDemo = false;
  BMeetRTC.stopLocalMedia();
  document.getElementById('greenRoomView').classList.add('hidden');
  if (typeof BimiShell !== 'undefined' && BimiShell.currentRoute && BimiShell.currentRoute !== 'bmit-home') {
    BimiShell.applyView(BimiShell.currentRoute, BimiShell.navCtx, false);
  } else {
    document.getElementById('homeView').classList.remove('hidden');
  }
}

function togglePreJoinMic() {
  BMeetRTC.setMic(!BMeetRTC.micOn);
  updatePreJoinButtons();
}

function togglePreJoinCam() {
  BMeetRTC.setCam(!BMeetRTC.camOn);
  const offOverlay = document.getElementById('grVideoOffOverlay');
  offOverlay?.classList.toggle('hidden', BMeetRTC.camOn && !!BMeetRTC.localStream);
  updatePreJoinButtons();
}

function updatePreJoinButtons() {
  const m = document.getElementById('grMicBtn');
  const c = document.getElementById('grCamBtn');
  if (m) {
    m.classList.toggle('active', BMeetRTC.micOn);
    m.classList.toggle('off', !BMeetRTC.micOn);
  }
  if (c) {
    c.classList.toggle('active', BMeetRTC.camOn);
    c.classList.toggle('off', !BMeetRTC.camOn);
  }
}

function toggleStudioLight() {
  BMeetRTC.studioLight = !BMeetRTC.studioLight;
  document.getElementById('grPreviewVideo')?.classList.toggle('studio-light-on', BMeetRTC.studioLight);
  document.getElementById('selfVideoEl')?.classList.toggle('studio-light-on', BMeetRTC.studioLight);
  document.getElementById('grLightBtn')?.classList.toggle('active', BMeetRTC.studioLight);
  document.getElementById('btnStudioLight')?.classList.toggle('active', BMeetRTC.studioLight);
  showToast(BMeetRTC.studioLight ? '✨ AI Studio Light Enabled' : 'AI Studio Light Off');
}

function toggleBgBlur() {
  BMeetRTC.bgBlur = !BMeetRTC.bgBlur;
  document.getElementById('grPreviewVideo')?.classList.toggle('bg-blur-soft', BMeetRTC.bgBlur);
  document.getElementById('grBlurBtn')?.classList.toggle('active', BMeetRTC.bgBlur);
}

// ==================== JOINING LIVE MEETING ROOM ====================
async function enterMeetingRoom() {
  const unifiedUser = (typeof BTalkApp !== 'undefined' && BTalkApp.user) ? BTalkApp.user : null;
  const fallbackName = unifiedUser ? unifiedUser.displayName : (AppState.joinedViaLink ? 'Guest' : 'Bimi User');
  AppState.displayName = unifiedUser
    ? unifiedUser.displayName
    : (document.getElementById('grNameInput')?.value.trim() || fallbackName);
  AppState.speakLang = document.getElementById('grSpeakLang')?.value || 'bn';
  AppState.listenLang = document.getElementById('grListenLang')?.value || 'en';
  AppState.preEnableWaitingRoom = Boolean(document.getElementById('grWaitingRoomChk')?.checked);

  document.getElementById('liveSpeakLang').value = AppState.speakLang;
  document.getElementById('liveListenLang').value = AppState.listenLang;
  document.getElementById('meetRoomBadge').textContent = AppState.roomCode;

  // Use preloaded STUN/TURN ICE config immediately so calling starts fast (refresh in background!)
  if (!BMeetRTC._icePreloaded) {
    BMeetRTC._icePreloaded = true;
    BMeetRTC.loadIceConfig().catch(() => {});
  }

  // Update browser URL cleanly so copying from address bar shares the live room directly
  try {
    history.replaceState({}, '', `/room/${encodeURIComponent(AppState.roomCode)}`);
  } catch (_) {}

  connectRoomStream(false);
}

function setReconnectBanner(show, msg = '🔄 Connection interrupted — reconnecting automatically...') {
  const el = document.getElementById('reconnectBanner');
  const txt = document.getElementById('reconnectBannerText');
  if (txt) txt.textContent = msg;
  el?.classList.toggle('hidden', !show);
}

function updateNetworkQualityUI(info) {
  const badge = document.getElementById('netQualityBadge');
  const label = document.getElementById('netQualityLabel');
  if (!badge || !label) return;
  const lvl = info.level || 'good';
  badge.classList.remove('good', 'fair', 'weak');
  badge.classList.add(lvl);
  if (info.offline) {
    label.textContent = 'Offline';
  } else {
    const text = lvl === 'good' ? 'Good' : (lvl === 'fair' ? 'Fair' : 'Weak');
    label.textContent = info.rttMs ? `${text} • ${info.rttMs}ms` : text;
  }
  const selfDot = document.querySelector(`#tile-${AppState.peerId} .net-dot`);
  if (selfDot) {
    selfDot.className = `net-dot ${lvl}`;
    selfDot.title = `Network: ${label.textContent}`;
  }
  if (AppState.lastBroadcastQuality !== lvl && AppState.sse) {
    AppState.lastBroadcastQuality = lvl;
    postRoomEvent({ type: 'media-state', networkQuality: lvl });
  }
}

function connectRoomStream(isReconnect = false) {
  if (AppState.sse) AppState.sse.close();

  const qs = new URLSearchParams({
    room: AppState.roomCode,
    peerId: AppState.peerId,
    name: AppState.displayName,
    speakLang: AppState.speakLang,
    listenLang: AppState.listenLang,
    assistMode: AppState.assistMode || 'standard'
  });
  if (AppState.preEnableWaitingRoom) qs.set('waitingRoom', '1');

  const es = new EventSource(`/api/room/stream?${qs.toString()}`);
  AppState.sse = es;

  es.onerror = () => {
    if (!document.getElementById('meetingView')?.classList.contains('hidden')) {
      setReconnectBanner(true, '🔄 Signaling interrupted — reconnecting to BMeet automatically...');
    }
  };

  BMeetRTC.onConnectionStatusFn = (peerId, status, attempt) => {
    if (status === 'reconnecting') {
      setReconnectBanner(true, `🔄 Reconnecting WebRTC video stream (attempt ${attempt}/4)...`);
    } else if (status === 'connected') {
      setReconnectBanner(false);
    } else if (status === 'failed') {
      showToast('⚠️ Weak network detected — switched to best-effort reconnect.');
    }
  };

  es.addEventListener('room-locked', (e) => {
    const d = JSON.parse(e.data);
    showToast('🔒 ' + d.message);
    leaveMeeting();
  });

  es.addEventListener('waiting-room', (e) => {
    const d = JSON.parse(e.data);
    const msgEl = document.getElementById('waitingMessage');
    if (msgEl) {
      msgEl.innerHTML = `${escapeHtml(d.message)} (Room <strong id="waitingRoomId">${escapeHtml(d.roomId)}</strong>)`;
    }
    document.getElementById('waitingOverlay').classList.remove('hidden');
  });

  es.addEventListener('lobby-denied', (e) => {
    const d = JSON.parse(e.data);
    showToast('❌ ' + d.message);
    leaveMeeting();
  });

  es.addEventListener('room-joined', (e) => {
    const data = JSON.parse(e.data);
    document.getElementById('waitingOverlay').classList.add('hidden');
    document.getElementById('mainTopbar').classList.add('hidden');
    document.getElementById('mobileDynNav')?.classList.add('hidden');
    document.getElementById('greenRoomView').classList.add('hidden');
    document.getElementById('homeView').classList.add('hidden');
    document.getElementById('meetingView').classList.remove('hidden');

    AppState.role = data.self.role;
    AppState.participants = data.participants || [];
    AppState.waitingGuests = data.waiting || [];
    AppState.locked = !!data.locked;
    AppState.waitingRoomEnabled = !!data.waitingRoomEnabled;
    AppState.spotlightId = data.spotlightId || null;
    AppState.chat = data.chat || [];
    AppState.polls = data.polls || [];
    AppState.notes = data.notes || [];
    AppState.breakoutRooms = data.breakoutRooms || [];

    setReconnectBanner(false);
    startClock();
    syncHostUI();
    updateDockButtons();
    renderVideoGrid();
    renderParticipantsList();
    renderChatList();
    renderPollsList();
    renderBreakoutsList();
    renderNotesList();
    applyAssistModeUI(AppState.assistMode, false);
    checkAssistPeerBanner();
    BMeetRTC.startQualityMonitor(updateNetworkQualityUI);
    syncCallLanguageControls();
    BMeetRTC.syncCrossLanguageVolumes(AppState.participants, AppState.peerId, AppState.listenLang, AppState.callTranslationEnabled !== false);
    syncAutoLiveTranslation();
    if (!AppState.callAudioOnly && (AppState.participants || []).length > 1) {
      scheduleAutoHideVideoControls();
    }

    if (AppState.assistMode === 'voice-assist') {
      // Blind / Voice-First Mode: audio-first focus + auto-announce + auto-start live speech translation
      BMeetRTC.setCam(false);
      postRoomEvent({ type: 'media-state', cam: false, assistMode: 'voice-assist' });
      updateDockButtons();
      renderVideoGrid();
      VoiceAI.announceStatus(`Joined room ${AppState.roomCode}. Press Alt M for mic, Alt R to repeat speech, Alt L to leave.`, AppState.listenLang, true);
      if (!VoiceAI.listening) toggleLiveVoiceRecognition();
    } else if (AppState.assistMode === 'text-assist') {
      document.getElementById('subtitlesBox')?.classList.remove('hidden');
      renderAssistQuickPhrases();
      setTimeout(() => document.getElementById('manualVoiceInput')?.focus(), 250);
    }

    if (isReconnect) {
      showToast('✅ কল পুনরায় যুক্ত হয়েছে');
    } else if ((AppState.participants || []).length > 1) {
      stopCallRingbackTone();
      const other = AppState.participants.find((p) => p.id !== AppState.peerId);
      const tEl = document.getElementById('btCallTitleName');
      if (other && tEl) tEl.textContent = other.name;
    }

    if (AppState.pendingAutoDemo) {
      AppState.pendingAutoDemo = false;
      setTimeout(() => toggleFourLangDemoInRoom(true), 400);
    }
  });

  es.addEventListener('peer-joined', (e) => {
    const data = JSON.parse(e.data);
    stopCallRingbackTone();
    AppState.participants = data.participants || [];
    const tEl = document.getElementById('btCallTitleName');
    if (data.peer?.name && tEl) tEl.textContent = data.peer.name;
    renderVideoGrid(true);
    renderParticipantsList();
    checkAssistPeerBanner();
    BMeetRTC.syncCrossLanguageVolumes(AppState.participants, AppState.peerId, AppState.listenLang, AppState.callTranslationEnabled !== false);
    syncAutoLiveTranslation();
    if (!AppState.callAudioOnly) {
      scheduleAutoHideVideoControls();
    }
    showToast(`🟢 ${data.peer.name} কলে যুক্ত হয়েছেন`);
    VoiceAI.announceStatus(`${data.peer.name} joined the call.`, AppState.listenLang);

    // Existing peers initiate WebRTC offer to newly joined peer
    BMeetRTC.createOfferFor(data.peer.id, sendWebRTCSignal, attachRemoteStream);
  });

  es.addEventListener('peer-left', (e) => {
    const data = JSON.parse(e.data);
    BMeetRTC.closePeer(data.peerId);
    AppState.participants = data.participants || [];
    renderVideoGrid(true);
    renderParticipantsList();
    checkAssistPeerBanner();
    showToast(`🚪 ${data.name} কল থেকে বেরিয়ে গেছেন`);
    VoiceAI.announceStatus(`${data.name} left the call.`, AppState.listenLang);
  });

  es.addEventListener('webrtc-signal', (e) => {
    const data = JSON.parse(e.data);
    BMeetRTC.handleSignal(data.from, data.signalType, data.payload, sendWebRTCSignal, attachRemoteStream);
  });

  es.addEventListener('participants-updated', (e) => {
    const data = JSON.parse(e.data);
    AppState.participants = data.participants || [];
    AppState.spotlightId = data.spotlightId || null;
    renderVideoGrid(false);
    renderParticipantsList();
    checkAssistPeerBanner();
    BMeetRTC.syncCrossLanguageVolumes(AppState.participants, AppState.peerId, AppState.listenLang, AppState.callTranslationEnabled !== false);
    syncAutoLiveTranslation();
  });

  es.addEventListener('chat', async (e) => {
    const msg = JSON.parse(e.data);
    AppState.chat.push(msg);
    await renderChatList();

    const drawerClosed = document.getElementById('sideDrawer')?.classList.contains('hidden');
    if (drawerClosed || AppState.activeDrawerTab !== 'chat') {
      AppState.unreadChat += 1;
      updateChatUnreadBadges();
      if (msg.peerId !== AppState.peerId) {
        const preview = msg.text.length > 52 ? msg.text.slice(0, 52) + '…' : msg.text;
        showToast(`💬 ${msg.author}: "${preview}" (Click to view)`, () => openDrawerTab('chat'));
      }
    }
  });

  es.addEventListener('reaction', (e) => {
    const data = JSON.parse(e.data);
    spawnFloatingReaction(data.emoji, data.author);
  });

  es.addEventListener('voice-interim', (e) => {
    const ev = JSON.parse(e.data);
    handleIncomingInterimSpeech(ev);
  });

  es.addEventListener('voice-speech', (e) => {
    const ev = JSON.parse(e.data);
    handleIncomingVoiceSpeech(ev);
  });

  es.addEventListener('polls-updated', (e) => {
    const data = JSON.parse(e.data);
    AppState.polls = data.polls || [];
    renderPollsList();
  });

  es.addEventListener('note-added', (e) => {
    const note = JSON.parse(e.data);
    AppState.notes.push(note);
    renderNotesList();
  });

  es.addEventListener('breakouts-updated', (e) => {
    const data = JSON.parse(e.data);
    AppState.breakoutRooms = data.breakoutRooms || [];
    renderBreakoutsList();
  });

  es.addEventListener('room-settings', (e) => {
    const d = JSON.parse(e.data);
    AppState.locked = !!d.locked;
    AppState.waitingRoomEnabled = !!d.waitingRoomEnabled;
    syncHostUI();
  });

  es.addEventListener('lobby-knock', (e) => {
    const guest = JSON.parse(e.data);
    AppState.waitingGuests.push(guest);
    syncHostUI();
    showToast(`🔔 ${guest.name} is knocking in the Waiting Room!`);
  });

  es.addEventListener('host-changed', (e) => {
    const d = JSON.parse(e.data);
    if (d.hostId === AppState.peerId) {
      AppState.role = 'host';
      syncHostUI();
      showToast('🛡️ You are now the BMeet Host');
    }
  });

  es.addEventListener('host-command', (e) => {
    const d = JSON.parse(e.data);
    if (d.action === 'mute-all') {
      BMeetRTC.setMic(false);
      updateDockButtons();
      showToast(`🔇 Host (${d.by}) muted all participants`);
    } else if (d.action === 'kicked') {
      showToast(`You were removed from the meeting by Host (${d.by}).`);
      leaveMeeting();
    }
  });
}

function sendWebRTCSignal(toPeerId, signalType, payload) {
  fetch('/api/room/signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room: AppState.roomCode, from: AppState.peerId, to: toPeerId, signalType, payload })
  }).catch(() => {});
}

function postRoomEvent(payload) {
  return fetch('/api/room/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room: AppState.roomCode, peerId: AppState.peerId, ...payload })
  }).catch(() => {});
}

function ensureRemoteAudioPlayback(remotePeerId, stream) {
  const sink = document.getElementById('btRemoteAudioSink');
  if (!sink || !stream) return;
  let aud = document.getElementById(`remote-audio-${remotePeerId}`);
  if (!aud) {
    aud = document.createElement('audio');
    aud.id = `remote-audio-${remotePeerId}`;
    aud.autoplay = true;
    aud.playsInline = true;
    aud.setAttribute('playsinline', '');
    aud.setAttribute('autoplay', '');
    sink.appendChild(aud);
  }
  if (aud.srcObject !== stream) aud.srcObject = stream;
  aud.muted = false;
  aud.volume = 1.0;
  aud.play().catch(() => {});
}

function attachRemoteStream(remotePeerId, stream) {
  stopCallRingbackTone();
  ensureRemoteAudioPlayback(remotePeerId, stream);
  const vid = document.querySelector(`video[data-remote-peer="${remotePeerId}"]`);
  if (vid) {
    vid.srcObject = stream;
    vid.muted = true; // Audio plays cleanly through dedicated <audio> sink to prevent Android WebView mute/echo!
    vid.classList.remove('hidden');
    vid.play().catch(() => {});
    const fb = vid.parentElement?.querySelector('.tile-avatar-fallback');
    if (fb && !AppState.callAudioOnly && stream.getVideoTracks().length > 0) {
      fb.classList.add('hidden');
    }
    BMeetRTC.syncCrossLanguageVolumes(AppState.participants, AppState.peerId, AppState.listenLang, AppState.callTranslationEnabled !== false);
  }
}

// ==================== VIDEO GRID RENDERER (PiP 1-on-1 + Tap-to-Swap + Tap-to-Hide + Zero Flicker!) ====================
let _lastVideoGridSig = '';
let _autoHideCtrlTimer = null;

function setCallControlsHidden(hidden) {
  AppState.callControlsHidden = Boolean(hidden);
  const view = document.getElementById('meetingView');
  if (view) view.classList.toggle('bt-controls-hidden', AppState.callControlsHidden);
  if (AppState.callControlsHidden) {
    document.getElementById('btCallLangDrawer')?.classList.add('hidden');
  }
}

function scheduleAutoHideVideoControls() {
  if (_autoHideCtrlTimer) clearTimeout(_autoHideCtrlTimer);
  if (AppState.callAudioOnly) return;
  _autoHideCtrlTimer = setTimeout(() => {
    const meetOpen = !document.getElementById('meetingView')?.classList.contains('hidden');
    const drawerOpen = !document.getElementById('btCallLangDrawer')?.classList.contains('hidden');
    const inputFocused = document.activeElement?.id === 'btInCallWriteInput';
    if (meetOpen && !AppState.callAudioOnly && !drawerOpen && !inputFocused && (AppState.participants || []).length > 1) {
      setCallControlsHidden(true);
    }
  }, 2400);
}

function toggleCallUiOverlay(ev) {
  if (AppState.callAudioOnly) return;
  if (ev && ev.target && ev.target.closest('button, select, input, .pip-mini, .bt-call-lang-drawer, .bt-incall-write-bar')) return;
  if (_autoHideCtrlTimer) clearTimeout(_autoHideCtrlTimer);
  setCallControlsHidden(!AppState.callControlsHidden);
}

function swapPipVideo(ev) {
  if (ev) ev.stopPropagation();
  AppState.pipSwapped = !AppState.pipSwapped;
  const grid = document.getElementById('videoGrid');
  if (!grid || !grid.classList.contains('bt-pip-mode')) return;
  grid.querySelectorAll('.video-tile').forEach((tile) => {
    const isSelf = tile.classList.contains('self-tile');
    const isMain = AppState.pipSwapped ? isSelf : !isSelf;
    tile.classList.toggle('pip-main', isMain);
    tile.classList.toggle('pip-mini', !isMain);
  });
}

function toggleCallVideoZoom() {
  AppState.videoZoomFill = AppState.videoZoomFill === false;
  const view = document.getElementById('meetingView');
  if (view) view.classList.toggle('bt-video-fit-mode', !AppState.videoZoomFill);
  const btn = document.getElementById('btCallZoomBtn');
  if (btn) btn.classList.toggle('active', !AppState.videoZoomFill);
  showToast(AppState.videoZoomFill ? '⛶ ফুল স্ক্রিন জুম' : '🖼️ সম্পূর্ণ ভিডিও (Fit)');
}

function toggleCallLandscape() {
  AppState.videoLandscape = !AppState.videoLandscape;
  const view = document.getElementById('meetingView');
  if (view) view.classList.toggle('bt-video-landscape', AppState.videoLandscape);
  const btn = document.getElementById('btCallRotateBtn');
  if (btn) btn.classList.toggle('active', AppState.videoLandscape);
  try {
    window.BMeetNativeVoice?.setScreenOrientation?.(AppState.videoLandscape ? 'landscape' : 'portrait');
  } catch (_) {}
  try {
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
      if (AppState.videoLandscape) screen.orientation.lock('landscape').catch(() => {});
      else screen.orientation.unlock?.();
    }
  } catch (_) {}
  showToast(AppState.videoLandscape ? '⟳ চওড়া স্ক্রিন (Landscape) চালু' : '⟳ স্বাভাবিক স্ক্রিন (Portrait)');
}

function sendInCallQuickWrite() {
  const inp = document.getElementById('btInCallWriteInput');
  const text = (inp?.value || '').trim();
  if (!text) return;
  inp.value = '';
  const lang = document.getElementById('btInCallWriteLang')?.value || AppState.speakLang || 'bn';
  AppState.speakLang = lang;
  postRoomEvent({ type: 'voice-speech', lang, text, inputMode: 'typed' });
  showToast('💬 পাঠানো হয়েছে');
}

function renderVideoGrid(forceRebuild = false) {
  const grid = document.getElementById('videoGrid');
  if (!grid) return;

  const tiles = [...AppState.participants];
  if (AppState.demoTilesActive) {
    DEMO_PARTICIPANTS.forEach((dp) => {
      tiles.push({
        id: dp.id,
        name: dp.name,
        speakLang: dp.speakLang,
        listenLang: dp.listenLang,
        role: 'demo',
        mic: true,
        cam: false,
        hand: false,
        color: dp.color,
        initials: dp.initials
      });
    });
  }

  const presenter = tiles.find((p) => (p.id === AppState.peerId ? BMeetRTC.isScreenSharing : !!p.screenSharing));
  const banner = document.getElementById('presentingBanner');
  const bannerTxt = document.getElementById('presentingBannerText');
  if (presenter && banner) {
    const isSelfPresenting = presenter.id === AppState.peerId;
    if (bannerTxt) {
      bannerTxt.textContent = isSelfPresenting
        ? 'You are presenting your screen to everyone'
        : `${presenter.name} is presenting their screen`;
    }
    const stopBtn = banner.querySelector('button');
    if (stopBtn) stopBtn.classList.toggle('hidden', !isSelfPresenting);
    banner.classList.remove('hidden');
  } else {
    banner?.classList.add('hidden');
  }

  const isPip1on1 = !AppState.callAudioOnly && !presenter && !AppState.spotlightMode && !AppState.spotlightId && tiles.length === 2;
  const sig = `${tiles.map((t) => t.id).join(',')}|p:${presenter?.id || ''}|s:${AppState.spotlightId || ''}|pip:${isPip1on1 ? 1 : 0}|a:${AppState.callAudioOnly ? 1 : 0}`;

  // Smooth in-place update when participants haven't changed -> ZERO video black flash or jumping!
  if (!forceRebuild && sig === _lastVideoGridSig && grid.children.length === tiles.length) {
    tiles.forEach((p) => {
      const isSelf = p.id === AppState.peerId;
      const tile = document.getElementById(`tile-${p.id}`);
      if (!tile) return;
      const hasStream = isSelf
        ? (BMeetRTC.isScreenSharing ? !!BMeetRTC.screenStream : (BMeetRTC.camOn && !!BMeetRTC.localStream))
        : BMeetRTC.remoteStreams.has(p.id);
      const vid = tile.querySelector('video');
      const fb = tile.querySelector('.tile-avatar-fallback');
      if (vid) {
        vid.classList.toggle('hidden', !hasStream);
        if (isSelf) {
          vid.classList.toggle('mirrored', !BMeetRTC.isScreenSharing);
          vid.classList.toggle('studio-light-on', Boolean(BMeetRTC.studioLight));
          vid.classList.toggle('bg-blur-soft', Boolean(BMeetRTC.bgBlur));
        }
      }
      if (fb) fb.classList.toggle('hidden', hasStream && !AppState.callAudioOnly);
      const nameEl = tile.querySelector('.tile-name');
      if (nameEl) {
        nameEl.innerHTML = `<span class="net-dot ${escapeHtml(p.networkQuality || 'good')}"></span>${escapeHtml(p.name)}${isSelf ? ' (You)' : ''} ${p.mic ? '' : '🔇'}`;
      }
      if (isPip1on1) {
        const isMain = AppState.pipSwapped ? isSelf : !isSelf;
        tile.classList.toggle('pip-main', isMain);
        tile.classList.toggle('pip-mini', !isMain);
      }
    });
    return;
  }
  _lastVideoGridSig = sig;

  grid.className = 'video-grid';
  if (presenter) {
    grid.classList.add('presentation-mode');
  } else if (isPip1on1) {
    grid.classList.add('bt-pip-mode');
  } else if (AppState.spotlightMode || AppState.spotlightId) {
    grid.classList.add('spotlight-mode');
  } else if (tiles.length === 1) {
    grid.classList.add('count-1');
  } else if (tiles.length === 2) {
    grid.classList.add('count-2');
  }

  grid.onclick = (ev) => toggleCallUiOverlay(ev);

  grid.innerHTML = tiles.map((p) => {
    const isSelf = p.id === AppState.peerId;
    const isSpot = AppState.spotlightId === p.id;
    const isPresenting = presenter && presenter.id === p.id;
    const isMain = isPip1on1 ? (AppState.pipSwapped ? isSelf : !isSelf) : false;
    const pipCls = isPip1on1 ? (isMain ? 'pip-main' : 'pip-mini') : '';
    const hasStream = isSelf
      ? (BMeetRTC.isScreenSharing ? !!BMeetRTC.screenStream : (BMeetRTC.camOn && !!BMeetRTC.localStream))
      : BMeetRTC.remoteStreams.has(p.id);
    const speakCode = VOICE_LANGS[p.speakLang]?.code || 'BN';
    const listenCode = VOICE_LANGS[p.listenLang]?.code || 'EN';
    const avatarBg = p.color || (isSelf ? '#0F766E' : '#1E3A8A');

    return `
      <div class="video-tile ${isSelf ? 'self-tile' : ''} ${pipCls} ${isSpot ? 'is-spotlight' : ''} ${isPresenting ? 'is-presenting' : ''}" id="tile-${p.id}" onclick="if(this.classList.contains('pip-mini')) swapPipVideo(event)">
        <video
          ${isSelf ? 'id="selfVideoEl" muted' : `data-remote-peer="${p.id}"`}
          autoplay playsinline
          class="${hasStream ? '' : 'hidden'} ${isSelf && !BMeetRTC.isScreenSharing ? 'mirrored' : ''} ${isSelf && BMeetRTC.studioLight ? 'studio-light-on' : ''} ${isSelf && BMeetRTC.bgBlur ? 'bg-blur-soft' : ''}">
        </video>
        <div class="tile-avatar-fallback ${hasStream && !AppState.callAudioOnly ? 'hidden' : ''}">
          <div class="big-avatar" style="background:${avatarBg};">${escapeHtml(p.initials || getInitials(p.name))}</div>
          <div style="font-weight:700;">${escapeHtml(p.name)}</div>
          <div style="font-size:0.75rem;color:#94A3B8;">🎙 ${VOICE_LANGS[p.speakLang]?.name || p.speakLang} → 🔊 ${VOICE_LANGS[p.listenLang]?.name || p.listenLang}</div>
        </div>
        <div class="tile-top-badges">
          <span class="lang-badge">🎙 ${speakCode} • 🔊 ${listenCode}</span>
          <div class="tile-top-right-badges">
            ${p.assistMode === 'text-assist' ? '<span class="assist-badge-tile">✍️ Captions</span>' : (p.assistMode === 'voice-assist' ? '<span class="assist-badge-tile">🔊 Voice-First</span>' : '')}
            ${isPresenting ? '<span class="present-badge">🖥️ Presenting</span>' : ''}
            <span class="speaking-pill"><span class="eq-bars"><i></i><i></i><i></i></span> Speaking</span>
            ${p.hand ? '<span class="hand-badge">✋ Hand Up</span>' : ''}
          </div>
        </div>
        <div class="tile-footer">
          <span class="tile-name"><span class="net-dot ${escapeHtml(p.networkQuality || 'good')}" title="Network: ${escapeHtml(p.networkQuality || 'good')}"></span>${escapeHtml(p.name)}${isSelf ? ' (You)' : ''} ${p.mic ? '' : '🔇'}</span>
          <button class="tile-pin-btn" onclick="pinTile('${p.id}')" title="Spotlight">📌</button>
        </div>
      </div>
    `;
  }).join('');

  // Bind live MediaStreams to video elements
  const selfVid = document.getElementById('selfVideoEl');
  if (selfVid) {
    const src = BMeetRTC.isScreenSharing ? BMeetRTC.screenStream : BMeetRTC.localStream;
    if (src) selfVid.srcObject = src;
  }
  for (const [rid, stream] of BMeetRTC.remoteStreams.entries()) {
    ensureRemoteAudioPlayback(rid, stream);
    const rv = document.querySelector(`video[data-remote-peer="${rid}"]`);
    if (rv) {
      rv.srcObject = stream;
      rv.muted = true;
      rv.play().catch(() => {});
    }
  }
}

function toggleGridLayout() {
  AppState.spotlightMode = !AppState.spotlightMode;
  if (AppState.spotlightMode && !AppState.spotlightId) {
    AppState.spotlightId = AppState.peerId;
  } else if (!AppState.spotlightMode) {
    AppState.spotlightId = null;
  }
  document.getElementById('layoutBtn').textContent = AppState.spotlightMode ? '⊞ Auto Grid' : '⊞ Spotlight';
  renderVideoGrid();
}

function pinTile(id) {
  AppState.spotlightId = AppState.spotlightId === id ? null : id;
  AppState.spotlightMode = !!AppState.spotlightId;
  renderVideoGrid();
}

// ==================== MANY-TO-MANY LIVE VOICE TRANSLATOR ====================
function updateCallTranslationBtn() {
  const btn = document.getElementById('callTranslateToggleBtn');
  if (!btn) return;
  const on = AppState.callTranslationEnabled !== false;
  btn.textContent = on ? '🌐 ON' : '🌐 OFF';
  btn.classList.toggle('btn-teal-soft', on);
  btn.classList.toggle('btn-outline', !on);
}

function syncAutoLiveTranslation() {
  const on = AppState.callTranslationEnabled !== false;
  const peers = (AppState.participants || []).filter((p) => p.id !== AppState.peerId);
  const peerWantsDiffLang = peers.some((p) => p.listenLang && p.listenLang !== AppState.speakLang);
  const needRecognition = on && AppState.assistMode !== 'text-assist' && (peerWantsDiffLang || (peers.length > 0 && AppState.speakLang !== AppState.listenLang));
  if (needRecognition && !VoiceAI.listening) {
    try { toggleLiveVoiceRecognition(true); } catch (_) {}
  } else if (!on && VoiceAI.listening) {
    try { toggleLiveVoiceRecognition(true); } catch (_) {}
  }
}

function syncCallTranslationPrefToBackend() {
  if (typeof BTalkApp !== 'undefined' && BTalkApp.token) {
    if (BTalkApp.user) {
      BTalkApp.user.speakLang = AppState.speakLang;
      BTalkApp.user.listenLang = AppState.listenLang;
    }
    if (BTalkApp.activeCallId) {
      BTalkApp.api('/api/btalk/calls/respond', {
        method: 'POST',
        body: {
          callId: BTalkApp.activeCallId,
          action: 'translation-toggle',
          enabled: AppState.callTranslationEnabled !== false,
          speakLang: AppState.speakLang,
          listenLang: AppState.listenLang
        }
      }).catch(() => {});
    }
    BTalkApp.api('/api/btalk/me/update', {
      method: 'POST',
      body: { speakLang: AppState.speakLang, listenLang: AppState.listenLang, translationConsent: true }
    }).catch(() => {});
  }
}

function syncCallLanguageControls() {
  const s = AppState.speakLang || 'bn';
  const l = AppState.listenLang || 'en';
  const ls = document.getElementById('liveSpeakLang');
  const ll = document.getElementById('liveListenLang');
  const cs = document.getElementById('callSubLangSelect');
  const cc = document.getElementById('callChatLangSelect');
  const cw = document.getElementById('btInCallWriteLang');
  const gs = document.getElementById('grSpeakLang');
  const gl = document.getElementById('grListenLang');
  if (ls) ls.value = s;
  if (ll) ll.value = l;
  if (cs) cs.value = s;
  if (cc) cc.value = s;
  if (cw) cw.value = s;
  if (gs) gs.value = s;
  if (gl) gl.value = l;
}

function toggleCallTranslation() {
  AppState.callTranslationEnabled = !(AppState.callTranslationEnabled !== false);
  updateCallTranslationBtn();
  if (!AppState.callTranslationEnabled && VoiceAI.listening) {
    toggleLiveVoiceRecognition(true);
  } else if (AppState.callTranslationEnabled) {
    VoiceAI.ttsEnabled = true;
    syncAutoLiveTranslation();
  }
  BMeetRTC.syncCrossLanguageVolumes(AppState.participants, AppState.peerId, AppState.listenLang, AppState.callTranslationEnabled !== false);
  syncCallTranslationPrefToBackend();
  showToast(
    AppState.callTranslationEnabled
      ? `🌐 ভয়েস অনুবাদ চালু (${VOICE_LANGS[AppState.speakLang]?.name} ⇄ ${VOICE_LANGS[AppState.listenLang]?.name})`
      : '🌐 ভয়েস অনুবাদ বন্ধ'
  );
}

function onLiveLanguageChanged() {
  const spVal = document.getElementById('liveSpeakLang')?.value;
  const lsVal = document.getElementById('liveListenLang')?.value;
  if (spVal) AppState.speakLang = spVal;
  if (lsVal) AppState.listenLang = lsVal;
  AppState.callTranslationEnabled = true;
  VoiceAI.ttsEnabled = true;
  updateCallTranslationBtn();
  syncCallLanguageControls();
  postRoomEvent({ type: 'media-state', speakLang: AppState.speakLang, listenLang: AppState.listenLang });
  syncCallTranslationPrefToBackend();
  BMeetRTC.syncCrossLanguageVolumes(AppState.participants, AppState.peerId, AppState.listenLang, true);

  // Restart speech recognizer in the newly selected speak language (or start it if languages differ!)
  if (VoiceAI.listening) {
    VoiceAI.stopRecognition();
    toggleLiveVoiceRecognition(true);
  } else {
    syncAutoLiveTranslation();
  }

  const sName = VOICE_LANGS[AppState.speakLang]?.name || AppState.speakLang;
  const lName = VOICE_LANGS[AppState.listenLang]?.name || AppState.listenLang;
  const subOrig = document.getElementById('subOriginal');
  const subTrans = document.getElementById('subTranslated');
  if (subOrig) subOrig.innerHTML = `🗣️ বলবেন: <strong>${sName}</strong> • 🎧 শুনবেন: <strong>${lName}</strong>`;
  if (subTrans) subTrans.textContent = `🔊 এখন অন্যের কথা ${lName} ভাষায় শোনা যাবে।`;
  showToast(`🌐 বলবেন: ${sName} ⇄ শুনবেন: ${lName}`);
  renderAssistQuickPhrases();
  renderTranscriptList();
  renderChatList();
}

function toggleLiveVoiceRecognition(silentAuto = false) {
  const btn = document.getElementById('voiceListenBtn');
  if (VoiceAI.listening) {
    VoiceAI.stopRecognition();
    BMeetRTC.restoreRawMicAfterVoiceChange();
    if (btn) {
      btn.textContent = '🎙 ভয়েস চেঞ্জ';
      btn.classList.remove('btn-danger');
      btn.classList.add('btn-teal');
    }
    if (!silentAuto) showToast('🎙 ভয়েস চেঞ্জ বন্ধ করা হয়েছে');
    VoiceAI.announceStatus('ভয়েস চেঞ্জ বন্ধ হয়েছে', AppState.listenLang);
    checkAssistPeerBanner();
  } else {
    // Release raw WebRTC mic on Android/mobile while Live Voice Change is ON so SpeechRecognizer has clean mic access
    // and the other person hears ONLY the translated voice instead of raw untranslated speech!
    if (VoiceAI.hasNativeSpeech() || /Android|iPhone|iPad/i.test(navigator.userAgent || '')) {
      BMeetRTC.releaseRawMicForVoiceChange();
    }
    const ok = VoiceAI.startRecognition(
      () => AppState.speakLang,
      (phrase, lang) => {
        postRoomEvent({ type: 'voice-speech', lang, text: phrase, inputMode: 'spoken' });
      },
      (interimText, lang) => {
        postRoomEvent({ type: 'voice-interim', lang, text: interimText });
      }
    );
    if (ok) {
      if (btn) {
        btn.textContent = '⏹ ভয়েস চেঞ্জ বন্ধ';
        btn.classList.remove('btn-teal');
        btn.classList.add('btn-danger');
      }
      document.getElementById('assistPeerBanner')?.classList.add('hidden');
      if (!silentAuto) {
        showToast(`🎙 ভয়েস চেঞ্জ চালু (${VOICE_LANGS[AppState.speakLang]?.name} → ${VOICE_LANGS[AppState.listenLang]?.name}) — এখন কথা বলুন!`);
      }
      VoiceAI.announceStatus('লাইভ ভয়েস চেঞ্জ চালু হয়েছে', AppState.listenLang);
    } else {
      BMeetRTC.restoreRawMicAfterVoiceChange();
    }
  }
}

function onCallMsgLangChanged(lang, silent = false) {
  if (!lang) return;
  AppState.speakLang = lang;
  syncCallLanguageControls();
  postRoomEvent({ type: 'media-state', speakLang: AppState.speakLang, listenLang: AppState.listenLang });
  if (VoiceAI.listening) {
    VoiceAI.stopRecognition();
    toggleLiveVoiceRecognition(true);
  }
  if (!silent && typeof showToast === 'function') {
    const label = (typeof VOICE_LANGS !== 'undefined' && VOICE_LANGS[lang]?.name) || lang;
    showToast(`🌐 Language: ${label}`);
  }
}

function sendManualVoicePhrase(customText = null) {
  const inp = document.getElementById('manualVoiceInput');
  const text = (customText !== null ? String(customText) : (inp?.value || '')).trim();
  if (!text) return;
  if (customText === null && inp) inp.value = '';
  const lang = document.getElementById('callSubLangSelect')?.value || AppState.speakLang || 'bn';
  AppState.speakLang = lang;
  postRoomEvent({ type: 'voice-speech', lang, text, inputMode: 'typed' });
}

function handleIncomingInterimSpeech(ev) {
  const el = document.getElementById('subInterim');
  if (!el) return;
  document.getElementById('subtitlesBox')?.classList.remove('hidden');
  el.textContent = `✍️ ${ev.speaker} speaking live: “${ev.text}...”`;
  el.classList.remove('hidden');
  clearTimeout(AppState.interimClearTimer);
  AppState.interimClearTimer = setTimeout(() => el.classList.add('hidden'), 4200);
}

function handleIncomingVoiceSpeech(ev) {
  const myListen = AppState.listenLang;
  const translationOn = AppState.callTranslationEnabled !== false;
  const translated = translationOn
    ? ((ev.translations && ev.translations[myListen]) || ev.originalText)
    : ev.originalText;
  const srcName = VOICE_LANGS[ev.srcLang]?.name || ev.srcLang;
  const tgtName = VOICE_LANGS[myListen]?.name || myListen;
  const modeIcon = ev.inputMode === 'typed' ? '✍️ Typed → Voice' : '🎙';

  document.getElementById('subInterim')?.classList.add('hidden');
  document.getElementById('subtitlesBox')?.classList.remove('hidden');
  document.getElementById('subOriginal').innerHTML = `${modeIcon} <strong>${escapeHtml(ev.speaker)}</strong> (${srcName}): “${escapeHtml(ev.originalText)}”`;
  document.getElementById('subTranslated').innerHTML = translationOn
    ? `🔊 <strong>You Hear (${tgtName}):</strong> “${escapeHtml(translated)}”`
    : `<span style="opacity:0.75;">🌐 Translation OFF — original speech shown above</span>`;

  appendTranscriptEntry({
    time: ev.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    speaker: ev.speaker,
    srcLang: ev.srcLang,
    originalText: ev.originalText,
    translations: ev.translations || { [ev.srcLang]: ev.originalText, [myListen]: translated }
  });

  highlightSpeakingTile(ev.peerId);

  const isSelf = ev.peerId === AppState.peerId;
  const isSoloRoom = (AppState.participants || []).length <= 1;
  if (!isSelf && AppState.assistMode === 'text-assist' && navigator.vibrate) {
    try { navigator.vibrate(60); } catch (_) {}
  }

  // Speak translated audio aloud when Live Translation is ON (or in Voice-First Blind Mode)
  if ((translationOn || AppState.assistMode === 'voice-assist') && (!isSelf || isSoloRoom)) {
    const forceVoice = AppState.assistMode === 'voice-assist';
    VoiceAI.speakTranslated(translated, translationOn ? myListen : ev.srcLang, null, forceVoice);
  }
}

function toggleVoiceAudioOutput() {
  VoiceAI.ttsEnabled = !VoiceAI.ttsEnabled;
  const btn = document.getElementById('ttsToggleBtn');
  btn.textContent = VoiceAI.ttsEnabled ? '🔊' : '🔇';
  btn.classList.toggle('active', VoiceAI.ttsEnabled);
  showToast(VoiceAI.ttsEnabled ? '🔊 Translated Voice Audio ON' : '🔇 Subtitles-Only Mode');
}

function toggleSubtitlesBox() {
  document.getElementById('subtitlesBox')?.classList.toggle('hidden');
  closeMobileDockMore();
}

function highlightSpeakingTile(id) {
  document.querySelectorAll('.video-tile.speaking').forEach((t) => t.classList.remove('speaking'));
  const el = document.getElementById(`tile-${id}`);
  if (el) {
    el.classList.add('speaking');
    setTimeout(() => el.classList.remove('speaking'), 4200);
  }
}

// 4-Language Interactive Demo (Ram=EN, Shyam=BN, Jadu=HI, Madhu=TE)
function toggleFourLangDemoInRoom(forceStart = false) {
  const btn = document.getElementById('demoRunBtn');
  if (VoiceAI.demoActive && !forceStart) {
    VoiceAI.demoActive = false;
    clearInterval(VoiceAI.demoTimer);
    AppState.demoTilesActive = false;
    btn.textContent = '▶ 4-Lang Demo';
    renderVideoGrid();
    showToast('4-Language Demo Stopped');
    return;
  }

  VoiceAI.demoActive = true;
  VoiceAI.demoStep = 0;
  AppState.demoTilesActive = true;
  btn.textContent = '⏹ Stop Demo';
  renderVideoGrid();
  showToast('🎙 4-Language Live Demo Started (Ram=EN, Shyam=BN, Jadu=HI, Madhu=TE)');

  const runTurn = async () => {
    if (!VoiceAI.demoActive) return;
    const turn = DEMO_TURNS[VoiceAI.demoStep % DEMO_TURNS.length];
    VoiceAI.demoStep++;

    const tileId = turn.speakerId === 'self' ? AppState.peerId : turn.speakerId;
    highlightSpeakingTile(tileId);

    const res = await VoiceAI.translateDirect(turn.text, turn.lang, AppState.listenLang, true);
    const srcName = VOICE_LANGS[turn.lang]?.name || turn.lang;
    const tgtName = VOICE_LANGS[AppState.listenLang]?.name || AppState.listenLang;

    document.getElementById('subtitlesBox')?.classList.remove('hidden');
    document.getElementById('subOriginal').innerHTML = `🎙 <strong>${escapeHtml(turn.speaker)}</strong> (${srcName}): “${escapeHtml(turn.text)}”`;
    document.getElementById('subTranslated').innerHTML = `🔊 <strong>Your Selected Channel (${tgtName}):</strong> “${escapeHtml(res.translated)}”`;

    appendTranscriptEntry({
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      speaker: turn.speaker,
      srcLang: turn.lang,
      originalText: turn.text,
      translations: { [turn.lang]: turn.text, [AppState.listenLang]: res.translated }
    });

    VoiceAI.speakTranslated(res.translated, AppState.listenLang, res.audioBase64);
  };

  runTurn();
  clearInterval(VoiceAI.demoTimer);
  VoiceAI.demoTimer = setInterval(runTurn, 6500);
}

// ==================== DOCK CONTROLS ====================
function toggleMeetingMic() {
  BMeetRTC.setMic(!BMeetRTC.micOn);
  postRoomEvent({ type: 'media-state', mic: BMeetRTC.micOn });
  updateDockButtons();
  VoiceAI.announceStatus(BMeetRTC.micOn ? 'Microphone on' : 'Microphone muted', AppState.listenLang);
}

function toggleMeetingCam() {
  BMeetRTC.setCam(!BMeetRTC.camOn);
  postRoomEvent({ type: 'media-state', cam: BMeetRTC.camOn });
  updateDockButtons();
  renderVideoGrid();
  VoiceAI.announceStatus(BMeetRTC.camOn ? 'Camera on for visual help' : 'Camera off', AppState.listenLang);
}

async function toggleScreenShare(forceStop = false) {
  if (BMeetRTC.isScreenSharing || forceStop) {
    BMeetRTC.stopScreenShare();
    postRoomEvent({ type: 'media-state', screenSharing: false });
    showToast('🖥️ Screen Share Stopped');
  } else {
    const s = await BMeetRTC.startScreenShare();
    if (!s) return showToast('Screen share cancelled');
    postRoomEvent({ type: 'media-state', screenSharing: true });
    showToast('🖥️ Presenting Your Screen Live!');
  }
  updateDockButtons();
  renderVideoGrid();
}

async function toggleRecording() {
  if (BMeetRTC.isRecording) {
    BMeetRTC.stopRecording();
    document.getElementById('recIndicator')?.classList.add('hidden');
    showToast('💾 Recording saved as WebM video!');
  } else {
    const ok = await BMeetRTC.startRecording(AppState.roomCode);
    if (!ok) return showToast('Turn on Camera or Screen Share first to record.');
    document.getElementById('recIndicator')?.classList.remove('hidden');
    showToast('⏺️ Live Recording Started');
  }
  updateDockButtons();
}

function toggleRaiseHand() {
  AppState.handRaised = !AppState.handRaised;
  postRoomEvent({ type: 'media-state', hand: AppState.handRaised });
  updateDockButtons();
  closeMobileDockMore();
  if (AppState.handRaised) showToast('✋ You raised your hand');
}

function updateDockButtons() {
  const m = document.getElementById('btnMic');
  const c = document.getElementById('btnCam');
  const sc = document.getElementById('btnScreen');
  const rec = document.getElementById('btnRecord');
  const h = document.getElementById('btnHand');
  m?.classList.toggle('active', BMeetRTC.micOn);
  m?.classList.toggle('off', !BMeetRTC.micOn);
  c?.classList.toggle('active', BMeetRTC.camOn);
  c?.classList.toggle('off', !BMeetRTC.camOn);
  sc?.classList.toggle('active', BMeetRTC.isScreenSharing);
  rec?.classList.toggle('off', BMeetRTC.isRecording);
  h?.classList.toggle('active', AppState.handRaised);
  const bm = document.getElementById('blindMicBtn');
  if (bm) {
    bm.classList.toggle('active', BMeetRTC.micOn);
    bm.innerHTML = BMeetRTC.micOn ? '🎙️ Mic ON<span>Alt + M to Mute</span>' : '🔇 Mic MUTED<span>Alt + M to Unmute</span>';
  }
  const bc = document.getElementById('blindCamBtn');
  if (bc) {
    bc.classList.toggle('active', BMeetRTC.camOn);
    bc.innerHTML = BMeetRTC.camOn ? '📷 Visual Help ON<span>Tap to turn off</span>' : '📷 Visual Help OFF<span>Tap to share view</span>';
  }
}

function toggleReactionPicker() {
  document.getElementById('reactionPicker')?.classList.toggle('hidden');
}

function sendReaction(emoji) {
  document.getElementById('reactionPicker')?.classList.add('hidden');
  postRoomEvent({ type: 'reaction', emoji });
}

function spawnFloatingReaction(emoji, author) {
  const layer = document.getElementById('reactionsLayer');
  if (!layer) return;
  const el = document.createElement('div');
  el.className = 'float-emoji';
  el.style.left = (15 + Math.random() * 70) + '%';
  el.innerHTML = `${emoji}<span>${escapeHtml(author)}</span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

// ==================== DRAWER: PEOPLE, HOST, CHAT, POLLS, BREAKOUTS, NOTES ====================
function openDrawerTab(tab) {
  closeMobileDockMore();
  document.getElementById('sideDrawer')?.classList.remove('hidden');
  switchDrawerTab(tab);
}

function closeSideDrawer() {
  document.getElementById('sideDrawer')?.classList.add('hidden');
}

function switchDrawerTab(tab) {
  AppState.activeDrawerTab = tab;
  document.querySelectorAll('.dtab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.drawer-pane').forEach((p) => p.classList.add('hidden'));
  document.getElementById(`pane-${tab}`)?.classList.remove('hidden');
  if (tab === 'chat') {
    AppState.unreadChat = 0;
    updateChatUnreadBadges();
    const el = document.getElementById('chatMessagesEl');
    if (el) el.scrollTop = el.scrollHeight;
  } else if (tab === 'transcript') {
    renderTranscriptList();
  }
}

function updateChatUnreadBadges() {
  const n = AppState.unreadChat;
  ['chatUnreadBadge', 'chatTabBadge'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = n > 99 ? '99+' : String(n);
    el.classList.toggle('hidden', n <= 0);
  });
}

// ==================== LIVE TRANSCRIPT SIDEBAR (.TXT EXPORT) ====================
function appendTranscriptEntry(entry) {
  AppState.transcript.push(entry);
  if (AppState.transcript.length > 300) AppState.transcript.shift();
  renderTranscriptList();
}

function renderTranscriptList() {
  const el = document.getElementById('transcriptListEl');
  const cnt = document.getElementById('transcriptCount');
  if (cnt) cnt.textContent = String(AppState.transcript.length);
  if (!el) return;

  if (!AppState.transcript.length) {
    el.innerHTML = '<div class="empty-state">Speak with <strong>Live Translate</strong> or run the <strong>4-Lang Demo</strong> — every translated line appears here ready for <code>.txt</code> download.</div>';
    return;
  }

  const tgt = AppState.listenLang;
  const tgtName = VOICE_LANGS[tgt]?.name || tgt.toUpperCase();

  el.innerHTML = AppState.transcript.map((item) => {
    const srcName = VOICE_LANGS[item.srcLang]?.name || item.srcLang;
    const translated = (item.translations && item.translations[tgt]) || item.originalText;
    return `
      <div class="transcript-item">
        <div class="chat-meta">
          <strong>${escapeHtml(item.speaker)} • ${escapeHtml(srcName)}</strong>
          <span>${escapeHtml(item.time)}</span>
        </div>
        <div class="transcript-orig">🎙 ${escapeHtml(item.originalText)}</div>
        <div class="transcript-trans">🔊 (${escapeHtml(tgtName)}): ${escapeHtml(translated)}</div>
      </div>
    `;
  }).join('');
  el.scrollTop = el.scrollHeight;
}

function buildTranscriptTxt() {
  const tgt = AppState.listenLang;
  const tgtName = VOICE_LANGS[tgt]?.name || tgt.toUpperCase();
  const header = [
    `BMeet Live Translated Transcript — Room ${AppState.roomCode}`,
    `Company: Bright Career Technology Private Limited`,
    `Exported: ${new Date().toLocaleString()}`,
    `Selected Listening Language: ${tgtName} (${tgt.toUpperCase()})`,
    '====================================================================',
    ''
  ].join('\n');

  const lines = AppState.transcript.map((item, idx) => {
    const srcName = VOICE_LANGS[item.srcLang]?.name || item.srcLang;
    const translated = (item.translations && item.translations[tgt]) || item.originalText;
    return [
      `${idx + 1}. [${item.time}] ${item.speaker} (${srcName})`,
      `   Original:   ${item.originalText}`,
      `   Translated (${tgtName}): ${translated}`,
      ''
    ].join('\n');
  }).join('\n');

  return header + (lines || 'No spoken transcript lines recorded yet.\n');
}

function downloadTranscriptTxt() {
  if (!AppState.transcript.length) {
    return showToast('No transcript lines yet — speak or start the 4-Lang Demo first!');
  }
  const blob = new Blob([buildTranscriptTxt()], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `BMeet_${AppState.roomCode}_Transcript.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('📥 Translated transcript downloaded (.txt)!');
}

function copyTranscriptTxt() {
  if (!AppState.transcript.length) {
    return showToast('No transcript lines to copy yet.');
  }
  copyTextFallback(buildTranscriptTxt());
  showToast('📋 Translated transcript copied!');
}

function clearTranscriptLog() {
  AppState.transcript = [];
  renderTranscriptList();
  showToast('🗑️ Transcript cleared');
}

function syncHostUI() {
  const isHost = AppState.role === 'host';
  document.getElementById('hostControlsBox')?.classList.toggle('hidden', !isHost);
  document.getElementById('lockIndicator')?.classList.toggle('hidden', !AppState.locked);
  document.getElementById('lobbyIndicator')?.classList.toggle('hidden', !AppState.waitingRoomEnabled);
  const lockBtn = document.getElementById('btnLockRoom');
  if (lockBtn) lockBtn.textContent = AppState.locked ? '🔒 Unlock Room' : '🔓 Lock Room';
  const lobBtn = document.getElementById('btnLobbyToggle');
  if (lobBtn) lobBtn.textContent = AppState.waitingRoomEnabled ? '🚪 Waiting Room: ON' : '🚪 Waiting Room: OFF';

  const wCount = document.getElementById('waitingCountBadge');
  if (wCount) wCount.textContent = String(AppState.waitingGuests.length);

  const banner = document.getElementById('lobbyKnockBanner');
  if (isHost && AppState.waitingGuests.length > 0) {
    const g = AppState.waitingGuests[0];
    document.getElementById('knockBannerText').textContent = `🔔 ${g.name} wants to join this BMeet room`;
    banner?.classList.remove('hidden');
  } else {
    banner?.classList.add('hidden');
  }

  const waitSec = document.getElementById('waitingListSection');
  const waitEl = document.getElementById('waitingListEl');
  if (waitSec && waitEl) {
    if (isHost && AppState.waitingGuests.length > 0) {
      waitSec.classList.remove('hidden');
      waitEl.innerHTML = AppState.waitingGuests.map((g) => `
        <div class="person-row">
          <div>
            <strong>${escapeHtml(g.name)}</strong>
            <div style="font-size:0.72rem;color:var(--muted);">Waiting to join</div>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-teal btn-xs" onclick="admitGuestById('${g.id}')">✓</button>
            <button class="btn btn-danger btn-xs" onclick="denyGuestById('${g.id}')">✕</button>
          </div>
        </div>
      `).join('');
    } else {
      waitSec.classList.add('hidden');
      waitEl.innerHTML = '';
    }
  }
}

function admitGuestById(id) {
  AppState.waitingGuests = AppState.waitingGuests.filter((g) => g.id !== id);
  hostAction('admit-guest', id);
  syncHostUI();
}

function denyGuestById(id) {
  AppState.waitingGuests = AppState.waitingGuests.filter((g) => g.id !== id);
  hostAction('deny-guest', id);
  syncHostUI();
}

function hostAction(action, targetPeerId = null) {
  postRoomEvent({ type: 'host-action', action, targetPeerId });
}

function admitAllGuests() {
  if (!AppState.waitingGuests.length) return;
  const count = AppState.waitingGuests.length;
  AppState.waitingGuests = [];
  hostAction('admit-all');
  syncHostUI();
  showToast(`✓ Admitted all ${count} waiting guest(s)`);
}

function admitPendingGuest() {
  const g = AppState.waitingGuests.shift();
  if (g) hostAction('admit-guest', g.id);
  syncHostUI();
}

function denyPendingGuest() {
  const g = AppState.waitingGuests.shift();
  if (g) hostAction('deny-guest', g.id);
  syncHostUI();
}

function downloadAttendanceCsv() {
  const rel = `/api/room/attendance?room=${encodeURIComponent(AppState.roomCode)}`;
  const target = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.resolveUrl === 'function')
    ? BMeetAndroid.resolveUrl(rel)
    : rel;
  window.open(target, '_blank');
}

function renderParticipantsList() {
  const el = document.getElementById('participantsListEl');
  const countEl = document.getElementById('peopleCountTab');
  if (countEl) countEl.textContent = String(AppState.participants.length);
  if (!el) return;

  el.innerHTML = AppState.participants.map((p) => `
    <div class="person-row">
      <div>
        <strong>${escapeHtml(p.name)}</strong> ${p.role === 'host' ? '<span class="badge-mini">Host</span>' : ''}
        <div style="font-size:0.72rem;color:var(--muted);">🎙 ${VOICE_LANGS[p.speakLang]?.code || p.speakLang} → 🔊 ${VOICE_LANGS[p.listenLang]?.code || p.listenLang}</div>
      </div>
      <div style="display:flex;gap:4px;align-items:center;">
        <span>${p.mic ? '🎙️' : '🔇'}</span>
        ${AppState.role === 'host' && p.id !== AppState.peerId ? `<button class="btn btn-danger btn-xs" onclick="hostAction('kick','${p.id}')">✕</button>` : ''}
      </div>
    </div>
  `).join('');
}

async function sendChatMsg(customText = null) {
  const inp = document.getElementById('chatInput');
  const raw = (customText !== null ? String(customText) : (inp?.value || '')).trim();
  if (!raw) return;
  if (customText === null && inp) inp.value = '';
  const targetLang = document.getElementById('callChatLangSelect')?.value || AppState.speakLang || 'bn';
  let finalText = raw;
  const autoTr = document.getElementById('autoTranslateChatChk')?.checked !== false;
  if (autoTr && typeof VoiceAI !== 'undefined') {
    const res = await VoiceAI.translateDirect(raw, 'auto', targetLang, false);
    if (res?.translated) finalText = res.translated;
  }
  postRoomEvent({ type: 'chat', text: finalText, lang: targetLang });
}

async function renderChatList() {
  const el = document.getElementById('chatMessagesEl');
  if (!el) return;
  const autoTr = document.getElementById('autoTranslateChatChk')?.checked;

  const items = await Promise.all(AppState.chat.map(async (m) => {
    let transHtml = '';
    if (autoTr && m.lang && m.lang !== AppState.listenLang) {
      if (!m._trCache) m._trCache = {};
      if (!m._trCache[AppState.listenLang]) {
        const res = await VoiceAI.translateDirect(m.text, m.lang, AppState.listenLang, false);
        m._trCache[AppState.listenLang] = res.translated;
      }
      if (m._trCache[AppState.listenLang] !== m.text) {
        transHtml = `<div class="chat-trans">🌐 ${escapeHtml(m._trCache[AppState.listenLang])}</div>`;
      }
    }
    return `
      <div class="chat-bubble">
        <div class="chat-meta"><strong>${escapeHtml(m.author)}</strong><span>${m.time}</span></div>
        <div>${escapeHtml(m.text)}</div>
        ${transHtml}
      </div>
    `;
  }));

  el.innerHTML = items.join('');
  el.scrollTop = el.scrollHeight;
}

function createLivePoll() {
  const q = document.getElementById('newPollQ').value.trim();
  const opts = document.getElementById('newPollOpts').value.split(',').map((s) => s.trim()).filter(Boolean);
  if (!q || opts.length < 2) return showToast('Enter a question and at least 2 comma-separated options.');
  document.getElementById('newPollQ').value = '';
  document.getElementById('newPollOpts').value = '';
  postRoomEvent({ type: 'poll-create', question: q, options: opts });
}

function votePoll(pollId, optionId) {
  postRoomEvent({ type: 'poll-vote', pollId, optionId });
}

function renderPollsList() {
  const el = document.getElementById('pollsListEl');
  if (!el) return;
  el.innerHTML = AppState.polls.map((poll) => {
    const total = poll.options.reduce((a, b) => a + b.votes, 0) || 1;
    return `
      <div class="poll-card">
        <div style="font-weight:800;margin-bottom:4px;">${escapeHtml(poll.question)}</div>
        ${poll.options.map((o) => {
          const pct = Math.round((o.votes / total) * 100);
          return `<button class="poll-opt-btn" onclick="votePoll('${poll.id}','${o.id}')">
            <span>${escapeHtml(o.text)}</span><strong>${o.votes} (${pct}%)</strong>
          </button>`;
        }).join('')}
      </div>
    `;
  }).join('');
}

function joinBreakout(id) {
  postRoomEvent({ type: 'breakout-join', breakoutId: id });
  showToast('🚪 Joined Breakout Pod');
}

function renderBreakoutsList() {
  const el = document.getElementById('breakoutListEl');
  if (!el) return;
  el.innerHTML = AppState.breakoutRooms.map((br) => `
    <div class="breakout-card">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>${escapeHtml(br.name)}</strong>
        <button class="btn btn-teal btn-xs" onclick="joinBreakout('${br.id}')">Join</button>
      </div>
      <div style="font-size:0.74rem;color:var(--muted);margin-top:4px;">
        ${br.members.length ? 'Members: ' + br.members.map((m) => escapeHtml(m.name)).join(', ') : 'No members yet'}
      </div>
    </div>
  `).join('');
}

function addManualNote() {
  const inp = document.getElementById('manualNoteInput');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  postRoomEvent({ type: 'note-add', noteType: 'Action', text });
}

function renderNotesList() {
  const el = document.getElementById('notesListEl');
  if (!el) return;
  el.innerHTML = AppState.notes.slice().reverse().map((n) => `
    <div class="note-item">
      <div class="chat-meta"><strong style="color:var(--primary);">${escapeHtml(n.type)} • ${escapeHtml(n.speaker || '')}</strong><span>${n.time}</span></div>
      <div>${escapeHtml(n.text)}</div>
    </div>
  `).join('');
}

function buildNotesMarkdown() {
  return `# BMeet Meeting Summary — Room ${AppState.roomCode}\nGenerated by Bright Career Technology Private Limited\n\n` +
    AppState.notes.map((n) => `- **[${n.time}] (${n.type} — ${n.speaker || 'System'}):** ${n.text}`).join('\n');
}

function exportMeetingNotes() {
  const blob = new Blob([buildNotesMarkdown()], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `BMeet_${AppState.roomCode}_Notes.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function copyMeetingNotes() {
  navigator.clipboard?.writeText(buildNotesMarkdown()).catch(() => {});
  showToast('📋 Meeting notes copied!');
}

// ==================== SHARE MODAL & LEAVE ====================
function openShareModal() {
  const primary = getShareableRoomUrl();
  document.getElementById('sharePrimaryUrl').value = primary;

  const lanBlock = document.getElementById('shareLanBlock');
  if (AppState.lanIp && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    document.getElementById('shareLanUrl').value = `http://${AppState.lanIp}:${AppState.port}/room/${encodeURIComponent(AppState.roomCode)}`;
    lanBlock?.classList.remove('hidden');
  } else {
    lanBlock?.classList.add('hidden');
  }
  document.getElementById('shareModal')?.classList.remove('hidden');
}

function closeShareModal() {
  document.getElementById('shareModal')?.classList.add('hidden');
}

function copyInput(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.select();
  navigator.clipboard?.writeText(el.value).catch(() => {});
  showToast('📋 Link copied!');
}

function shareOnWhatsApp() {
  const url = document.getElementById('sharePrimaryUrl')?.value || getShareableRoomUrl();
  const text = `Join my live BMeet video meeting (with Live Multilingual Voice Translator) — Room ${AppState.roomCode}: ${url}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

function shareOnBTalk() {
  const url = document.getElementById('sharePrimaryUrl')?.value || getShareableRoomUrl();
  const text = `📹 Join my live BMeet Video Meeting!\nRoom Code: ${AppState.roomCode}\nJoin Link: ${url}`;
  if (typeof BTalkApp !== 'undefined' && BTalkApp.user && BTalkApp.conversations.length) {
    closeShareModal();
    BTalkApp.forwardMsg = { kind: 'text', text, lang: AppState.speakLang || 'en', senderName: AppState.displayName || 'BMeet Host' };
    const prev = document.getElementById('btForwardPreview');
    if (prev) prev.textContent = `Share BMeet Room ${AppState.roomCode} to a BTalk chat:`;
    const list = document.getElementById('btForwardTargetList');
    if (list) {
      list.innerHTML = BTalkApp.conversations.map((conv) => `
        <div class="bt-contact-card">
          <strong>${escapeHtml(conv.title)}</strong>
          <button class="btn btn-teal btn-xxs" onclick="BTalkApp.confirmForward('${conv.id}')">Send →</button>
        </div>
      `).join('');
    }
    document.getElementById('forwardModal')?.classList.remove('hidden');
    return;
  }
  copyTextFallback(text);
  showToast('💬 Meeting invite copied — open BTalk and paste in any chat!');
  if (navigator.share) {
    navigator.share({ title: `BMeet Room ${AppState.roomCode}`, text, url }).catch(() => {});
  }
}

function shareOnLinkedIn() {
  const url = document.getElementById('sharePrimaryUrl')?.value || getShareableRoomUrl();
  window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`, '_blank');
}

async function shareViaSystemApps() {
  const url = document.getElementById('sharePrimaryUrl')?.value || getShareableRoomUrl();
  const text = `Join my live BMeet video meeting — Room ${AppState.roomCode}: ${url}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: `BMeet Room ${AppState.roomCode}`, text, url });
      return;
    } catch (_) {}
  }
  copyTextFallback(text);
  showToast('📋 Meeting link copied! Paste into WhatsApp, BTalk, LinkedIn, or SMS.');
}

function shareViaEmailOrSms() {
  const url = document.getElementById('sharePrimaryUrl')?.value || getShareableRoomUrl();
  const text = `Join my live BMeet video meeting — Room ${AppState.roomCode}: ${url}`;
  window.open(`sms:?body=${encodeURIComponent(text)}`, '_blank');
}

function toggleInCallWriteBar() {
  const bar = document.getElementById('btInCallWriteBar');
  const btn = document.getElementById('btnCallTypeToggle');
  if (!bar) return;
  const opening = bar.classList.contains('hidden');
  bar.classList.toggle('hidden', !opening);
  btn?.classList.toggle('active', opening);
  if (opening) {
    setTimeout(() => document.getElementById('btInCallWriteInput')?.focus(), 60);
  }
}

function exitCallNoAnswerToCalls() {
  document.getElementById('btCallNoAnswerOverlay')?.classList.add('hidden');
  leaveMeeting();
  if (typeof BimiShell !== 'undefined') {
    BimiShell.navigate('bitk-calls', { navCtx: 'bitk' });
  }
}

function showCallNoAnswerScreen() {
  stopCallRingbackTone();
  try { window.BMeetNativeVoice?.setCallAudioMode?.(false, false); } catch (_) {}
  BMeetRTC.closeAllPeers();
  BMeetRTC.stopLocalMedia();
  if (AppState.sse) {
    try { AppState.sse.close(); } catch (_) {}
    AppState.sse = null;
  }
  document.getElementById('meetingView')?.classList.remove('bt-controls-hidden');
  const ov = document.getElementById('btCallNoAnswerOverlay');
  const nm = document.getElementById('btNoAnswerName');
  const av = document.getElementById('btNoAnswerAvatar');
  const sub = document.getElementById('btNoAnswerSub');
  const title = AppState.callTitle || 'BTalk Call';
  if (nm) nm.textContent = title;
  if (av) av.textContent = typeof getInitials === 'function' ? getInitials(title) : 'BT';
  if (sub) {
    sub.textContent = AppState.callAudioOnly
      ? (typeof tSite === 'function' ? `📞 ${tSite('noAnswerSub')}` : '📞 No answer · Missed Call')
      : (typeof tSite === 'function' ? `📹 ${tSite('missedVideoCallLbl')}` : '📹 No answer · Missed Video Call');
  }
  ov?.classList.remove('hidden');
}

function recallLastUnansweredCall() {
  document.getElementById('btCallNoAnswerOverlay')?.classList.add('hidden');
  const last = AppState._lastCallMeta;
  if (last && typeof BTalkApp !== 'undefined') {
    if (last.conversationId) {
      BTalkApp.activeConvId = last.conversationId;
      BTalkApp.startChatToMeet(last.mode || (AppState.callAudioOnly ? 'voice' : 'video'));
      return;
    }
    if (last.targetUserId || last.savedContactId || last.phone) {
      BTalkApp.callSavedContact(last.savedContactId || null, last.targetUserId || null, last.mode || 'voice', last.title || '', last.phone || '');
      return;
    }
  }
  launchBMeetDirect({
    roomCode: AppState.roomCode,
    audioOnly: AppState.callAudioOnly,
    callTitle: AppState.callTitle,
    isIncoming: false,
    translationEnabled: AppState.callTranslationEnabled !== false,
    displayName: AppState.displayName,
    speakLang: AppState.speakLang,
    listenLang: AppState.listenLang,
    returnToBTalk: true
  });
}

function startClock() {
  AppState.clockSeconds = 0;
  AppState.ringSeconds = 0;
  document.getElementById('btCallNoAnswerOverlay')?.classList.add('hidden');
  clearInterval(AppState.clockInterval);
  AppState.clockInterval = setInterval(() => {
    const el = document.getElementById('meetClockText');
    const connected = (AppState.participants || []).length > 1;
    if (!connected && !AppState.isIncomingCallJoin) {
      AppState.ringSeconds = (AppState.ringSeconds || 0) + 1;
      if (el) {
        el.textContent = AppState.callAudioOnly
          ? `📞 অডিও কল রিং হচ্ছে... (${AppState.ringSeconds}s)`
          : `📹 ভিডিও কল রিং হচ্ছে... (${AppState.ringSeconds}s)`;
      }
      // Auto-disconnect outgoing call after 40 seconds if unanswered -> show clean Close (✕) / Recall (📞) screen!
      if (AppState.ringSeconds >= 40) {
        clearInterval(AppState.clockInterval);
        if (typeof BTalkApp !== 'undefined' && BTalkApp.activeCallId && BTalkApp.token) {
          const cid = BTalkApp.activeCallId;
          BTalkApp.activeCallId = null;
          BTalkApp.activeCall = null;
          BTalkApp.api('/api/btalk/calls/respond', { method: 'POST', body: { callId: cid, action: 'timeout' } }).catch(() => {});
        }
        showCallNoAnswerScreen();
      }
      return;
    }
    AppState.clockSeconds++;
    const m = String(Math.floor(AppState.clockSeconds / 60)).padStart(2, '0');
    const s = String(AppState.clockSeconds % 60).padStart(2, '0');
    if (el) el.textContent = `${m}:${s} · ${AppState.callAudioOnly ? 'অডিও কল' : 'ভিডিও কল'}`;
  }, 1000);
}

function leaveMeeting() {
  document.getElementById('btCallNoAnswerOverlay')?.classList.add('hidden');
  stopCallRingbackTone();
  stopIncomingCallTone();
  try { window.BMeetNativeVoice?.setCallAudioMode?.(false, false); } catch (_) {}
  try { window.BMeetNativeVoice?.setScreenOrientation?.('auto'); } catch (_) {}
  AppState.callControlsHidden = false;
  AppState.videoZoomFill = true;
  AppState.videoLandscape = false;
  AppState.pipSwapped = false;
  const sink = document.getElementById('btRemoteAudioSink');
  if (sink) sink.innerHTML = '';
  VoiceAI.stopRecognition();
  if (VoiceAI.demoActive) {
    VoiceAI.demoActive = false;
    clearInterval(VoiceAI.demoTimer);
  }
  BMeetRTC.stopQualityMonitor();
  BMeetRTC.stopRecording();
  BMeetRTC.closeAllPeers();
  BMeetRTC.stopLocalMedia();
  setReconnectBanner(false);
  document.getElementById('lobbyIndicator')?.classList.add('hidden');
  if (AppState.sse) {
    AppState.sse.close();
    AppState.sse = null;
  }
  clearInterval(AppState.clockInterval);
  AppState.demoTilesActive = false;
  AppState.handRaised = false;
  AppState.spotlightMode = false;
  AppState.spotlightId = null;
  AppState.unreadChat = 0;
  AppState.transcript = [];
  updateChatUnreadBadges();
  renderTranscriptList();
  closeMobileDockMore();
  document.getElementById('presentingBanner')?.classList.add('hidden');
  const demoBtn = document.getElementById('demoRunBtn');
  if (demoBtn) demoBtn.textContent = '▶ 4-Lang Demo';
  const voiceBtn = document.getElementById('voiceListenBtn');
  if (voiceBtn) {
    voiceBtn.textContent = '🎙 Live Translate';
    voiceBtn.classList.remove('btn-danger');
    voiceBtn.classList.add('btn-teal');
  }
  document.getElementById('recIndicator')?.classList.add('hidden');
  document.getElementById('sideDrawer')?.classList.add('hidden');
  document.getElementById('waitingOverlay')?.classList.add('hidden');
  const meetView = document.getElementById('meetingView');
  if (meetView) {
    meetView.classList.add('hidden');
    meetView.classList.remove('bt-audio-call-mode', 'bt-controls-hidden', 'bt-video-fit-mode', 'bt-video-landscape');
  }
  _lastVideoGridSig = '';
  if (_autoHideCtrlTimer) { clearTimeout(_autoHideCtrlTimer); _autoHideCtrlTimer = null; }
  document.getElementById('btnCam')?.classList.remove('hidden');
  document.getElementById('btCallLangDrawer')?.classList.add('hidden');
  document.getElementById('dockCamBtn')?.classList.remove('hidden');
  document.getElementById('greenRoomView')?.classList.add('hidden');
  document.getElementById('incomingCallModal')?.classList.add('hidden');
  document.getElementById('mainTopbar')?.classList.remove('hidden');
  document.getElementById('mobileDynNav')?.classList.remove('hidden');
  AppState.callAudioOnly = false;
  AppState.lowNetworkMode = false;
  const lowBtn = document.getElementById('lowNetBtn');
  if (lowBtn) {
    lowBtn.classList.remove('btn-teal-soft');
    lowBtn.textContent = '📶 Low Data';
  }
  AppState.returnToBTalk = false;
  if (typeof BTalkApp !== 'undefined' && BTalkApp.activeCallId && BTalkApp.token) {
    const cid = BTalkApp.activeCallId;
    const stillRingingOnlyMe = (AppState.participants || []).length <= 1 && !AppState.isIncomingCallJoin;
    BTalkApp.activeCallId = null;
    BTalkApp.activeCall = null;
    BTalkApp.api('/api/btalk/calls/respond', {
      method: 'POST',
      body: { callId: cid, action: stillRingingOnlyMe ? 'end' : 'leave' }
    }).catch(() => {});
  }
  // Always return cleanly to standalone BTalk view (never drop into BMeet home or broken audio screen!)
  document.getElementById('homeView')?.classList.add('hidden');
  document.getElementById('btalkView')?.classList.remove('hidden');
  document.getElementById('navTabBTalk')?.classList.add('active');
  if (typeof BimiShell !== 'undefined') {
    BimiShell.currentRoute = 'bitk-chats';
    BimiShell.navCtx = 'bitk';
    BimiShell.renderMobileBottomNav();
  }
  if (typeof BTalkApp !== 'undefined') BTalkApp.onModuleOpened();
  try { history.replaceState({ route: 'bitk-chats', navCtx: 'bitk' }, '', '/btalk'); } catch (_) {}
}
