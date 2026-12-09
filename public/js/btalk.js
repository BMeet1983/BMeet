/* Bimi Connect — BTalk + Unified Identity + Chat-to-Meet + Smart Notes + Admin Controller
   Bright Career Technology Private Limited (BCT)
   Modular zero-dependency client wired cleanly alongside existing BMeet. */

const BTalkApp = {
  readPersistentToken() {
    let tok = '';
    try { tok = localStorage.getItem('bimi_token') || ''; } catch (_) {}
    if (!tok) {
      try {
        const m = document.cookie.match(/(?:^|;\s*)bimi_token_p=([^;]+)/);
        if (m && m[1]) {
          tok = decodeURIComponent(m[1]);
          localStorage.setItem('bimi_token', tok);
        }
      } catch (_) {}
    }
    return tok;
  },
  savePersistentToken(tok) {
    if (!tok) return;
    this.token = tok;
    try { localStorage.setItem('bimi_token', tok); } catch (_) {}
    try {
      const tenYears = 10 * 365 * 24 * 60 * 60;
      document.cookie = `bimi_token_p=${encodeURIComponent(tok)}; path=/; max-age=${tenYears}; SameSite=Lax`;
    } catch (_) {}
  },
  clearPersistentToken() {
    this.token = '';
    try { localStorage.removeItem('bimi_token'); } catch (_) {}
    try { localStorage.removeItem('bimi_user_cache'); } catch (_) {}
    try { document.cookie = 'bimi_token_p=; path=/; max-age=0; SameSite=Lax'; } catch (_) {}
  },
  token: (() => {
    try {
      const ls = localStorage.getItem('bimi_token') || '';
      if (ls) return ls;
      const m = document.cookie.match(/(?:^|;\s*)bimi_token_p=([^;]+)/);
      return m && m[1] ? decodeURIComponent(m[1]) : '';
    } catch (_) { return ''; }
  })(),
  user: null,
  plans: null,
  sse: null,
  sideTab: 'chats',
  conversations: [],
  contacts: { accepted: [], incoming: [], outgoing: [], blocked: [] },
  savedContacts: [],
  syncStatus: { enabled: false, consentAt: null, syncedCount: 0 },
  calls: [],
  activeCallId: null,
  activeCall: null,
  selectedGroupMembers: new Set(),
  selectedGroupCallMembers: new Set(),
  pendingAvatarDataUrl: null,
  scheduledMeetings: [],
  activeConvId: null,
  activeConv: null,
  messages: [],
  translatedCache: {}, // messageId -> { text, target }
  autoTranslateThread: true,
  aiMessages: [],
  aiLang: 'bn',
  aiOpen: false,
  otpState: { mode: 'email', otpId: '', email: '', countryCode: '+91', phone: '', verificationToken: '', avatarDataUrl: '', introShown: false },
  replyToMsg: null,
  editingMsg: null,
  forwardMsg: null,
  selectedMsgIds: new Set(),
  selectedChatIds: new Set(),
  pinnedChatIds: (() => {
    try { return new Set(JSON.parse(localStorage.getItem('btalk_pinned_chats') || '[]')); }
    catch (_) { return new Set(); }
  })(),
  mutedChatIds: (() => {
    try { return new Set(JSON.parse(localStorage.getItem('btalk_muted_chats') || '[]')); }
    catch (_) { return new Set(); }
  })(),
  _translatingIds: new Set(),
  _showOriginalIds: new Set(),
  _attachSheetOpen: false,
  _visualAlertTimer: null,
  copiedMessages: [],
  forwardMsgIds: [],
  forwardSelectedKeys: new Set(),
  _forwardCandidates: [],
  typingUsers: new Map(), // convId -> Map<userId, { name, timer }>
  typingSentAt: 0,
  voiceRecorder: null,
  voiceChunks: [],
  isRecordingVoice: false,
  incomingCall: null,
  pendingInviteToken: null,
  readyPromise: null,
  _resolveReady: null,
  importedContacts: [],
  selectedContactIds: new Set(),
  importedSearchQuery: '',

  // ==================== INIT ====================
  init() {
    if (!this.readyPromise) {
      this.readyPromise = new Promise((resolve) => { this._resolveReady = resolve; });
    }
    return this._runInit();
  },

  async _runInit() {
    try {
      this.applyAssistPrefs();
      window.__onNativeNotificationAction = (raw) => this.handleNativeNotificationAction(raw);
      this.checkInviteOrModuleUrl();
      if (this.token) {
        // Instant WhatsApp-style launch from cached session while validating silently in background
        try {
          const cached = JSON.parse(localStorage.getItem('bimi_user_cache') || 'null');
          if (cached && cached.id) {
            this.user = cached;
            this.renderTopProfile();
            this.renderAuthOrWorkspace();
          }
        } catch (_) {}
        const ok = await this.refreshMe();
        if (ok) {
          this.syncNativeCallAuth();
          if (typeof BMeetRTC !== 'undefined') BMeetRTC.loadIceConfig().catch(() => {});
          this.connectStream();
          this.startRealtimeSync();
          await Promise.all([
            this.loadConversations(),
            this.loadContacts()
          ]);
        }
      }
      this.renderTopProfile();
      this.renderAuthOrWorkspace();
    } finally {
      if (this._resolveReady) this._resolveReady(true);
    }
  },

  checkInviteOrModuleUrl() {
    const path = window.location.pathname;
    const invMatch = path.match(/^\/invite\/([A-Za-z0-9_-]+)/);
    if (invMatch) {
      this.pendingInviteToken = invMatch[1];
      this.resolveInviteLanding(invMatch[1]);
      return;
    }
    if (path === '/btalk' || new URLSearchParams(window.location.search).get('tab') === 'btalk') {
      if (typeof switchBimiModule === 'function') switchBimiModule('btalk');
    }
  },

  async api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }
    try {
      const res = await fetch(path, { ...options, headers });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      // NEVER auto-logout on transient 401/network errors — user stays logged in until explicit Sign Out!
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      const srv = (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.isNative())
        ? BMeetAndroid.getServerUrl()
        : window.location.origin;
      return {
        ok: false,
        status: 0,
        data: { error: `Cannot connect to server (${srv}). Open Settings → Server Connection and tap Save & Test.` }
      };
    }
  },

  syncNativeCallAuth() {
    try {
      const srv = (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.isNative())
        ? BMeetAndroid.getServerUrl()
        : 'https://btalk-bctpl.netlify.app';
      window.BMeetNativeVoice?.setCallAuth?.(this.token || '', srv);
    } catch (_) {}
  },

  clearSession() {
    this.clearPersistentToken();
    this.syncNativeCallAuth();
    this.user = null;
    this.stopRealtimeSync();
    if (this.sse) {
      try { this.sse.close(); } catch (_) {}
      this.sse = null;
    }
    this.conversations = [];
    this.contacts = { accepted: [], incoming: [], outgoing: [], blocked: [] };
    this.messages = [];
    this.activeConvId = null;
    document.body.classList.remove('bimi-accessible');
    if (typeof syncGreenRoomUnifiedIdentity === 'function') syncGreenRoomUnifiedIdentity();
    this.renderTopProfile();
    this.renderAuthOrWorkspace();
    this.renderHomeScheduled();
    if (typeof BimiShell !== 'undefined' && typeof BimiShell.onAuthStateChanged === 'function') {
      BimiShell.onAuthStateChanged();
    }
  },

  async refreshMe() {
    const { ok, data } = await this.api('/api/btalk/me');
    if (!ok || !data.user) {
      // NEVER wipe permanent login automatically! Keep cached session active until user explicitly taps Sign Out.
      if (!this.user && this.token) {
        try {
          const cached = JSON.parse(localStorage.getItem('bimi_user_cache') || 'null');
          if (cached && cached.id) this.user = cached;
        } catch (_) {}
      }
      return Boolean(this.user);
    }
    this.user = data.user;
    if (data.permanentToken && data.permanentToken !== this.token) {
      this.savePersistentToken(data.permanentToken);
    }
    try { localStorage.setItem('bimi_user_cache', JSON.stringify(data.user)); } catch (_) {}
    this.plans = data.plans || null;
    if (this.user.assistMode && typeof applyAssistModeUI === 'function') {
      AppState.assistMode = this.user.assistMode;
      localStorage.setItem('bimi_assist_mode', this.user.assistMode);
      applyAssistModeUI(this.user.assistMode, false);
    } else {
      document.body.classList.toggle('bimi-accessible', Boolean(this.user.accessibilityMode));
    }

    // Sync unified single-login identity into Meetings seamlessly (NEVER asks for double login!)
    const grName = document.getElementById('grNameInput');
    if (grName) grName.value = this.user.displayName;
    if (typeof syncGreenRoomUnifiedIdentity === 'function') syncGreenRoomUnifiedIdentity();
    const grSpk = document.getElementById('grSpeakLang');
    const grLst = document.getElementById('grListenLang');
    if (grSpk && this.user.speakLang) grSpk.value = this.user.speakLang;
    if (grLst && this.user.listenLang) grLst.value = this.user.listenLang;

    this.renderTopProfile();
    this.renderAuthOrWorkspace();
    this.syncMissingPhoneUi();
    this.syncNotificationSettingsUi();
    return true;
  },

  onModuleOpened() {
    this.renderAuthOrWorkspace();
    if (this.user) {
      this.loadConversations();
      this.loadContacts();
      if (this.sideTab === 'calls') this.loadCallHistory();
    }
  },

  renderTopProfile() {
    const av = document.getElementById('topProfileAvatar');
    const nm = document.getElementById('topProfileName');
    if (!av || !nm) return;
    if (this.user) {
      const initials = typeof getInitials === 'function' ? getInitials(this.user.displayName) : 'BM';
      av.innerHTML = `${escapeHtml(initials)}<span class="status-dot"></span>`;
      nm.textContent = this.user.displayName;
    } else {
      av.textContent = '👤';
      nm.textContent = 'Sign In';
    }
    document.getElementById('homeCustomerLoginBtn')?.classList.toggle('hidden', Boolean(this.user));
    document.getElementById('mobileHomeLoginCard')?.classList.toggle('hidden', Boolean(this.user));
  },

  renderAuthOrWorkspace() {
    const gate = document.getElementById('btAuthGate');
    const ws = document.getElementById('btWorkspace');
    if (!gate || !ws) return;
    if (!this.token) {
      this.token = this.readPersistentToken();
    }
    if (!this.user && this.token) {
      try {
        const cached = JSON.parse(localStorage.getItem('bimi_user_cache') || 'null');
        if (cached && cached.id) this.user = cached;
      } catch (_) {}
    }
    if (this.user || this.token) {
      gate.classList.add('hidden');
      ws.classList.remove('hidden');
      const idEl = document.getElementById('btMyIdBadge');
      if (idEl && this.user?.btalkId) idEl.textContent = this.user.btalkId;
      if (this.user) {
        this.autoTranslateThread = this.user.translationConsent !== false;
        this.syncGlobalLangBar();
        this.syncChatLangBar();
        if (this.user.appLockEnabled && sessionStorage.getItem('btalk_pin_unlocked') !== '1') {
          this.lockAppWithPin();
        }
      }
    } else {
      gate.classList.remove('hidden');
      ws.classList.add('hidden');
      this.initOtpOnboarding();
    }
  },

  // ==================== CLEAN 2-STEP ONE-TIME OTP ONBOARDING FOR BTalk ====================
  initOtpOnboarding() {
    const otpWiz = document.getElementById('btOtpWizard');
    const pwdBox = document.getElementById('btPasswordFormsBox');
    const pwdWrap = document.getElementById('btPasswordAuthWrap');
    const titleEl = document.getElementById('btAuthCardTitle');

    otpWiz?.classList.remove('hidden');
    pwdWrap?.classList.add('hidden');
    pwdBox?.classList.add('hidden');
    if (titleEl) titleEl.textContent = 'BTalk Verification';

    this.otpState.introShown = true;
    this.showOtpStep(this.otpState.verificationToken ? 'names' : 'phone');
  },

  showOtpStep(step) {
    this.showAuthError('');
    const map = {
      intro: 'btOtpStepIntro',
      phone: 'btOtpStepPhone',
      code: 'btOtpStepCode',
      photo: 'btOtpStepPhoto',
      names: 'btOtpStepNames'
    };
    Object.entries(map).forEach(([k, id]) => {
      document.getElementById(id)?.classList.toggle('hidden', k !== step);
    });
    document.getElementById('btPasswordFormsBox')?.classList.add('hidden');
    if (step === 'phone') {
      this.otpState.mode = 'email';
      setTimeout(() => document.getElementById('btOtpEmail')?.focus(), 60);
    }
    if (step === 'code') setTimeout(() => document.getElementById('btOtpCodeInput')?.focus(), 80);
    if (step === 'names') {
      setTimeout(() => document.getElementById('btOtpDisplayName')?.focus(), 80);
    }
  },

  switchOtpAuthMode() {
    this.otpState.mode = 'email';
    this.showAuthError('');
    setTimeout(() => document.getElementById('btOtpEmail')?.focus(), 60);
  },

  togglePasswordAuthMode() {
    const pwdBox = document.getElementById('btPasswordFormsBox');
    const otpWiz = document.getElementById('btOtpWizard');
    const btn = document.getElementById('btTogglePwdAuthBtn');
    if (!pwdBox) return;
    const showingPwd = !pwdBox.classList.contains('hidden');
    pwdBox.classList.toggle('hidden', showingPwd);
    otpWiz?.classList.toggle('hidden', !showingPwd);
    if (btn) {
      btn.textContent = showingPwd
        ? '🔑 Or Sign In with BMeet ID & Password'
        : '📱 Back to BTalk Phone OTP Sign In';
    }
  },

  async requestPhoneOtp(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (this._otpRequesting) return;
    this.showAuthError('');
    // Email OTP ONLY (DLT / SMS OTP service is not available)
    const email = (document.getElementById('btOtpEmail')?.value || this.otpState.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return this.showAuthError(tSite('errInvalidEmail'));
    }
    const payload = { mode: 'email', email };

    // Immediate visual feedback: dim button & prevent double/triple taps
    this._otpRequesting = true;
    const sendBtn = document.getElementById('btOtpSendBtn');
    const origBtnText = sendBtn ? sendBtn.textContent : '';
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.style.opacity = '0.52';
      sendBtn.style.pointerEvents = 'none';
      sendBtn.textContent = tSite('sendingOtpLbl');
    }

    let ok = false;
    let data = {};
    try {
      const res = await this.api('/api/btalk/auth/otp-request', {
        method: 'POST',
        body: payload
      });
      ok = res.ok;
      data = res.data || {};
    } finally {
      this._otpRequesting = false;
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.style.opacity = '';
        sendBtn.style.pointerEvents = '';
        sendBtn.textContent = origBtnText || tSite('sendEmailOtpBtn');
      }
    }
    if (!ok) return this.showAuthError(data.error || 'Could not send OTP.');

    this.otpState.otpId = data.otpId;
    this.otpState.mode = 'email';
    this.otpState.email = data.email || email;
    this.otpState.countryCode = '+91';
    this.otpState.phone = '';

    const targetLabel = this.otpState.email;
    const infoEl = document.getElementById('btOtpSentInfo');
    if (infoEl) {
      infoEl.textContent = `${tSite('verifyOtpSub')} (${targetLabel})`;
    }

    const demoBanner = document.getElementById('btOtpDemoBanner');
    if (demoBanner) {
      if (data.demoOtp) {
        demoBanner.innerHTML = `📧 Email OTP: <span style="font-size:1.15rem;letter-spacing:3px;color:#4ADE80;font-weight:900;">${escapeHtml(data.demoOtp)}</span>`;
        demoBanner.style.cursor = 'pointer';
        demoBanner.onclick = () => {
          const inp = document.getElementById('btOtpCodeInput');
          if (inp) inp.value = data.demoOtp;
        };
        demoBanner.classList.remove('hidden');
      } else {
        demoBanner.innerHTML = `✅ <strong>${escapeHtml(targetLabel)}</strong><br><small style="opacity:0.8;">Inbox / Spam (${escapeHtml(data.senderEmail || 'support@bctpl.org')})</small>`;
        demoBanner.classList.remove('hidden');
      }
    }
    const codeInp = document.getElementById('btOtpCodeInput');
    if (codeInp) codeInp.value = '';
    this.showOtpStep('code');
    showToast(`📧 OTP → ${targetLabel}`);
  },

  async verifyPhoneOtp(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    this.showAuthError('');
    const otp = (document.getElementById('btOtpCodeInput')?.value || '').trim();
    const { ok, data } = await this.api('/api/btalk/auth/otp-verify', {
      method: 'POST',
      body: {
        otpId: this.otpState.otpId,
        email: this.otpState.email,
        countryCode: this.otpState.countryCode,
        phone: this.otpState.phone,
        otp
      }
    });
    if (!ok) return this.showAuthError(data.error || 'Invalid OTP. Please try again.');

    if (!data.isNewUser && data.token && data.user) {
      this.otpState = { mode: 'email', otpId: '', email: '', countryCode: '+91', phone: '', verificationToken: '', avatarDataUrl: '', introShown: true };
      await this.onAuthSuccess(data.token, data.user);
      showToast(`✅ Welcome back to BTalk, ${data.user.displayName}!`);
      return;
    }

    this.otpState.verificationToken = data.verificationToken;
    this.otpState.avatarDataUrl = '';
    const prev = document.getElementById('btOtpPhotoPreview');
    if (prev) prev.textContent = '📷';
    // Jump straight to single clean Profile Setup step (Display Name + optional Photo + Skip)
    this.showOtpStep('names');
    showToast('Verified! Complete your profile or tap Skip.');
  },

  async skipMobileOnProfileSetup() {
    this.showAuthError('');
    const phoneInp = document.getElementById('btOtpExtraPhone');
    if (phoneInp) phoneInp.value = '';
    await this.completeOtpProfile(null, true);
  },

  async skipProfileSetup() {
    await this.skipMobileOnProfileSetup();
  },

  handleOtpPhotoSelect(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        this.otpState.avatarDataUrl = dataUrl;
        const prev = document.getElementById('btOtpPhotoPreview');
        if (prev) prev.innerHTML = `<img src="${dataUrl}" alt="">`;
        showToast('📷 Picture selected! Tap Next.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  },

  async completeOtpProfile(e, skipMobile = false) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    this.showAuthError('');
    const displayName = (document.getElementById('btOtpDisplayName')?.value || '').trim();
    const fullName = (document.getElementById('btOtpFullName')?.value || '').trim() || displayName;
    const appLang = typeof getSiteLang === 'function' ? getSiteLang() : 'en';
    const dpdpConsent = document.getElementById('btOtpDpdp') ? Boolean(document.getElementById('btOtpDpdp').checked) : true;
    if (!displayName || displayName.length < 2) {
      return this.showAuthError(tSite('errNameRequired'));
    }

    const countryCode = document.getElementById('btOtpExtraCC')?.value || '+91';
    const rawPhoneInput = skipMobile ? '' : (document.getElementById('btOtpExtraPhone')?.value || '').trim();
    const phoneDigits = rawPhoneInput.replace(/[^0-9]/g, '');
    if (rawPhoneInput && (phoneDigits.length < 7 || phoneDigits.length > 15)) {
      return this.showAuthError(tSite('errInvalidMobileFormat'));
    }

    const { ok, data } = await this.api('/api/btalk/auth/otp-complete', {
      method: 'POST',
      body: {
        verificationToken: this.otpState.verificationToken,
        displayName,
        fullName: fullName || displayName,
        email: this.otpState.email || '',
        countryCode,
        phone: phoneDigits,
        avatarDataUrl: this.otpState.avatarDataUrl || '',
        speakLang: appLang,
        listenLang: appLang === 'en' ? 'bn' : 'en',
        dpdpConsent,
        translationConsent: true
      }
    });
    if (!ok) return this.showAuthError(data.error || 'Could not finish profile setup.');

    this.otpState = { mode: 'email', otpId: '', email: '', countryCode: '+91', phone: '', verificationToken: '', avatarDataUrl: '', introShown: true };
    try { localStorage.setItem('bimi_user_cache', JSON.stringify(data.user)); } catch (_) {}
    await this.onAuthSuccess(data.token, data.user);
    if (typeof BimiShell !== 'undefined') {
      BimiShell.applyView('bitk-chats', 'bitk', false, { subTab: 'chats' });
    }
    showToast(phoneDigits ? tSite('toastMobileSavedCallingOn') : tSite('textChatAllowedHint'));
  },

  // ==================== AUTH UI ====================
  switchAuthTab(tab) {
    const isReg = tab === 'register';
    document.getElementById('authTabLogin')?.classList.toggle('active', !isReg);
    document.getElementById('authTabRegister')?.classList.toggle('active', isReg);
    document.getElementById('btLoginForm')?.classList.toggle('hidden', isReg);
    document.getElementById('btRegisterForm')?.classList.toggle('hidden', !isReg);
    this.showAuthError('');
  },

  showAuthError(msg) {
    const el = document.getElementById('btAuthError');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
      try { el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) {}
    }
  },

  async handleLogin(e) {
    e.preventDefault();
    this.showAuthError('');
    const identifier = document.getElementById('btLoginIdent')?.value.trim();
    const pin = document.getElementById('btLoginPin')?.value.trim();
    if (!identifier || !pin) {
      const msg = 'Please enter both Login ID and Password.';
      this.showAuthError(msg);
      showToast('⚠️ ' + msg);
      return;
    }
    const { ok, data } = await this.api('/api/btalk/auth/login', {
      method: 'POST',
      body: { identifier, pin }
    });
    if (!ok) {
      const msg = data.error || 'Sign in failed. Please check Login ID and Password.';
      this.showAuthError(msg);
      showToast('❌ ' + msg);
      return;
    }
    showToast(`✅ Welcome back, ${data.user.displayName}!`);
    await this.onAuthSuccess(data.token, data.user);
  },

  async quickDemoLogin(identifier, pin) {
    this.showAuthError('');
    const { ok, data } = await this.api('/api/btalk/auth/login', {
      method: 'POST',
      body: { identifier, pin }
    });
    if (!ok) {
      const msg = data.error || 'Demo login failed.';
      this.showAuthError(msg);
      showToast('❌ ' + msg);
      return;
    }
    showToast(`✅ Signed in as ${data.user.displayName} (${data.user.btalkId})`);
    await this.onAuthSuccess(data.token, data.user);
  },

  async handleRegister(e) {
    e.preventDefault();
    this.showAuthError('');
    const payload = {
      displayName: document.getElementById('btRegName')?.value.trim(),
      countryCode: document.getElementById('btRegCC')?.value || '+91',
      phone: document.getElementById('btRegPhone')?.value.trim(),
      username: document.getElementById('btRegUsername')?.value.trim(),
      pin: document.getElementById('btRegPin')?.value.trim(),
      speakLang: document.getElementById('btRegSpeakLang')?.value || 'bn',
      listenLang: document.getElementById('btRegListenLang')?.value || 'en',
      email: document.getElementById('btRegEmail')?.value.trim(),
      phoneVisible: Boolean(document.getElementById('btRegPhoneVis')?.checked),
      translationConsent: Boolean(document.getElementById('btRegTrConsent')?.checked),
      dpdpConsent: Boolean(document.getElementById('btRegDpdp')?.checked)
    };
    const { ok, data } = await this.api('/api/btalk/auth/register', {
      method: 'POST',
      body: payload
    });
    if (!ok) {
      const msg = data.error || 'Registration failed. Please check all fields.';
      this.showAuthError(msg);
      showToast('❌ ' + msg);
      return;
    }
    showToast(`✅ Account created! Your BMeet & BTalk ID is ${data.user.btalkId}`);
    await this.onAuthSuccess(data.token, data.user);
  },

  async onAuthSuccess(token, user) {
    this.savePersistentToken(token);
    this.user = user;
    try { localStorage.setItem('bimi_user_cache', JSON.stringify(user)); } catch (_) {}
    this.syncNativeCallAuth();
    this.syncMissingPhoneUi();
    this.syncNotificationSettingsUi();
    this.registerDevicePushPrefs();
    if (typeof BMeetRTC !== 'undefined') BMeetRTC.loadIceConfig().catch(() => {});
    await this.refreshMe();
    this.connectStream();
    await Promise.all([
      this.loadConversations(),
      this.loadContacts()
    ]);
    if (typeof BimiShell !== 'undefined' && typeof BimiShell.onAuthStateChanged === 'function') {
      BimiShell.onAuthStateChanged();
    }
    if (this.pendingInviteToken) {
      await this.redeemInviteToken(this.pendingInviteToken);
    }
  },

  async logout() {
    await this.api('/api/btalk/auth/logout', { method: 'POST' });
    this.clearSession();
    this.closeModal('profileModal');
    showToast('Signed out of BMeet & BTalk');
  },

  // ==================== REAL-TIME PERSONAL SSE STREAM ====================
  connectStream() {
    if (!this.token) return;
    if (this.sse) {
      try { this.sse.close(); } catch (_) {}
    }
    const es = new EventSource(`/api/btalk/stream?token=${encodeURIComponent(this.token)}`);
    this.sse = es;
    es.onerror = () => {
      // Trigger immediate resilient delta sync whenever SSE hiccups on mobile 4G/5G
      this.syncNow();
    };
    this.startRealtimeSync();

    es.addEventListener('message-new', (e) => {
      const { conversationId, message } = JSON.parse(e.data);
      const isMutedConv = this.mutedChatIds.has(conversationId);
      if (conversationId === this.activeConvId) {
        // Replace any optimistic local message cleanly without duplicate flicker
        const tempIdx = this.messages.findIndex((m) => m._optimistic && m.senderId === message.senderId && m.text === message.text);
        if (tempIdx >= 0) {
          this.messages[tempIdx] = message;
          this.renderMessages();
        } else if (!this.messages.some((m) => m.id === message.id)) {
          this.messages.push(message);
          this.renderMessages();
          this.markConversationRead(conversationId);
        }
      } else if (message.senderId !== this.user?.id && !isMutedConv) {
        showToast(`💬 ${message.senderName}: ${(message.text || `[${message.kind}]`).slice(0, 60)}`, () => {
          switchBimiModule('btalk');
          this.openConversation(conversationId);
        });
      }
      // Accessibility: Blind screen-reader & auto-read + Deaf visual flash alert
      if (message.senderId !== this.user?.id && !message.deletedAt && !isMutedConv) {
        const previewTxt = (message.text || `[${message.kind}]`).slice(0, 90);
        const prefs = this.getAssistPrefs();
        if (AppState.assistMode === 'voice-assist' || prefs.autoRead) {
          this.autoSpeakIncomingMessage(message);
        } else {
          const srEl = document.getElementById('bimiSrLive');
          if (srEl) srEl.textContent = tSite('srNewMsgFrom', { name: message.senderName || 'Contact', text: previewTxt });
        }
        if (AppState.assistMode === 'text-assist' || prefs.visualAlerts) {
          this.triggerVisualAlert(tSite('visualNewMsg', { name: message.senderName || 'Contact', text: previewTxt }), false);
        }
      }
      this.loadConversations();
    });

    es.addEventListener('message-updated', (e) => {
      const { conversationId, message } = JSON.parse(e.data);
      if (conversationId === this.activeConvId) {
        const idx = this.messages.findIndex((m) => m.id === message.id);
        if (idx >= 0) this.messages[idx] = message;
        this.renderMessages();
      }
      this.loadConversations();
    });

    es.addEventListener('messages-read', (e) => {
      const { conversationId, readerId, messageIds } = JSON.parse(e.data);
      if (conversationId === this.activeConvId) {
        this.messages.forEach((m) => {
          if (messageIds.includes(m.id) && !m.readBy.includes(readerId)) m.readBy.push(readerId);
        });
        this.renderMessages();
      }
    });

    es.addEventListener('typing', (e) => {
      const { conversationId, userId, displayName, typing } = JSON.parse(e.data);
      if (!this.typingUsers.has(conversationId)) this.typingUsers.set(conversationId, new Map());
      const map = this.typingUsers.get(conversationId);
      if (map.has(userId)) clearTimeout(map.get(userId).timer);
      if (typing) {
        const timer = setTimeout(() => {
          map.delete(userId);
          if (conversationId === this.activeConvId) this.updateActiveChatHeader();
        }, 3500);
        map.set(userId, { name: displayName, timer });
      } else {
        map.delete(userId);
      }
      if (conversationId === this.activeConvId) this.updateActiveChatHeader();
    });

    es.addEventListener('presence', () => {
      this.loadConversations();
      this.loadContacts();
    });

    es.addEventListener('contact-request', (e) => {
      const { from } = JSON.parse(e.data);
      showToast(`👋 ${from.displayName} (${from.btalkId}) sent you a BTalk contact request`, () => {
        switchBimiModule('btalk');
        this.switchSideTab('contacts');
      });
      this.loadContacts();
    });

    es.addEventListener('contact-updated', (e) => {
      const d = JSON.parse(e.data);
      if (d.action === 'accepted') {
        showToast(`✅ ${d.by?.displayName || 'Contact'} accepted your BTalk request!`);
      }
      this.loadContacts();
      this.loadConversations();
    });

    es.addEventListener('conversation-created', () => {
      this.loadConversations();
    });

    es.addEventListener('conversation-updated', (e) => {
      const { conversationId } = JSON.parse(e.data);
      this.loadConversations();
      if (conversationId && conversationId === this.activeConvId) {
        this.openConversation(conversationId);
      }
    });

    es.addEventListener('incoming-call', (e) => {
      const payload = JSON.parse(e.data);
      this.showIncomingCall(payload);
    });

    es.addEventListener('call-updated', (e) => {
      const { call, action, byName } = JSON.parse(e.data);
      if (this.activeCallId && call?.id === this.activeCallId) this.activeCall = call;
      if (this.incomingCall && this.incomingCall.call.id === call.id && (action === 'end' || action === 'decline' || action === 'timeout')) {
        if (this._incomingCallTimeout) {
          clearTimeout(this._incomingCallTimeout);
          this._incomingCallTimeout = null;
        }
        if (typeof stopIncomingCallTone === 'function') stopIncomingCallTone();
        this.closeModal('incomingCallModal');
        this.incomingCall = null;
      }
      if (action === 'decline') {
        showToast(`📞 ${byName} কল কেটে দিয়েছেন`);
        if (this.activeCallId === call?.id && !call?.isGroup && typeof leaveMeeting === 'function') {
          const meetOpen = !document.getElementById('meetingView')?.classList.contains('hidden');
          if (meetOpen && (typeof AppState === 'undefined' || (AppState.participants || []).length <= 1)) {
            leaveMeeting();
          }
        }
      }
      if (action === 'accept') showToast(`📞 ${byName} কলে যুক্ত হয়েছেন`);
      if (action === 'leave') showToast(`📞 ${byName} কল থেকে বেরিয়ে গেছেন`);
    });

    es.addEventListener('call-participant-added', (e) => {
      const { call, addedUser, byName } = JSON.parse(e.data);
      if (this.activeCallId && call?.id === this.activeCallId) this.activeCall = call;
      showToast(`➕ ${byName} invited ${addedUser?.displayName || 'a contact'} to the call`);
    });

    es.addEventListener('call-translation', (e) => {
      const data = JSON.parse(e.data);
      if (typeof AppState !== 'undefined' && AppState.callTranslationEnabled === false) return;
      const origEl = document.getElementById('subOriginal');
      const transEl = document.getElementById('subTranslated');
      if (origEl) origEl.textContent = `${data.speakerName} (${String(data.sourceLang || '').toUpperCase()}): ${data.originalText}`;
      if (transEl) transEl.textContent = `🔊 ${String(data.targetLang || '').toUpperCase()}: ${data.translatedText}`;
      if (typeof VoiceAI !== 'undefined' && data.translatedText) {
        VoiceAI.speakTranslated(data.translatedText, data.targetLang || this.user?.listenLang || 'en');
      }
    });

    es.addEventListener('app-config-updated', (e) => {
      const { config } = JSON.parse(e.data);
      if (typeof BimiShell !== 'undefined' && config) BimiShell.applyAppConfig(config);
    });

    es.addEventListener('system-notification', (e) => {
      const note = JSON.parse(e.data);
      showToast(`🔔 ${note.title}: ${note.message}`, () => {
        if (typeof BimiShell !== 'undefined') BimiShell.navigate('notifications');
      });
      if (typeof BimiShell !== 'undefined') BimiShell.loadNotificationsPage();
    });
  },

  // ==================== SIDEBAR: CHATS / CONTACTS / CALLS ====================
  switchSideTab(tab) {
    this.sideTab = tab;
    document.querySelectorAll('.bt-side-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.getElementById('btSideChats')?.classList.toggle('hidden', tab !== 'chats');
    document.getElementById('btSideContacts')?.classList.toggle('hidden', tab !== 'contacts');
    document.getElementById('btSideCalls')?.classList.toggle('hidden', tab !== 'calls');
    if (tab === 'contacts') this.loadContacts();
    if (tab === 'calls') this.loadCallHistory();
  },

  async loadConversations() {
    if (!this.token) return;
    const { ok, data } = await this.api('/api/btalk/conversations');
    if (!ok) return;
    this.conversations = data.conversations || [];
    this.syncGlobalLangBar();
    this.renderConversationsList();
    this.updateUnreadBadge();
  },

  updateUnreadBadge() {
    const total = this.conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0) + (this.contacts.incoming?.length || 0);
    ['navBTalkUnread'].forEach((id) => {
      const pill = document.getElementById(id);
      if (pill) {
        pill.textContent = total > 99 ? '99+' : String(total);
        pill.classList.toggle('hidden', total <= 0);
      }
    });
    if (typeof BimiShell !== 'undefined') BimiShell.renderMobileBottomNav();
  },

  filterConversationsLocal() {
    this.renderConversationsList();
    if (this.sideTab === 'calls') this.loadCallHistory();
  },

  renderConversationsList() {
    const el = document.getElementById('btSideChats');
    if (!el) return;
    const totalUnread = this.conversations.reduce((s, c) => s + (c.unreadCount || 0), 0);
    const mtsBadge = document.getElementById('mtsBTalkUnread');
    if (mtsBadge) {
      mtsBadge.textContent = String(totalUnread);
      mtsBadge.classList.toggle('hidden', totalUnread === 0);
    }
    const q = (document.getElementById('btChatListSearch')?.value || '').trim().toLowerCase();
    const rawList = q
      ? this.conversations.filter((c) =>
          String(c.title || '').toLowerCase().includes(q) ||
          String(c.lastMessage?.text || '').toLowerCase().includes(q)
        )
      : this.conversations;
    // Pinned chats always stay cleanly on top!
    const list = [...rawList].sort((a, b) => {
      const pa = this.pinnedChatIds.has(a.id) ? 0 : 1;
      const pb = this.pinnedChatIds.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
    });

    const savedQuickList = (this.savedContacts || []).filter((sc) => {
      if (!q) return true;
      return String(sc.name || '').toLowerCase().includes(q) || String(sc.phone || '').includes(q);
    });

    // Show sleek 1-line Mobile Number link prompt for Email-OTP users so anyone calling their number reaches them like WhatsApp!
    let html = this.renderPhoneLinkBannerHtml('chats');
    // Show BTalk AI pinned cleanly at the top of Chats with larger luminous AI avatar
    html += `
      <div class="bt-conv-item bt-ai-conv-item ${this.aiOpen ? 'active' : ''}" onclick="BTalkApp.openBTalkAiChat()">
        <div class="bt-avatar bt-ai-ring-avatar bt-ai-avatar-lg">🤖</div>
        <div class="bt-conv-meta">
          <div class="bt-conv-top">
            <span class="bt-conv-name">BTalk AI</span>
            <span class="bt-conv-time">AI</span>
          </div>
          <div class="bt-conv-preview">Ask anything in your language</div>
        </div>
      </div>
    `;

    if (!list.length && !savedQuickList.length) {
      el.innerHTML = html + `<div class="empty-state" style="padding:18px 14px;font-size:0.84rem;color:var(--muted);text-align:center;">
        ${q ? escapeHtml(tSite('noSearchMatch', { q })) : escapeHtml(tSite('noChatsHint'))}
      </div>`;
      this.updateChatListSelectBar();
      return;
    }
    html += list.map((c) => {
      const isActive = c.id === this.activeConvId;
      const isOnline = c.type === 'direct' && c.otherUser?.online;
      const isSel = this.selectedChatIds.has(c.id);
      const isPinned = this.pinnedChatIds.has(c.id);
      const isMuted = this.mutedChatIds.has(c.id);
      const timeStr = c.lastMessage ? new Date(c.lastMessage.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      const preview = c.lastMessage
        ? (c.lastMessage.kind === 'meet-invite'
            ? (c.lastMessage.meetMeta?.mode === 'video' ? `📹 ${tSite('missedVideoCallLbl')}` : `📞 ${tSite('missedCallLbl')}`)
            : c.lastMessage.kind === 'voice' ? '🎙 Voice Note'
            : c.lastMessage.kind === 'audio' ? '🎵 Audio'
            : c.lastMessage.kind === 'video' ? '🎬 Video'
            : c.lastMessage.kind === 'image' ? '🖼️ Photo'
            : c.lastMessage.kind === 'file' ? '📄 Document'
            : c.lastMessage.text)
        : (c.savedPhone || tSite('tapToMessage'));
      const ariaDesc = `${c.title}${isPinned ? ', ' + tSite('selPin') : ''}${isMuted ? ', ' + tSite('mutedTag') : ''}, ${preview}`;
      return `
        <div class="bt-conv-item ${isActive ? 'active' : ''} ${isSel ? 'bt-conv-selected' : ''}"
          role="listitem" tabindex="0" aria-selected="${isSel ? 'true' : 'false'}" aria-label="${escapeHtml(ariaDesc)}"
          ontouchstart="BTalkApp.onChatRowPressStart('${c.id}')"
          ontouchend="BTalkApp.onChatRowPressEnd()"
          ontouchmove="BTalkApp.onChatRowPressEnd()"
          onmousedown="BTalkApp.onChatRowPressStart('${c.id}')"
          onmouseup="BTalkApp.onChatRowPressEnd()"
          onmouseleave="BTalkApp.onChatRowPressEnd()"
          oncontextmenu="event.preventDefault();BTalkApp.toggleChatListSelection('${c.id}')"
          onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();BTalkApp.onChatRowTap('${c.id}');}"
          onclick="BTalkApp.onChatRowTap('${c.id}')">
          <div class="bt-avatar ${c.type === 'group' ? 'group' : ''}">
            ${isSel ? '<span class="bt-conv-check-ov" aria-hidden="true">✓</span>' : (c.type === 'direct' && c.otherUser?.avatarDataUrl ? `<img src="${escapeHtml(c.otherUser.avatarDataUrl)}" alt="">` : escapeHtml(getInitials(c.title)))}
            ${isOnline && !isSel ? '<span class="bt-online-dot"></span>' : ''}
          </div>
          <div class="bt-conv-meta">
            <div class="bt-conv-top">
              <span class="bt-conv-name">${isPinned ? '📌 ' : ''}${escapeHtml(c.title)}${isMuted ? ' <span class="bt-muted-ico" title="' + escapeHtml(tSite('mutedTag')) + '">🔕</span>' : ''}</span>
              <span class="bt-conv-time">${escapeHtml(timeStr)}</span>
            </div>
            <div class="bt-conv-preview">${escapeHtml(preview)}</div>
          </div>
          ${c.unreadCount > 0 ? `<span class="nav-unread-pill">${c.unreadCount}</span>` : ''}
        </div>
      `;
    }).join('');

    // Saved contacts without a chat yet: tapping ANY contact opens their Chat Box directly
    const existingOtherIds = new Set(list.filter((c) => c.type === 'direct' && c.otherUser).map((c) => c.otherUser.id));
    const existingSavedIds = new Set(list.filter((c) => c.savedContactId).map((c) => c.savedContactId));
    const extraSaved = savedQuickList.filter((sc) =>
      (!sc.user || !existingOtherIds.has(sc.user.id)) && !existingSavedIds.has(sc.id)
    );
    if (extraSaved.length) {
      html += extraSaved.map((sc) => {
        const avHtml = sc.user?.avatarDataUrl
          ? `<img src="${escapeHtml(sc.user.avatarDataUrl)}" alt="">`
          : escapeHtml(getInitials(sc.name));
        const uidArg = sc.user?.id ? `'${sc.user.id}'` : 'null';
        return `
          <div class="bt-conv-item" role="listitem" tabindex="0" aria-label="${escapeHtml(sc.name)}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();BTalkApp.openChatForSavedContact('${sc.id}', ${uidArg});}" onclick="BTalkApp.openChatForSavedContact('${sc.id}', ${uidArg})">
            <div class="bt-avatar">${avHtml}</div>
            <div class="bt-conv-meta">
              <div class="bt-conv-top">
                <span class="bt-conv-name">${escapeHtml(sc.name)}</span>
                <span class="bt-conv-time"></span>
              </div>
              <div class="bt-conv-preview">${escapeHtml(sc.phone || tSite('tapToMessage'))}</div>
            </div>
          </div>
        `;
      }).join('');
    }
    el.innerHTML = html;
    this.updateChatListSelectBar();
  },

  onChatRowPressStart(convId) {
    this._chatLongPressed = false;
    clearTimeout(this._chatPressTimer);
    this._chatPressTimer = setTimeout(() => {
      this._chatLongPressed = true;
      if (navigator.vibrate) { try { navigator.vibrate(25); } catch (_) {} }
      this.toggleChatListSelection(convId);
    }, 420);
  },

  onChatRowPressEnd() {
    clearTimeout(this._chatPressTimer);
  },

  onChatRowTap(convId) {
    if (this._chatLongPressed) {
      this._chatLongPressed = false;
      return;
    }
    if (this.selectedChatIds.size > 0) {
      this.toggleChatListSelection(convId);
      return;
    }
    this.openConversation(convId);
  },

  toggleChatListSelection(convId) {
    if (this.selectedChatIds.has(convId)) {
      this.selectedChatIds.delete(convId);
    } else {
      this.selectedChatIds.add(convId);
    }
    this.renderConversationsList();
    if (typeof VoiceAI !== 'undefined') {
      const n = this.selectedChatIds.size;
      VoiceAI.announceStatus(n > 0 ? tSite('srSelectionEntered', { n }) : tSite('srSelectionExited'));
    }
  },

  clearChatListSelection() {
    this.selectedChatIds.clear();
    this.renderConversationsList();
    if (typeof VoiceAI !== 'undefined') VoiceAI.announceStatus(tSite('srSelectionExited'));
  },

  updateChatListSelectBar() {
    const normalHead = document.getElementById('btSideNormalHeader');
    const bar = document.getElementById('btChatListSelectBar');
    const cnt = document.getElementById('btChatListSelCount');
    const pinLbl = document.getElementById('btSelPinLbl');
    const muteLbl = document.getElementById('btSelMuteLbl');
    const muteIco = document.getElementById('btSelMuteIco');
    const n = this.selectedChatIds.size;
    // Selection Mode REPLACES the normal chat-list header cleanly!
    if (normalHead) normalHead.classList.toggle('hidden', n > 0);
    if (bar) bar.classList.toggle('hidden', n === 0);
    if (cnt) cnt.textContent = String(n);
    if (n > 0) {
      const ids = Array.from(this.selectedChatIds);
      const allPinned = ids.every((id) => this.pinnedChatIds.has(id));
      const allMuted = ids.every((id) => this.mutedChatIds.has(id));
      if (pinLbl) pinLbl.textContent = tSite(allPinned ? 'selUnpin' : 'selPin');
      if (muteLbl) muteLbl.textContent = tSite(allMuted ? 'selUnmute' : 'selMute');
      if (muteIco) muteIco.textContent = allMuted ? '🔔' : '🔕';
    }
  },

  async copySelectedChats() {
    if (!this.selectedChatIds.size) return;
    const ids = Array.from(this.selectedChatIds);
    const parts = [];
    for (const cid of ids) {
      const conv = (this.conversations || []).find((c) => c.id === cid);
      const { ok, data } = await this.api(`/api/btalk/conversations/${encodeURIComponent(cid)}/messages`);
      const title = data?.conversation?.title || conv?.title || 'BTalk Chat';
      if (ok && data && Array.isArray(data.messages) && data.messages.length) {
        const lines = data.messages.filter((m) => !m.deletedAt).slice(-20).map((m) => {
          const tm = m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
          return `[${tm}] ${m.senderName || ''}: ${m.text || '[' + m.kind + ']'}`;
        });
        parts.push(`${title}\n${lines.join('\n')}`);
      } else {
        const phone = conv?.savedPhone || conv?.otherUser?.phone || '';
        const last = conv?.lastMessage?.text || '';
        parts.push([title, phone, last].filter(Boolean).join(' — '));
      }
    }
    const textToCopy = parts.join('\n\n').trim();
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      }
    } catch (_) {}
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = textToCopy;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch (_) {}
    }
    showToast(copied ? `📋 ${tSite('toastChatsCopied', { n: ids.length })}` : tSite('toastCopyFailed'));
    this.clearChatListSelection();
  },

  togglePinSelectedChats() {
    if (!this.selectedChatIds.size) return;
    const ids = Array.from(this.selectedChatIds);
    const allPinned = ids.every((id) => this.pinnedChatIds.has(id));
    ids.forEach((id) => {
      if (allPinned) this.pinnedChatIds.delete(id);
      else this.pinnedChatIds.add(id);
    });
    try { localStorage.setItem('btalk_pinned_chats', JSON.stringify(Array.from(this.pinnedChatIds))); } catch (_) {}
    this.selectedChatIds.clear();
    this.renderConversationsList();
    showToast(`📌 ${tSite(allPinned ? 'toastChatsUnpinned' : 'toastChatsPinned')}`);
  },

  toggleMuteSelectedChats() {
    if (!this.selectedChatIds.size) return;
    const ids = Array.from(this.selectedChatIds);
    const allMuted = ids.every((id) => this.mutedChatIds.has(id));
    ids.forEach((id) => {
      if (allMuted) this.mutedChatIds.delete(id);
      else this.mutedChatIds.add(id);
    });
    try { localStorage.setItem('btalk_muted_chats', JSON.stringify(Array.from(this.mutedChatIds))); } catch (_) {}
    this.selectedChatIds.clear();
    this.renderConversationsList();
    showToast(allMuted ? `🔔 ${tSite('toastChatsUnmuted')}` : `🔕 ${tSite('toastChatsMuted')}`);
  },

  async deleteSelectedChats() {
    if (!this.selectedChatIds.size) return;
    const ids = Array.from(this.selectedChatIds);
    if (!confirm(tSite('confirmDeleteChats', { n: ids.length }))) return;
    for (const cid of ids) {
      await this.api('/api/btalk/conversations/clear', {
        method: 'POST',
        body: { conversationId: cid, scope: 'me' }
      });
      this.pinnedChatIds.delete(cid);
      this.mutedChatIds.delete(cid);
    }
    try {
      localStorage.setItem('btalk_pinned_chats', JSON.stringify(Array.from(this.pinnedChatIds)));
      localStorage.setItem('btalk_muted_chats', JSON.stringify(Array.from(this.mutedChatIds)));
    } catch (_) {}
    this.selectedChatIds.clear();
    await this.loadConversations();
    showToast(`🗑️ ${tSite('toastChatsDeleted', { n: ids.length })}`);
  },

  async handleChatListCameraCapture(ev) {
    const file = ev?.target?.files?.[0];
    if (!file) return;
    if (!this.activeConvId) {
      const firstConv = (this.conversations || [])[0];
      if (firstConv) {
        await this.openConversation(firstConv.id);
      } else {
        showToast(tSite('noChatsHint'));
        ev.target.value = '';
        return;
      }
    }
    await this.handleFileSelected(ev, 'image');
  },

  async openChatForSavedContact(savedContactId = null, targetUserId = null) {
    if (!this.user) return;
    const { ok, data } = await this.api('/api/btalk/conversations/saved-direct', {
      method: 'POST',
      body: { savedContactId: savedContactId || '', targetUserId: targetUserId || '' }
    });
    if (!ok || !data?.conversation) {
      return showToast(data?.error || 'Could not open chat');
    }
    await this.loadConversations();
    if (typeof BimiShell !== 'undefined') {
      BimiShell.navigate('bitk-chats', { navCtx: 'bitk', subTab: 'chats' });
    }
    await this.openConversation(data.conversation.id);
  },

  openSmartTopMenu(ev) {
    // Opens the right-hand menu relevant to the active screen (Chat menu if inside chat, AI menu if in AI, else BTalk menu)
    if (this.aiOpen && document.getElementById('btAiMoreMenu')) {
      return this.toggleMenu('btAiMoreMenu', ev);
    }
    if (this.activeConvId && document.getElementById('btWorkspace')?.classList.contains('mobile-chat-open') && document.getElementById('btChatMoreMenu')) {
      return this.toggleMenu('btChatMoreMenu', ev);
    }
    return this.toggleMenu('btSideMoreMenu', ev);
  },

  toggleMenu(menuId, ev) {
    if (ev) {
      ev.stopPropagation();
      ev.preventDefault();
    }
    const target = document.getElementById(menuId);
    if (!target) return;
    const willOpen = target.classList.contains('hidden');
    this.closeAllMenus();
    if (!willOpen) return;

    // Position using fixed viewport coordinates so NO parent overflow/scroll container can EVER clip the menu!
    const trigger = ev?.currentTarget || target.previousElementSibling;
    target.classList.remove('hidden');
    target.style.position = 'fixed';
    target.style.zIndex = '9999';
    target.style.left = 'auto';
    target.style.right = 'auto';
    target.style.top = 'auto';
    target.style.bottom = 'auto';

    if (trigger && typeof trigger.getBoundingClientRect === 'function') {
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const menuW = Math.min(target.offsetWidth || 215, vw - 20);
      const menuH = target.offsetHeight || 220;
      const openUp = target.classList.contains('bt-dd-up') || (rect.bottom + menuH + 14 > vh && rect.top > menuH);

      if (openUp) {
        target.style.bottom = `${Math.max(10, vh - rect.top + 8)}px`;
      } else {
        target.style.top = `${Math.min(vh - menuH - 10, Math.max(10, rect.bottom + 6))}px`;
      }

      if (target.classList.contains('bt-dd-up')) {
        target.style.left = `${Math.max(10, Math.min(vw - menuW - 10, rect.left))}px`;
      } else {
        const rightDist = Math.max(10, vw - rect.right);
        target.style.right = `${Math.min(vw - menuW - 10, rightDist)}px`;
      }
    }
  },

  closeAllMenus() {
    document.querySelectorAll('.bt-dd-menu').forEach((m) => m.classList.add('hidden'));
  },

  toggleChatToolsBar(forceState) {
    const bar = document.getElementById('btChatLangBar');
    if (!bar) return;
    if (typeof forceState === 'boolean') {
      bar.classList.toggle('hidden', !forceState);
    } else {
      bar.classList.toggle('hidden');
    }
  },

  toggleAiLangChooser() {
    document.getElementById('btAiLangChooser')?.classList.toggle('hidden');
  },

  async loadContacts() {
    if (!this.token) return;
    const [{ ok, data }, sugRes] = await Promise.all([
      this.api('/api/btalk/contacts'),
      this.api('/api/btalk/contacts/suggestions')
    ]);
    if (!ok) return;
    this.contacts = {
      accepted: data.accepted || [],
      incoming: data.incoming || [],
      outgoing: data.outgoing || [],
      blocked: data.blocked || []
    };
    this.savedContacts = data.savedContacts || [];
    this.syncStatus = data.syncStatus || { enabled: Boolean(this.user?.contactSyncEnabled), consentAt: null, syncedCount: 0 };
    if (this.user && data.syncStatus) {
      this.user.contactSyncEnabled = Boolean(data.syncStatus.enabled);
      this.user.contactSyncConsentAt = data.syncStatus.consentAt || null;
    }
    this.suggestions = sugRes.ok ? (sugRes.data.suggestions || []) : [];
    const reqBadge = document.getElementById('btReqCountBadge');
    if (reqBadge) {
      reqBadge.textContent = String(this.contacts.incoming.length);
      reqBadge.classList.toggle('hidden', this.contacts.incoming.length === 0);
    }
    this.renderContactsList();
    this.renderConversations();
    if (this.sideTab === 'calls') this.renderCallHistory();
    if (typeof BimiShell !== 'undefined' && BimiShell.currentRoute === 'contacts') {
      BimiShell.filterFullContactsLocal();
    }
    this.updateUnreadBadge();
  },

  startRealtimeSync() {
    if (this._syncTimer) return;
    this._lastSyncMs = 0;
    this._seenRingCallIds = this._seenRingCallIds || new Set();
    const onResume = () => {
      if (document.visibilityState === 'visible' && this.token) {
        this.syncNow();
        if (!this.sse || this.sse.readyState === EventSource.CLOSED) {
          this.connectStream();
        }
      }
    };
    if (!this._resumeHooked) {
      this._resumeHooked = true;
      document.addEventListener('visibilitychange', onResume);
      window.addEventListener('online', onResume);
    }
    this._syncTimer = setInterval(() => {
      if (!this.token || document.visibilityState !== 'visible') return;
      this.syncNow();
    }, 1500);
  },

  stopRealtimeSync() {
    if (this._syncTimer) {
      clearInterval(this._syncTimer);
      this._syncTimer = null;
    }
  },

  async syncNow() {
    if (!this.token || this._syncInFlight) return;
    this._syncInFlight = true;
    try {
      const qs = new URLSearchParams();
      if (this.activeConvId) qs.set('convId', this.activeConvId);
      if (this._lastSyncMs) qs.set('since', String(this._lastSyncMs));
      const { ok, data } = await this.api(`/api/btalk/sync?${qs.toString()}`);
      if (!ok || !data) return;
      this._lastSyncMs = data.serverTime || Date.now();

      if (Array.isArray(data.conversations)) {
        const prevSig = this.conversations.map((c) => `${c.id}:${c.updatedAt}:${c.unreadCount}`).join('|');
        const nextSig = data.conversations.map((c) => `${c.id}:${c.updatedAt}:${c.unreadCount}`).join('|');
        if (prevSig !== nextSig) {
          this.conversations = data.conversations;
          this.renderConversations();
          this.updateUnreadBadge();
        }
      }

      if (this.activeConvId && Array.isArray(data.activeMessages) && data.activeMessages.length) {
        let added = false;
        for (const msg of data.activeMessages) {
          const tempIdx = this.messages.findIndex((m) => m._optimistic && m.senderId === msg.senderId && m.text === msg.text);
          if (tempIdx >= 0) {
            this.messages[tempIdx] = msg;
            added = true;
          } else if (!this.messages.some((m) => m.id === msg.id)) {
            this.messages.push(msg);
            added = true;
          }
        }
        if (added) {
          this.renderMessages();
          this.markConversationRead(this.activeConvId);
        }
      }

      if (Array.isArray(data.incomingCalls) && data.incomingCalls.length) {
        const ring = data.incomingCalls[0];
        if (ring?.call?.id && !this._seenRingCallIds.has(ring.call.id) && this.activeCallId !== ring.call.id) {
          this.showIncomingCall(ring);
        }
      }
    } catch (_) {
    } finally {
      this._syncInFlight = false;
    }
  },

  renderContactsList() {
    const el = document.getElementById('btSideContacts');
    if (!el) return;
    let html = `
      <div style="display:flex;gap:6px;padding:6px 0 8px;flex-wrap:wrap;">
        <button class="btn btn-blue btn-xxs" style="flex:1;" onclick="BimiShell.openManualAddContactModal()">+ Add Contact</button>
        <button class="btn btn-teal btn-xxs" style="flex:1;" onclick="BimiShell.navigate('contacts',{navCtx:'bitk'})">📱 Full Contacts</button>
      </div>
    `;

    if (this.contacts.incoming.length) {
      html += `<div class="bt-section-label">Incoming Requests (${this.contacts.incoming.length})</div>`;
      html += this.contacts.incoming.map((r) => `
        <div class="bt-contact-card">
          <div style="cursor:pointer;" onclick="BimiShell.openContactProfileById('${r.user.id}')">
            <div style="font-weight:700;font-size:0.85rem;">${escapeHtml(r.user.displayName)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(r.user.btalkId)} • @${escapeHtml(r.user.username)}</div>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-teal btn-xxs" onclick="BTalkApp.respondContact('${r.contactId}','accept')">Accept</button>
            <button class="btn btn-danger btn-xxs" onclick="BTalkApp.respondContact('${r.contactId}','reject')">✕</button>
          </div>
        </div>
      `).join('');
    }

    html += `<div class="bt-section-label">BTalk Contacts (${this.contacts.accepted.length})</div>`;
    if (!this.contacts.accepted.length) {
      html += `<div style="padding:10px;font-size:0.8rem;color:var(--muted);">No accepted BTalk contacts yet. Add manually or sync with permission!</div>`;
    } else {
      html += this.contacts.accepted.map((c) => `
        <div class="bt-contact-card">
          <div style="cursor:pointer;min-width:0;flex:1;" onclick="BimiShell.openContactProfileById('${c.user.id}')">
            <div style="font-weight:700;font-size:0.85rem;">
              ${c.user.online ? '🟢 ' : ''}${escapeHtml(c.user.displayName)} ${c.user.verified ? '✓' : ''}
            </div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(c.user.btalkId)} • Tap for Profile</div>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-blue btn-xxs" onclick="BTalkApp.startDirectChat('${c.user.id}')">Chat</button>
            <button class="btn btn-teal btn-xxs" onclick="BTalkApp.quickDirectCall('${c.user.id}','voice')" title="Audio Call">📞</button>
            <button class="btn btn-outline btn-xxs" onclick="BTalkApp.quickDirectCall('${c.user.id}','video')" title="Video Call">📹</button>
          </div>
        </div>
      `).join('');
    }

    const manualSavedOnly = (this.savedContacts || []).filter(
      (sc) => !sc.user || !this.contacts.accepted.some((a) => a.user.id === sc.user.id)
    );
    if (manualSavedOnly.length) {
      html += `<div class="bt-section-label">Saved Contacts (${manualSavedOnly.length})</div>`;
      html += manualSavedOnly.map((sc) => `
        <div class="bt-contact-card">
          <div style="cursor:pointer;min-width:0;flex:1;" onclick="BimiShell.openContactProfileById('${sc.id}')">
            <div style="font-weight:700;font-size:0.84rem;">${escapeHtml(sc.name)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(sc.phone || sc.user?.btalkId || '')} • ${sc.source === 'phone-sync' ? 'Synced' : 'Saved'}</div>
          </div>
          <button class="btn btn-outline btn-xxs" onclick="BimiShell.openContactProfileById('${sc.id}')">Profile</button>
        </div>
      `).join('');
    }

    if (this.suggestions && this.suggestions.length) {
      html += `<div class="bt-section-label">Suggested on Bimi Connect (${this.suggestions.length})</div>`;
      html += this.suggestions.map((s) => `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.84rem;">${escapeHtml(s.displayName)} ${s.verified ? '✓' : ''}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(s.btalkId)} • @${escapeHtml(s.username)}</div>
          </div>
          <button class="btn btn-teal btn-xxs" onclick="BTalkApp.connectMatchedUser('${s.id}')">💬 Connect</button>
        </div>
      `).join('');
    }

    if (this.contacts.outgoing.length) {
      html += `<div class="bt-section-label">Sent Requests (${this.contacts.outgoing.length})</div>`;
      html += this.contacts.outgoing.map((o) => `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.84rem;">${escapeHtml(o.user.displayName)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">Pending • ${escapeHtml(o.user.btalkId)}</div>
          </div>
        </div>
      `).join('');
    }

    if (this.contacts.blocked.length) {
      html += `<div class="bt-section-label">Blocked (${this.contacts.blocked.length})</div>`;
      html += this.contacts.blocked.map((b) => `
        <div class="bt-contact-card">
          <div style="font-size:0.82rem;">${escapeHtml(b.displayName)} (${escapeHtml(b.btalkId)})</div>
          <button class="btn btn-outline btn-xxs" onclick="BTalkApp.unblockUser('${b.id}')">Unblock</button>
        </div>
      `).join('');
    }

    el.innerHTML = html;
  },

  syncGlobalLangBar() {
    const sp = document.getElementById('btGlobalSpeakLang');
    const ls = document.getElementById('btGlobalListenLang');
    if (sp && this.user?.speakLang) sp.value = this.user.speakLang;
    if (ls && this.user?.listenLang) ls.value = this.user.listenLang;
    const cw = document.getElementById('btChatWriteLang');
    const cr = document.getElementById('btChatReadLang');
    const il = document.getElementById('btInlineWriteLang');
    if (cw && this.user?.speakLang) cw.value = this.user.speakLang;
    if (il && this.user?.speakLang) il.value = this.user.speakLang;
    if (cr && this.user?.listenLang) cr.value = this.user.listenLang;
  },

  async onGlobalLangChanged() {
    const speakLang = document.getElementById('btGlobalSpeakLang')?.value || 'bn';
    const listenLang = document.getElementById('btGlobalListenLang')?.value || 'en';
    if (this.user) {
      this.user.speakLang = speakLang;
      this.user.listenLang = listenLang;
      this.user.translationConsent = true;
    }
    const cw = document.getElementById('btChatWriteLang');
    const cr = document.getElementById('btChatReadLang');
    if (cw) cw.value = speakLang;
    if (cr) cr.value = listenLang;
    this.autoTranslateThread = true;
    this.translatedCache = {};
    await this.api('/api/btalk/me/update', {
      method: 'POST',
      body: { speakLang, listenLang, translationConsent: true }
    });
    if (this.activeConvId) {
      this.syncChatLangBar();
      this.renderSmartReplies();
      this.renderMessages();
      await this.retranslateActiveChatMessages('both');
    }
    const sName = VOICE_LANGS[speakLang]?.name || speakLang;
    const lName = VOICE_LANGS[listenLang]?.name || listenLang;
    showToast(`🌐 Send: ${sName} ⇄ Receive: ${lName}`);
  },

  getAssistPrefs() {
    return {
      voiceGuide: localStorage.getItem('btalk_assist_voice_guide') === '1',
      autoRead: localStorage.getItem('btalk_assist_auto_read') === '1',
      visualAlerts: localStorage.getItem('btalk_assist_visual_alerts') === '1',
      largeText: localStorage.getItem('btalk_assist_large_text') === '1'
    };
  },

  applyAssistPrefs() {
    const p = this.getAssistPrefs();
    document.body.classList.toggle('bt-high-contrast-lg', p.largeText);
    const map = [
      ['chkAssistVoiceGuide', p.voiceGuide],
      ['chkAssistAutoRead', p.autoRead],
      ['chkAssistVisualAlerts', p.visualAlerts],
      ['chkAssistLargeText', p.largeText]
    ];
    map.forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(val);
    });
    this.syncAssistHeaderBadge();
  },

  syncAssistHeaderBadge() {
    const mode = (typeof AppState !== 'undefined' && AppState.assistMode) || this.user?.assistMode || 'standard';
    const topBtn = document.getElementById('topAssistBtn');
    if (topBtn) {
      topBtn.classList.toggle('active', mode !== 'standard');
      topBtn.setAttribute('aria-pressed', mode !== 'standard' ? 'true' : 'false');
    }
  },

  onAssistPrefToggle(key, enabled) {
    const lsMap = {
      voiceGuide: 'btalk_assist_voice_guide',
      autoRead: 'btalk_assist_auto_read',
      visualAlerts: 'btalk_assist_visual_alerts',
      largeText: 'btalk_assist_large_text'
    };
    const k = lsMap[key];
    if (k) {
      try { localStorage.setItem(k, enabled ? '1' : '0'); } catch (_) {}
    }
    this.applyAssistPrefs();
  },

  openAssistModeModal() {
    const cur = (typeof AppState !== 'undefined' && AppState.assistMode) || this.user?.assistMode || 'standard';
    document.querySelectorAll('#assistModeModal .bt-assist-choice').forEach((b) => {
      b.classList.toggle('active', b.dataset.amode === cur);
    });
    this.applyAssistPrefs();
    document.getElementById('assistModeModal')?.classList.remove('hidden');
  },

  selectAssistMode(mode) {
    if (mode === 'voice-assist') {
      try {
        localStorage.setItem('btalk_assist_voice_guide', '1');
        localStorage.setItem('btalk_assist_auto_read', '1');
        localStorage.setItem('btalk_assist_large_text', '1');
      } catch (_) {}
    } else if (mode === 'text-assist') {
      try {
        localStorage.setItem('btalk_assist_visual_alerts', '1');
      } catch (_) {}
    } else {
      try {
        localStorage.setItem('btalk_assist_voice_guide', '0');
        localStorage.setItem('btalk_assist_auto_read', '0');
        localStorage.setItem('btalk_assist_visual_alerts', '0');
        localStorage.setItem('btalk_assist_large_text', '0');
      } catch (_) {}
    }
    if (typeof setAssistMode === 'function') setAssistMode(mode);
    this.applyAssistPrefs();
    this.closeModal('assistModeModal');
  },

  triggerVisualAlert(text, urgent = false) {
    const bar = document.getElementById('btVisualAlertBar');
    const txt = document.getElementById('btVisualAlertText');
    if (!bar || !txt || !text) return;
    txt.textContent = text;
    bar.classList.toggle('urgent', Boolean(urgent));
    bar.classList.remove('hidden');
    if (navigator.vibrate) {
      try { navigator.vibrate(urgent ? [220, 100, 220, 100, 220] : [120, 60, 120]); } catch (_) {}
    }
    clearTimeout(this._visualAlertTimer);
    this._visualAlertTimer = setTimeout(() => {
      bar.classList.add('hidden');
    }, urgent ? 12000 : 6000);
  },

  dismissVisualAlert() {
    clearTimeout(this._visualAlertTimer);
    document.getElementById('btVisualAlertBar')?.classList.add('hidden');
  },

  testAssistVoice() {
    const lang = typeof getSiteLang === 'function' ? getSiteLang() : 'en';
    const msg = tSite('toastBlindOn');
    if (typeof VoiceAI !== 'undefined') {
      VoiceAI.announceStatus(msg, lang, true);
    }
    showToast(`🔊 ${msg}`);
  },

  testAssistVisual() {
    const msg = tSite('toastDeafOn');
    this.triggerVisualAlert(`✨ ${msg}`, true);
  },

  hasMobileNumber() {
    if (!this.user) return false;
    const digits = String(this.user.phone || '').replace(/[^0-9]/g, '');
    return digits.length >= 7 && digits.length <= 15;
  },

  syncMissingPhoneUi() {
    const missing = Boolean(this.user && !this.hasMobileNumber());
    const bar = document.getElementById('btMissingPhoneReminder');
    if (bar) bar.classList.toggle('hidden', !missing);
    // Visually mark outgoing Audio/Video call buttons when mobile number is missing
    document.querySelectorAll('#btChatNormalHeader [aria-label="Audio Call"], #btChatNormalHeader [aria-label="Video Call"], #btChatNormalHeader [data-i18n-aria="audioCallAria"], #btChatNormalHeader [data-i18n-aria="videoCallAria"]').forEach((btn) => {
      btn.classList.toggle('bt-call-locked', missing);
    });
  },

  openAddMobileModal() {
    const errEl = document.getElementById('btAddMobileErr');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    const ccEl = document.getElementById('btAddMobileCC');
    const phEl = document.getElementById('btAddMobilePhone');
    if (ccEl && this.user?.countryCode) ccEl.value = this.user.countryCode;
    if (phEl) phEl.value = this.user?.phone || '';
    document.getElementById('addMobileNumberModal')?.classList.remove('hidden');
    setTimeout(() => phEl?.focus(), 60);
  },

  async submitAddMobileNumber(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const errEl = document.getElementById('btAddMobileErr');
    const showErr = (msg) => {
      if (!errEl) return showToast(msg);
      errEl.textContent = msg;
      errEl.classList.toggle('hidden', !msg);
    };
    showErr('');
    const countryCode = document.getElementById('btAddMobileCC')?.value || '+91';
    const raw = (document.getElementById('btAddMobilePhone')?.value || '').trim();
    const digits = raw.replace(/[^0-9]/g, '');
    if (digits.length < 7 || digits.length > 15) {
      return showErr(tSite('errInvalidMobileFormat'));
    }
    const { ok, data } = await this.api('/api/btalk/me/update', {
      method: 'POST',
      body: { countryCode, phone: digits }
    });
    if (!ok) return showErr(data?.error || 'Could not save mobile number.');
    if (data?.user) {
      this.user = data.user;
      try { localStorage.setItem('bimi_user_cache', JSON.stringify(this.user)); } catch (_) {}
    }
    this.closeModal('addMobileNumberModal');
    this.syncMissingPhoneUi();
    showToast(`✅ ${tSite('toastMobileSavedCallingOn')}`);
    await Promise.all([this.loadContacts(), this.loadConversations(), this.loadCallHistory()]);
    if (typeof BimiShell !== 'undefined' && BimiShell.currentRoute === 'profile') {
      this.renderMyProfilePage();
    }
  },

  requireMobileForCalling() {
    if (this.hasMobileNumber()) return true;
    showToast(`📱 ${tSite('toastCallingNeedsMobile')}`);
    this.openAddMobileModal();
    return false;
  },

  getLockScreenPrivacy() {
    const saved = localStorage.getItem('btalk_lock_privacy');
    return saved === null ? true : saved === '1';
  },

  syncNotificationSettingsUi() {
    const statusEl = document.getElementById('btNotifPermStatusTxt');
    const enableBtn = document.getElementById('btEnableNotifBtn');
    const privChk = document.getElementById('chkLockScreenPrivacy');
    const hideSensitive = this.getLockScreenPrivacy();
    if (privChk) privChk.checked = hideSensitive;

    let allowed = false;
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.getNotificationStatus === 'function') {
        const st = JSON.parse(window.BMeetNativeVoice.getNotificationStatus() || '{}');
        allowed = Boolean(st.permissionGranted && st.notificationsEnabled !== false);
      } else if (typeof Notification !== 'undefined') {
        allowed = Notification.permission === 'granted';
      }
    } catch (_) {}

    if (statusEl) {
      statusEl.textContent = tSite(allowed ? 'notifStatusAllowed' : 'notifStatusDenied');
      statusEl.style.color = allowed ? 'var(--bt-accent)' : 'var(--bt-danger)';
    }
    if (enableBtn) enableBtn.classList.toggle('hidden', allowed);
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.setNotificationPrefs === 'function') {
        window.BMeetNativeVoice.setNotificationPrefs(hideSensitive, typeof getSiteLang === 'function' ? getSiteLang() : 'en');
      }
    } catch (_) {}
  },

  async requestSmartNotificationPermission() {
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.requestNotificationPermission === 'function') {
        window.__onNativeNotifPermResult = (result) => {
          this.syncNotificationSettingsUi();
          this.registerDevicePushPrefs();
          showToast(result === 'granted' ? `🔔 ${tSite('toastNotifAllowed')}` : `⚠️ ${tSite('toastNotifDenied')}`);
        };
        window.BMeetNativeVoice.requestNotificationPermission();
        return;
      }
      if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
        const perm = await Notification.requestPermission();
        this.syncNotificationSettingsUi();
        this.registerDevicePushPrefs();
        showToast(perm === 'granted' ? `🔔 ${tSite('toastNotifAllowed')}` : `⚠️ ${tSite('toastNotifDenied')}`);
        return;
      }
    } catch (_) {}
    showToast(`⚠️ ${tSite('toastNotifDenied')}`);
  },

  openDeviceNotificationSettings() {
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.openNotificationSettings === 'function') {
        window.BMeetNativeVoice.openNotificationSettings();
        return;
      }
    } catch (_) {}
    showToast(tSite('notifPermExplain'));
  },

  onLockScreenPrivacyToggle(hideSensitive) {
    try { localStorage.setItem('btalk_lock_privacy', hideSensitive ? '1' : '0'); } catch (_) {}
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.setNotificationPrefs === 'function') {
        window.BMeetNativeVoice.setNotificationPrefs(Boolean(hideSensitive), typeof getSiteLang === 'function' ? getSiteLang() : 'en');
      }
    } catch (_) {}
    this.registerDevicePushPrefs();
    showToast(`🔒 ${tSite('toastPrivacySaved')}`);
  },

  async registerDevicePushPrefs() {
    if (!this.token || !this.user) return;
    let platform = 'web';
    let notificationsEnabled = false;
    try {
      if (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.isNative()) platform = 'android';
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.getNotificationStatus === 'function') {
        const st = JSON.parse(window.BMeetNativeVoice.getNotificationStatus() || '{}');
        notificationsEnabled = Boolean(st.permissionGranted && st.notificationsEnabled !== false);
      } else if (typeof Notification !== 'undefined') {
        notificationsEnabled = Notification.permission === 'granted';
      }
    } catch (_) {}
    const deviceKey = localStorage.getItem('btalk_device_id') || (() => {
      const k = 'dev_' + Math.random().toString(36).slice(2, 12) + '_' + Date.now().toString(36);
      try { localStorage.setItem('btalk_device_id', k); } catch (_) {}
      return k;
    })();
    this.api('/api/btalk/push-token', {
      method: 'POST',
      body: {
        deviceToken: deviceKey,
        platform,
        lockScreenPrivacy: this.getLockScreenPrivacy(),
        notificationsEnabled
      }
    }).catch(() => {});
  },

  async handleNativeNotificationAction(rawJson) {
    if (!this.token || !this.user) return;
    let data = null;
    try { data = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson; } catch (_) {}
    if (!data || !data.action) return;

    if (data.action === 'open-chat' && data.convId) {
      await this.loadConversations();
      const validConv = (this.conversations || []).find((c) => c.id === data.convId);
      if (validConv) {
        if (typeof BimiShell !== 'undefined') BimiShell.navigate('bitk-chats', { navCtx: 'bitk', subTab: 'chats' });
        await this.openConversation(validConv.id);
      }
      return;
    }

    if (data.action === 'incoming-call' && data.callJson) {
      let payload = null;
      try { payload = typeof data.callJson === 'string' ? JSON.parse(data.callJson) : data.callJson; } catch (_) {}
      const callId = payload?.call?.id;
      if (!callId) return;
      // Validate call is still active before showing incoming call screen
      const syncRes = await this.api('/api/btalk/sync');
      const liveCall = (syncRes.ok && Array.isArray(syncRes.data?.incomingCalls))
        ? syncRes.data.incomingCalls.find((x) => x.call?.id === callId)
        : null;
      if (liveCall) {
        this.showIncomingCall(liveCall);
      } else {
        if (typeof BimiShell !== 'undefined') BimiShell.navigate('bitk-calls', { navCtx: 'bitk' });
        await this.loadCallHistory();
      }
      return;
    }

    if (data.action === 'open-missed-call') {
      if (data.convId) {
        await this.loadConversations();
        const validConv = (this.conversations || []).find((c) => c.id === data.convId);
        if (validConv) {
          if (typeof BimiShell !== 'undefined') BimiShell.navigate('bitk-chats', { navCtx: 'bitk', subTab: 'chats' });
          await this.openConversation(validConv.id);
          return;
        }
      }
      if (typeof BimiShell !== 'undefined') BimiShell.navigate('bitk-calls', { navCtx: 'bitk' });
      await this.loadCallHistory();
      return;
    }

    if (data.action === 'open-update') {
      if (typeof BimiShell !== 'undefined') {
        BimiShell.navigate('settings', { navCtx: 'bitk' });
        BimiShell.checkForAppUpdate(true);
      }
    }
  },

  renderPhoneLinkBannerHtml() {
    this.syncMissingPhoneUi();
    return '';
  },

  async saveQuickMobileNumber(inputId) {
    const raw = (document.getElementById(inputId)?.value || '').replace(/[^0-9]/g, '').trim();
    if (raw.length < 7 || raw.length > 15) {
      return showToast(tSite('errInvalidMobileFormat'));
    }
    const { ok, data } = await this.api('/api/btalk/me/update', {
      method: 'POST',
      body: { countryCode: '+91', phone: raw }
    });
    if (!ok) return showToast(data?.error || 'Could not save mobile number');
    if (data?.user) {
      this.user = data.user;
      try { localStorage.setItem('bimi_user_cache', JSON.stringify(this.user)); } catch (_) {}
    }
    this.syncMissingPhoneUi();
    showToast(`✅ ${tSite('toastMobileSavedCallingOn')}`);
    await Promise.all([this.loadContacts(), this.loadConversations(), this.loadCallHistory()]);
  },

  async startDirectNumberCall(mode = 'voice') {
    if (!this.requireMobileForCalling()) return;
    const q = (document.getElementById('btDirectCallInput')?.value || '').trim();
    if (!q || q.length < 2) {
      return showToast(tSite('callDirectPh'));
    }
    const { ok, data } = await this.api('/api/btalk/calls/start-direct', {
      method: 'POST',
      body: { query: q, phone: q, mode, translationEnabled: true }
    });
    if (!ok) {
      if (data?.mobileNumberRequired) this.openAddMobileModal();
      return showToast(data?.error || tSite('toastCallingNeedsMobile'));
    }
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    const title = data.callee?.displayName || data.call.title || q;
    showToast(`📞 ${title} — ${tSite('ringingLbl')}`);
    this.joinCallRoom(data.call.roomCode, mode, data.call.id, true, title, false);
  },

  getAllCallTabContacts() {
    const byKey = new Map();
    // 1. ALL Saved Contacts (including phone-only contacts saved from Chats!)
    for (const sc of this.savedContacts || []) {
      const k = sc.user?.id ? `u:${sc.user.id}` : `sc:${sc.id}`;
      byKey.set(k, {
        savedContactId: sc.id,
        userId: sc.user?.id || null,
        displayName: sc.name || sc.user?.displayName || 'Saved Contact',
        phone: sc.phone || (sc.user?.phone ? `${sc.user.countryCode || ''} ${sc.user.phone}`.trim() : (sc.user?.btalkId || '')),
        avatarDataUrl: sc.user?.avatarDataUrl || '',
        online: Boolean(sc.user?.online)
      });
    }
    // 2. Accepted BTalk Contacts
    for (const c of this.contacts?.accepted || []) {
      const k = `u:${c.user.id}`;
      if (!byKey.has(k)) {
        byKey.set(k, {
          savedContactId: c.user.savedContactId || null,
          userId: c.user.id,
          displayName: c.user.displayName,
          phone: c.user.phone ? `${c.user.countryCode || ''} ${c.user.phone}`.trim() : c.user.btalkId,
          avatarDataUrl: c.user.avatarDataUrl || '',
          online: Boolean(c.user.online)
        });
      }
    }
    // 3. Direct Conversation Contacts (guarantees anything shown in Chats is ALWAYS in Calls!)
    for (const conv of this.conversations || []) {
      if (conv.type !== 'direct') continue;
      if (conv.otherUser?.id) {
        const k = `u:${conv.otherUser.id}`;
        if (!byKey.has(k)) {
          byKey.set(k, {
            savedContactId: conv.savedContactId || null,
            userId: conv.otherUser.id,
            displayName: conv.title || conv.otherUser.displayName,
            phone: conv.otherUser.phone ? `${conv.otherUser.countryCode || ''} ${conv.otherUser.phone}`.trim() : conv.otherUser.btalkId,
            avatarDataUrl: conv.otherUser.avatarDataUrl || '',
            online: Boolean(conv.otherUser.online)
          });
        }
      } else if (conv.savedContactId) {
        const k = `sc:${conv.savedContactId}`;
        if (!byKey.has(k)) {
          byKey.set(k, {
            savedContactId: conv.savedContactId,
            userId: null,
            displayName: conv.title || 'Saved Contact',
            phone: conv.savedPhone || '',
            avatarDataUrl: '',
            online: false
          });
        }
      }
    }
    // 4. ALL Active BTalk Users (NO saving required — 1-tap Audio/Video call just like WhatsApp!)
    for (const s of this.suggestions || []) {
      const k = `u:${s.id}`;
      if (!byKey.has(k)) {
        byKey.set(k, {
          savedContactId: null,
          userId: s.id,
          displayName: s.displayName || 'BTalk User',
          phone: s.phone ? `${s.countryCode || ''} ${s.phone}`.trim() : (s.email || s.btalkId || ''),
          avatarDataUrl: s.avatarDataUrl || '',
          online: Boolean(s.online)
        });
      }
    }
    return Array.from(byKey.values()).sort((a, b) => a.displayName.localeCompare(b.displayName));
  },

  openCallChoiceModal(savedContactId, targetUserId, name, phone, avatarDataUrl = '') {
    if (!this.requireMobileForCalling()) return;
    this._pendingCallChoice = {
      savedContactId: savedContactId || null,
      targetUserId: targetUserId || null,
      name: name || 'Contact',
      phone: phone || ''
    };
    const av = document.getElementById('btCallChoiceAvatar');
    if (av) {
      av.innerHTML = avatarDataUrl
        ? `<img src="${escapeHtml(avatarDataUrl)}" alt="">`
        : escapeHtml(getInitials(name || 'BT'));
    }
    const nm = document.getElementById('btCallChoiceName');
    if (nm) nm.textContent = name || 'Contact';
    const ph = document.getElementById('btCallChoicePhone');
    if (ph) ph.textContent = phone || 'Select Audio or Video Call';
    document.getElementById('btCallChoiceModal')?.classList.remove('hidden');
  },

  async confirmCallChoice(mode = 'voice') {
    const p = this._pendingCallChoice;
    this.closeModal('btCallChoiceModal');
    if (!p) return;
    await this.callSavedContact(p.savedContactId, p.targetUserId, mode, p.name, p.phone);
  },

  async callSavedContact(savedContactId, targetUserId, mode = 'voice', contactName = '', contactPhone = '') {
    if (!this.requireMobileForCalling()) return;
    const { ok, data } = await this.api('/api/btalk/calls/start-direct', {
      method: 'POST',
      body: {
        targetUserId: targetUserId || '',
        savedContactId: savedContactId || '',
        contactName: contactName || '',
        phone: contactPhone || '',
        query: contactPhone || contactName || '',
        mode,
        translationEnabled: true
      }
    });
    if (!ok) {
      return showToast(data?.error || 'কল শুরু করা যায়নি');
    }
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    const title = contactName || data.callee?.displayName || data.call.title || 'BTalk Call';
    if (typeof AppState !== 'undefined') {
      AppState._lastCallMeta = {
        savedContactId: savedContactId || null,
        targetUserId: targetUserId || null,
        phone: contactPhone || '',
        title,
        mode,
        conversationId: data.conversationId || null
      };
    }
    showToast(`📞 ${title}-কে ${mode === 'video' ? 'ভিডিও' : 'অডিও'} কল যাচ্ছে...`);
    this.loadConversations();
    this.joinCallRoom(data.call.roomCode, mode, data.call.id, true, title, false);
  },

  async loadCallHistory() {
    if (!this.token) return;
    this.syncGlobalLangBar();
    const [{ ok, data }] = await Promise.all([
      this.api('/api/btalk/calls/history'),
      (!this.savedContacts || !this.savedContacts.length) ? this.loadContacts() : Promise.resolve()
    ]);
    if (!ok) return;
    this.calls = data.calls || [];
    const el = document.getElementById('btSideCalls');
    if (!el) return;

    const q = (document.getElementById('btChatListSearch')?.value || '').trim().toLowerCase();
    const callContacts = this.getAllCallTabContacts()
      .filter((c) => {
        if (!q) return true;
        return c.displayName.toLowerCase().includes(q) || String(c.phone || '').toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const ra = a.userId ? 0 : 1;
        const rb = b.userId ? 0 : 1;
        if (ra !== rb) return ra - rb;
        return a.displayName.localeCompare(b.displayName);
      });
    this._callTabContacts = callContacts;

    let html = this.renderPhoneLinkBannerHtml('calls') + `
      <div class="bt-direct-dial-bar">
        <input type="text" id="btDirectCallInput" placeholder="নম্বর, নাম বা Email লিখে সরাসরি কল করুন..." onkeydown="if(event.key==='Enter') BTalkApp.startDirectNumberCall('voice')">
        <button type="button" class="bt-big-call-btn audio" onclick="BTalkApp.startDirectNumberCall('voice')" title="Audio Call">📞</button>
        <button type="button" class="bt-big-call-btn video" onclick="BTalkApp.startDirectNumberCall('video')" title="Video Call">📹</button>
      </div>
      <div class="bt-call-top-bar">
        <button type="button" class="bt-call-hero-btn" onclick="BTalkApp.openGroupCallModal([], 'voice')">📞 Group Audio</button>
        <button type="button" class="bt-call-hero-btn primary" onclick="BTalkApp.openGroupCallModal([], 'video')">📹 Group Video</button>
      </div>
    `;

    if (callContacts.length) {
      html += callContacts.map((u, idx) => {
        const isReg = Boolean(u.userId);
        const av = u.avatarDataUrl
          ? `<img src="${escapeHtml(u.avatarDataUrl)}" alt="">`
          : escapeHtml(getInitials(u.displayName));
        const badge = isReg ? '<span class="bt-reg-pill">BTalk</span>' : '';
        const subLine = isReg
          ? (u.online ? '🟢 Online' : (u.phone || 'BTalk Contact'))
          : (u.phone || 'Saved Contact');
        return `
          <div class="bt-clean-call-row">
            <div class="bt-clean-call-left">
              <div class="bt-avatar">
                ${av}
                ${u.online ? '<span class="bt-online-dot"></span>' : ''}
              </div>
              <div style="min-width:0;flex:1;">
                <div class="bt-conv-name">${escapeHtml(u.displayName)}${badge}</div>
                <div class="bt-conv-preview">${escapeHtml(subLine)}</div>
              </div>
            </div>
            <div class="bt-clean-call-btns">
              <button type="button" class="bt-big-call-btn audio" onclick="BTalkApp.callSavedContactByIndex(${idx}, 'voice')" title="Audio Call" aria-label="Audio Call">📞</button>
              <button type="button" class="bt-big-call-btn video" onclick="BTalkApp.callSavedContactByIndex(${idx}, 'video')" title="Video Call" aria-label="Video Call">📹</button>
            </div>
          </div>
        `;
      }).join('');
    } else {
      html += `<div style="padding:18px;font-size:0.84rem;color:var(--muted);text-align:center;">No saved contacts yet. Tap <strong>💬</strong> to save a contact and call anytime.</div>`;
    }

    if (this.calls.length) {
      html += `<div class="bt-section-label" style="padding:10px 14px 4px;">Recent Calls</div>`;
      html += this.calls.slice(0, 15).map((c) => {
        const isVid = String(c.mode || '').includes('video') || c.mode === 'group-meet';
        const ico = isVid ? '📹' : '📞';
        const when = new Date(c.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        const names = (c.participants || []).filter((p) => p.id !== this.user?.id).map((p) => p.displayName).join(', ');
        return `
          <div class="bt-clean-call-row">
            <div class="bt-clean-call-left" onclick="BTalkApp.joinCallRoom('${escapeHtml(c.roomCode)}', '${isVid ? 'video' : 'voice'}', '${escapeHtml(c.id)}', ${c.translationEnabled !== false})">
              <div class="bt-avatar">${ico}</div>
              <div style="min-width:0;flex:1;">
                <div class="bt-conv-name">${escapeHtml(c.title || names || c.roomCode)}</div>
                <div class="bt-conv-preview">${escapeHtml(when)} • ${escapeHtml(c.status)}</div>
              </div>
            </div>
            <button type="button" class="bt-big-call-btn audio" onclick="BTalkApp.joinCallRoom('${escapeHtml(c.roomCode)}', '${isVid ? 'video' : 'voice'}', '${escapeHtml(c.id)}', ${c.translationEnabled !== false})">Join</button>
          </div>
        `;
      }).join('');
    }
    el.innerHTML = html;
  },

  openCallChoiceByIndex(idx) {
    const u = (this._callTabContacts || [])[idx];
    if (!u) return;
    this.openCallChoiceModal(u.savedContactId, u.userId, u.displayName, u.phone, u.avatarDataUrl);
  },

  callSavedContactByIndex(idx, mode = 'voice') {
    const u = (this._callTabContacts || [])[idx];
    if (!u) return;
    this.callSavedContact(u.savedContactId, u.userId, mode, u.displayName, u.phone);
  },

  // ==================== CHAT THREAD & MESSAGING ====================
  async openConversation(convId) {
    this.aiOpen = false;
    this.activeConvId = convId;
    this.clearComposerMode();
    this.clearMessageSelection(true);
    this.closeAttachmentSheet();
    const { ok, data } = await this.api(`/api/btalk/conversations/${encodeURIComponent(convId)}/messages`);
    if (!ok) return showToast(data.error || 'Could not load conversation');
    this.activeConv = data.conversation;
    this.messages = data.messages || [];

    document.getElementById('btChatEmpty')?.classList.add('hidden');
    document.getElementById('btAiChatPanel')?.classList.add('hidden');
    document.getElementById('btChatActive')?.classList.remove('hidden');
    document.getElementById('btWorkspace')?.classList.add('mobile-chat-open');
    document.body.classList.add('bt-in-chat-room');
    document.getElementById('mobileDynNav')?.classList.add('hidden');

    this.updateActiveChatHeader();
    this.syncChatLangBar();
    this.updateComposerState();
    this.renderPasteCopiedBar();
    this.renderMessages();
    this.renderConversationsList();
    this.markConversationRead(convId);
    if (typeof VoiceAI !== 'undefined') {
      VoiceAI.announceStatus(tSite('srOpenedChat', { name: this.activeConv?.title || 'Chat' }));
    }
  },

  syncChatLangBar() {
    const wEl = document.getElementById('btChatWriteLang');
    const rEl = document.getElementById('btChatReadLang');
    const aEl = document.getElementById('btChatAutoTrBtn');
    const asEl = document.getElementById('btChatAssistMini');
    const savedSend = localStorage.getItem('btalk_send_lang') || this.user?.speakLang || 'bn';
    const savedRecv = localStorage.getItem('btalk_recv_lang') || this.user?.listenLang || 'en';
    if (this.user) {
      if (!this.user.speakLang) this.user.speakLang = savedSend;
      if (!this.user.listenLang) this.user.listenLang = savedRecv;
    }
    this.syncGlobalLangBar();
    if (wEl) wEl.value = savedSend;
    if (rEl) rEl.value = savedRecv;
    const vrEl = document.getElementById('btVoiceRecLangSelect');
    if (vrEl) vrEl.value = savedSend;
    if (aEl) {
      aEl.textContent = tSite(this.autoTranslateThread ? 'autoTranslateOn' : 'autoTranslateOff');
      aEl.classList.toggle('active', this.autoTranslateThread);
    }
    const tEl = document.getElementById('btChatTimerSelect');
    if (tEl && this.activeConv) {
      tEl.value = String(this.activeConv.disappearSec || 0);
    }
    const pinBar = document.getElementById('btPinnedMsgBar');
    if (pinBar) {
      if (this.activeConv?.pinnedMessage?.text) {
        pinBar.innerHTML = `<span>📌 <strong>${escapeHtml(tSite('selPin'))}:</strong> ${escapeHtml(this.activeConv.pinnedMessage.text)}</span><button type="button" class="btn btn-ghost btn-xxs" onclick="BTalkApp.pinMessage('')">✕</button>`;
        pinBar.classList.remove('hidden');
      } else {
        pinBar.classList.add('hidden');
      }
    }
    document.getElementById('btChatSummaryBox')?.classList.add('hidden');
    if (asEl && typeof AppState !== 'undefined') {
      asEl.value = AppState.assistMode || 'standard';
    }
    this.renderSmartReplies();
  },

  async setChatDisappearTimer(sec) {
    if (!this.activeConvId) return;
    const disappearSec = Number(sec) || 0;
    const { ok, data } = await this.api('/api/btalk/conversations/timer', {
      method: 'POST',
      body: { conversationId: this.activeConvId, disappearSec }
    });
    if (!ok) return showToast(data.error || 'Could not update disappearing timer');
    if (data.conversation) this.activeConv = data.conversation;
    const lbl = disappearSec === 30 ? '30 seconds' : disappearSec === 300 ? '5 minutes' : disappearSec === 86400 ? '24 hours' : 'OFF';
    showToast(`⏱️ Disappearing messages timer set to ${lbl}`);
  },

  async pinMessage(msgId) {
    if (!this.activeConvId) return;
    const { ok, data } = await this.api('/api/btalk/messages/pin', {
      method: 'POST',
      body: { conversationId: this.activeConvId, messageId: msgId || '' }
    });
    if (!ok) return showToast(data.error || 'Could not pin message');
    if (data.conversation) this.activeConv = data.conversation;
    this.syncChatLangBar();
    showToast(msgId ? '📌 Message pinned to top of chat!' : 'Unpinned message');
  },

  async summarizeActiveChat() {
    if (!this.activeConvId) return;
    const box = document.getElementById('btChatSummaryBox');
    if (box) {
      box.classList.remove('hidden');
      box.innerHTML = '<div class="small-muted">✨ Generating AI summary in your selected language...</div>';
    }
    const targetLang = document.getElementById('btChatReadLang')?.value || this.user?.listenLang || 'en';
    const { ok, data } = await this.api('/api/btalk/conversations/summarize', {
      method: 'POST',
      body: { conversationId: this.activeConvId, targetLang }
    });
    if (!ok || !data.summary) {
      if (box) box.classList.add('hidden');
      return showToast(data?.error || 'Could not summarize chat');
    }
    const s = data.summary;
    if (box) {
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <strong>✨ AI Chat Summary (${escapeHtml(s.targetLang.toUpperCase())})</strong>
          <button type="button" class="btn btn-ghost btn-xxs" onclick="document.getElementById('btChatSummaryBox').classList.add('hidden')">✕</button>
        </div>
        <div style="font-size:0.8rem;">${escapeHtml(s.summary)}</div>
        ${(s.decisions && s.decisions.length) ? `<div style="font-size:0.76rem;margin-top:4px;"><strong>Decisions:</strong> ${s.decisions.map((d) => escapeHtml(d.translated)).join(' · ')}</div>` : ''}
        ${(s.actionItems && s.actionItems.length) ? `<div style="font-size:0.76rem;margin-top:4px;"><strong>Next Steps:</strong> ${s.actionItems.map((a) => escapeHtml(a.translated)).join(' · ')}</div>` : ''}
      `;
    }
    showToast('✨ AI Chat Summary ready!');
  },

  async startScreenShareCall() {
    if (!this.activeConvId) return;
    if (!this.requireMobileForCalling()) return;
    const { ok, data } = await this.api('/api/btalk/calls/start', {
      method: 'POST',
      body: { conversationId: this.activeConvId, mode: 'video', translationEnabled: true }
    });
    if (!ok) return showToast(data.error || 'Could not start screen share call');
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    showToast('🖥️ Starting BTalk Screen Share Video Call...');
    if (typeof launchBMeetDirect === 'function') {
      launchBMeetDirect({
        roomCode: data.call.roomCode,
        audioOnly: false,
        autoScreenShare: true,
        callId: data.call.id,
        translationEnabled: true,
        displayName: this.user?.displayName || 'BTalk User',
        speakLang: this.user?.speakLang || 'bn',
        listenLang: this.user?.listenLang || 'en',
        returnToBTalk: true
      });
    }
  },

  async onChatLangChanged(which = 'both') {
    const speakLang = document.getElementById('btChatWriteLang')?.value || 'bn';
    const listenLang = document.getElementById('btChatReadLang')?.value || 'en';
    try {
      localStorage.setItem('btalk_send_lang', speakLang);
      localStorage.setItem('btalk_recv_lang', listenLang);
    } catch (_) {}
    if (this.user) {
      this.user.speakLang = speakLang;
      this.user.listenLang = listenLang;
      this.user.translationConsent = true;
    }
    if (typeof AppState !== 'undefined') {
      AppState.speakLang = speakLang;
      AppState.listenLang = listenLang;
    }
    const vrEl = document.getElementById('btVoiceRecLangSelect');
    if (vrEl) vrEl.value = speakLang;
    this._voiceRecSpeakLang = speakLang;
    this.autoTranslateThread = true;
    this.syncGlobalLangBar();
    this.syncChatLangBar();
    this.renderSmartReplies();
    await this.api('/api/btalk/me/update', {
      method: 'POST',
      body: { speakLang, listenLang, translationConsent: true }
    });
    // If voice dictation is active, restart it cleanly in the newly chosen Send language!
    if (this._isDictatingText && (which === 'send' || which === 'both')) {
      this.stopVoiceToText();
      setTimeout(() => this.dictateVoiceToText(), 120);
    }
    await this.retranslateActiveChatMessages(which);
    const sName = VOICE_LANGS[speakLang]?.name || speakLang;
    const lName = VOICE_LANGS[listenLang]?.name || listenLang;
    showToast(
      which === 'send'
        ? `🗣️ ${tSite('toastSendLangChanged', { lang: sName })}`
        : which === 'receive'
          ? `🎧 ${tSite('toastRecvLangChanged', { lang: lName })}`
          : `🌐 ${tSite('toastBothLangChanged', { send: sName, recv: lName })}`
    );
  },

  detectQuickTextScript(text) {
    const t = String(text || '');
    if (/[\u0980-\u09FF]/.test(t)) return 'bn';
    if (/[\u0900-\u097F]/.test(t)) return 'hi';
    if (/[\u0C00-\u0C7F]/.test(t)) return 'te';
    if (/[\u0B80-\u0BFF]/.test(t)) return 'ta';
    if (/[\u0A80-\u0AFF]/.test(t)) return 'gu';
    if (/[\u0C80-\u0CFF]/.test(t)) return 'kn';
    if (/[\u0D00-\u0D7F]/.test(t)) return 'ml';
    if (/[\u0A00-\u0A7F]/.test(t)) return 'pa';
    if (/[\u0600-\u06FF]/.test(t)) return 'ar';
    if (/[A-Za-z]/.test(t)) return 'en';
    return 'auto';
  },

  async retranslateActiveChatMessages(which = 'both') {
    if (!this.activeConvId || !this.messages.length) return;
    const myId = this.user?.id;
    const sendTarget = document.getElementById('btChatWriteLang')?.value || this.user?.speakLang || 'bn';
    const recvTarget = document.getElementById('btChatReadLang')?.value || this.user?.listenLang || 'en';
    const recent = this.messages.slice(-15);
    const jobs = [];
    for (const m of recent) {
      if (m.deletedAt || !m.text) continue;
      const isMine = m.senderId === myId;
      if (isMine && (which === 'send' || which === 'both')) {
        delete this.translatedCache[m.id];
        jobs.push(this.translateMessage(m.id, true, sendTarget));
      } else if (!isMine && (which === 'receive' || which === 'both')) {
        delete this.translatedCache[m.id];
        jobs.push(this.translateMessage(m.id, true, recvTarget));
      }
    }
    this.renderMessages();
    if (jobs.length) await Promise.allSettled(jobs);
  },

  getSmartReplyPresets(lang) {
    const presets = {
      bn: [
        'নমস্কার 🙏',
        'হ্যালো, কেমন আছেন?',
        'হ্যাঁ, ঠিক আছে 👍',
        'না, এখন পারব না',
        'আমার কথা কি শোনা যাচ্ছে? 🎙️',
        'আপনাকে পরিষ্কার দেখা যাচ্ছে 📹',
        'একটু নেটওয়ার্ক সমস্যা হচ্ছে 📶',
        'দয়া করে একটু জোরে বলুন 🔊',
        '২ মিনিট অপেক্ষা করুন ⏳',
        '৫ মিনিট পর কল করছি 📞',
        'আমি এখন মিটিংয়ে আছি',
        'আমি রাস্তায় আছি, পরে কথা বলছি',
        'আমি ছবি / ডকুমেন্ট পাঠাচ্ছি 📄',
        'লিংকটা পাঠিয়ে দিন 🔗',
        'ঠিকানা / লোকেশন পাঠান 📍',
        'দাম কত? 💰',
        'কাজটা হয়ে গেছে ✅',
        'খুব ভালো হয়েছে 👏',
        'দুঃখিত, একটু দেরি হয়ে গেল 🙏',
        'বুঝতে পেরেছি, ধন্যবাদ',
        'পরে আবার কথা হবে',
        'শুভ সকাল ☀️',
        'শুভ রাত্রি 🌙',
        'বিদায়, ভালো থাকবেন 👋'
      ],
      hi: [
        'नमस्ते 🙏',
        'हेलो, आप कैसे हैं?',
        'हाँ, बिल्कुल ठीक है 👍',
        'नहीं, अभी नहीं हो पाएगा',
        'क्या मेरी आवाज़ आ रही है? 🎙️',
        'आप बिल्कुल साफ दिख रहे हैं 📹',
        'नेटवर्क थोड़ा कमज़ोर है 📶',
        'कृपया थोड़ा ज़ोर से बोलिए 🔊',
        'कृपया 2 मिनट इंतज़ार करें ⏳',
        'मैं 5 मिनट में कॉल करता हूँ 📞',
        'मैं अभी मीटिंग में हूँ',
        'मैं रास्ते में हूँ, बाद में बात करते हैं',
        'मैं फोटो / डॉक्यूमेंट भेज रहा हूँ 📄',
        'कृपया लिंक भेज दीजिए 🔗',
        'लोकेशन / पता भेज दीजिए 📍',
        'इसकी कीमत क्या है? 💰',
        'काम हो गया है ✅',
        'बहुत बढ़िया 👏',
        'माफ़ कीजिए, थोड़ी देर हो गई 🙏',
        'समझ गया, धन्यवाद',
        'बाद में फिर बात करेंगे',
        'सुप्रभात ☀️',
        'शुभ रात्रि 🌙',
        'अलविदा, अपना ध्यान रखें 👋'
      ],
      en: [
        'Hello 🙏',
        'Hi, how are you?',
        'Yes, sounds good 👍',
        'No, not right now',
        'Can you hear me clearly? 🎙️',
        'I can see you clearly 📹',
        'My network is a bit slow 📶',
        'Please speak a little louder 🔊',
        'Please wait 2 minutes ⏳',
        'Calling you in 5 minutes 📞',
        'I am in a meeting right now',
        'I am on the way, talk soon',
        'Sending the photo / document 📄',
        'Please send the link 🔗',
        'Please share the location 📍',
        'What is the price? 💰',
        'Done, work completed ✅',
        'Great job! 👏',
        'Sorry for the delay 🙏',
        'Got it, thank you!',
        'Let us talk again later',
        'Good morning ☀️',
        'Good night 🌙',
        'Goodbye, take care 👋'
      ],
      te: [
        'నమస్కారం 🙏', 'మీరు ఎలా ఉన్నారు?', 'అవును, సరే 👍', 'లేదు, ఇప్పుడు కుదరదు',
        'నా మాట వినిపిస్తోందా? 🎙️', 'మీరు స్పష్టంగా కనిపిస్తున్నారు 📹', 'నెట్‌వర్క్ కొంచెం స్లోగా ఉంది 📶', 'దయచేసి కొంచెం గట్టిగా చెప్పండి 🔊',
        '2 నిమిషాలు ఆగండి ⏳', '5 నిమిషాల్లో కాల్ చేస్తాను 📞', 'నేను మీటింగ్‌లో ఉన్నాను', 'దారిలో ఉన్నాను, తర్వాత మాట్లాడుతాను',
        'ఫోటో / డాక్యుమెంట్ పంపుతున్నాను 📄', 'లింక్ పంపండి 🔗', 'లొకేషన్ పంపండి 📍', 'ధర ఎంత? 💰',
        'పని పూర్తయింది ✅', 'చాలా బాగుంది 👏', 'ఆలస్యమైనందుకు క్షమించండి 🙏', 'అర్థమైంది, ధన్యవాదాలు',
        'తర్వాత మాట్లాడుదాం', 'శుభోదయం ☀️', 'శుభ రాత్రి 🌙', 'బై, జాగ్రత్త 👋'
      ],
      ta: [
        'வணக்கம் 🙏', 'நலமா இருக்கிறீர்களா?', 'ஆம், சரி 👍', 'இல்லை, இப்போது முடியாது',
        'என் குரல் கேட்கிறதா? 🎙️', 'நீங்கள் தெளிவாக தெரிகிறீர்கள் 📹', 'நெட்வொர்க் சற்று மெதுவாக உள்ளது 📶', 'தயவுசெய்து சற்று சத்தமாக பேசுங்கள் 🔊',
        '2 நிமிடம் காத்திருங்கள் ⏳', '5 நிமிடத்தில் அழைக்கிறேன் 📞', 'நான் மீட்டிங்கில் இருக்கிறேன்', 'வழியில் இருக்கிறேன், பிறகு பேசுகிறேன்',
        'புகைப்படம் / ஆவணம் அனுப்புகிறேன் 📄', 'லிங்க் அனுப்புங்கள் 🔗', 'இருப்பிடத்தை அனுப்புங்கள் 📍', 'விலை என்ன? 💰',
        'வேலை முடிந்தது ✅', 'மிக நன்று 👏', 'தாமதத்திற்கு மன்னிக்கவும் 🙏', 'புரிந்தது, நன்றி',
        'பிறகு பேசலாம்', 'காலை வணக்கம் ☀️', 'இனிய இரவு 🌙', 'பிரியாவிடை, கவனம் 👋'
      ],
      mr: [
        'नमस्कार 🙏', 'कसे आहात?', 'हो, ठीक आहे 👍', 'नाही, आत्ता शक्य नाही',
        'माझा आवाज येतोय का? 🎙️', 'तुम्ही स्पष्ट दिसत आहात 📹', 'नेटवर्क थोडे स्लो आहे 📶', 'कृपया थोडे जोरात बोला 🔊',
        '2 मिनिटे थांबा ⏳', '5 मिनिटांनी कॉल करतो 📞', 'मी सध्या मीटिंगमध्ये आहे', 'मी रस्त्यात आहे, नंतर बोलूया',
        'फोटो / डॉक्युमेंट पाठवतोय 📄', 'लिंक पाठवा 🔗', 'लोकेशन पाठवा 📍', 'किंमत किती आहे? 💰',
        'काम पूर्ण झाले ✅', 'खूप छान 👏', 'उशिराबद्दल क्षमस्व 🙏', 'समजले, धन्यवाद',
        'नंतर पुन्हा बोलूया', 'शुभ सकाळ ☀️', 'शुभ रात्री 🌙', 'काळजी घ्या 👋'
      ],
      gu: [
        'નમસ્તે 🙏', 'કેમ છો?', 'હા, બરાબર છે 👍', 'ના, અત્યારે નહીં',
        'મારો અવાજ સંભળાય છે? 🎙️', 'તમે સ્પષ્ટ દેખાઓ છો 📹', 'નેટવર્ક થોડું ધીમું છે 📶', 'કૃપા કરીને થોડું મોટેથી બોલો 🔊',
        '2 મિનિટ રાહ જુઓ ⏳', '5 મિનિટમાં કોલ કરું છું 📞', 'હું મીટિંગમાં છું', 'હું રસ્તામાં છું, પછી વાત કરું',
        'ફોટો / ડોક્યુમેન્ટ મોકલું છું 📄', 'લિંક મોકલો 🔗', 'લોકેશન મોકલો 📍', 'કિંમત કેટલી છે? 💰',
        'કામ થઈ ગયું ✅', 'ખૂબ સરસ 👏', 'મોડા બદલ માફ કરશો 🙏', 'સમજી ગયો, આભાર',
        'પછી ફરી વાત કરીશું', 'સુપ્રભાત ☀️', 'શુભ રાત્રી 🌙', 'આવજો, કાળજી રાખજો 👋'
      ],
      kn: [
        'ನಮಸ್ಕಾರ 🙏', 'ಹೇಗಿದ್ದೀರಾ?', 'ಹೌದು, ಸರಿ 👍', 'ಇಲ್ಲ, ಈಗ ಆಗುವುದಿಲ್ಲ',
        'ನನ್ನ ಧ್ವನಿ ಕೇಳಿಸುತ್ತಿದೆಯಾ? 🎙️', 'ನೀವು ಸ್ಪಷ್ಟವಾಗಿ ಕಾಣಿಸುತ್ತಿದ್ದೀರಿ 📹', 'ನೆಟ್‌ವರ್ಕ್ ಸ್ವಲ್ಪ ನಿಧಾನವಾಗಿದೆ 📶', 'ದಯವಿಟ್ಟು ಸ್ವಲ್ಪ ಜೋರಾಗಿ ಹೇಳಿ 🔊',
        '2 ನಿಮಿಷ ಕಾಯಿರಿ ⏳', '5 ನಿಮಿಷದಲ್ಲಿ ಕರೆ ಮಾಡುತ್ತೇನೆ 📞', 'ನಾನು ಮೀಟಿಂಗ್‌ನಲ್ಲಿದ್ದೇನೆ', 'ದಾರಿಯಲ್ಲಿದ್ದೇನೆ, ನಂತರ ಮಾತನಾಡುತ್ತೇನೆ',
        'ಫೋಟೋ / ಡಾಕ್ಯುಮೆಂಟ್ ಕಳುಹಿಸುತ್ತಿದ್ದೇನೆ 📄', 'ಲಿಂಕ್ ಕಳುಹಿಸಿ 🔗', 'ಲೊಕೇಶನ್ ಕಳುಹಿಸಿ 📍', 'ಬೆಲೆ ಎಷ್ಟು? 💰',
        'ಕೆಲಸ ಮುಗಿದಿದೆ ✅', 'ತುಂಬಾ ಚೆನ್ನಾಗಿದೆ 👏', 'ತಡವಾದ್ದಕ್ಕೆ ಕ್ಷಮಿಸಿ 🙏', 'ಅರ್ಥವಾಯಿತು, ಧನ್ಯವಾದಗಳು',
        'ನಂತರ ಮತ್ತೆ ಮಾತನಾಡೋಣ', 'ಶುಭೋದಯ ☀️', 'ಶುಭ ರಾತ್ರಿ 🌙', 'ವಿದಾಯ, ಜಾಗ್ರತೆ 👋'
      ],
      ml: [
        'നമസ്കാരം 🙏', 'സുഖമാണോ?', 'ശരി, അങ്ങനെ ആകട്ടെ 👍', 'ഇല്ല, ഇപ്പോൾ പറ്റില്ല',
        'എന്റെ ശബ്ദം കേൾക്കാമോ? 🎙️', 'നിങ്ങളെ വ്യക്തമായി കാണാം 📹', 'നെറ്റ്‌വർക്ക് അല്പം സ്ലോ ആണ് 📶', 'ദയവായി അല്പം ഉച്ചത്തിൽ പറയൂ 🔊',
        '2 മിനിറ്റ് കാത്തിരിക്കൂ ⏳', '5 മിനിറ്റിനുള്ളിൽ വിളിക്കാം 📞', 'ഞാൻ മീറ്റിംഗിലാണ്', 'വഴിയിലാണ്, പിന്നെ സംസാരിക്കാം',
        'ഫോട്ടോ / ഡോക്യുമെന്റ് അയക്കുന്നു 📄', 'ലിങ്ക് അയക്കൂ 🔗', 'ലൊക്കേഷൻ അയക്കൂ 📍', 'വില എത്രയാണ്? 💰',
        'ജോലി പൂർത്തിയായി ✅', 'വളരെ നല്ലത് 👏', 'വൈകിയതിന് ക്ഷമിക്കണം 🙏', 'മനസ്സിലായി, നന്ദി',
        'പിന്നെ സംസാരിക്കാം', 'സുപ്രഭാതം ☀️', 'ശുഭരാത്രി 🌙', 'വിട, ശ്രദ്ധിക്കുക 👋'
      ],
      pa: [
        'ਸਤ ਸ੍ਰੀ ਅਕਾਲ 🙏', 'ਤੁਸੀਂ ਕਿਵੇਂ ਹੋ?', 'ਹਾਂ, ਠੀਕ ਹੈ 👍', 'ਨਹੀਂ, ਹੁਣੇ ਨਹੀਂ',
        'ਕੀ ਮੇਰੀ ਆਵਾਜ਼ ਸੁਣਾਈ ਦੇ ਰਹੀ ਹੈ? 🎙️', 'ਤੁਸੀਂ ਸਾਫ਼ ਦਿਖਾਈ ਦੇ ਰਹੇ ਹੋ 📹', 'ਨੈੱਟਵਰਕ ਥੋੜ੍ਹਾ ਹੌਲੀ ਹੈ 📶', 'ਕਿਰਪਾ ਕਰਕੇ ਥੋੜ੍ਹਾ ਉੱਚੀ ਬੋਲੋ 🔊',
        '2 ਮਿੰਟ ਇੰਤਜ਼ਾਰ ਕਰੋ ⏳', '5 ਮਿੰਟ ਵਿੱਚ ਕਾਲ ਕਰਦਾ ਹਾਂ 📞', 'ਮੈਂ ਮੀਟਿੰਗ ਵਿੱਚ ਹਾਂ', 'ਮੈਂ ਰਸਤੇ ਵਿੱਚ ਹਾਂ, ਬਾਅਦ ਵਿੱਚ ਗੱਲ ਕਰਦਾ ਹਾਂ',
        'ਫੋਟੋ / ਡਾਕੂਮੈਂਟ ਭੇਜ ਰਿਹਾ ਹਾਂ 📄', 'ਲਿੰਕ ਭੇਜੋ 🔗', 'ਲੋਕੇਸ਼ਨ ਭੇਜੋ 📍', 'ਕੀਮਤ ਕਿੰਨੀ ਹੈ? 💰',
        'ਕੰਮ ਹੋ ਗਿਆ ✅', 'ਬਹੁਤ ਵਧੀਆ 👏', 'ਦੇਰੀ ਲਈ ਮਾਫ਼ ਕਰਨਾ 🙏', 'ਸਮਝ ਗਿਆ, ਧੰਨਵਾਦ',
        'ਬਾਅਦ ਵਿੱਚ ਗੱਲ ਕਰਦੇ ਹਾਂ', 'ਸ਼ੁਭ ਸਵੇਰ ☀️', 'ਸ਼ੁਭ ਰਾਤ 🌙', 'ਅਲਵਿਦਾ, ਖਿਆਲ ਰੱਖੋ 👋'
      ],
      ur: [
        'السلام علیکم 🙏', 'آپ کیسے ہیں؟', 'جی بالکل ٹھیک ہے 👍', 'نہیں، ابھی نہیں',
        'کیا میری آواز آ رہی ہے؟ 🎙️', 'آپ بالکل صاف نظر آ رہے ہیں 📹', 'نیٹ ورک تھوڑا سست ہے 📶', 'براہ کرم تھوڑا اونچا بولیں 🔊',
        '2 منٹ انتظار کریں ⏳', '5 منٹ میں کال کرتا ہوں 📞', 'میں میٹنگ میں ہوں', 'راستے میں ہوں، بعد میں بات کرتے ہیں',
        'تصویر / دستاویز بھیج رہا ہوں 📄', 'لنک بھیج دیں 🔗', 'لوکیشن بھیجیں 📍', 'قیمت کیا ہے؟ 💰',
        'کام مکمل ہو گیا ✅', 'بہت خوب 👏', 'تاخیر کے لیے معذرت 🙏', 'سمجھ گیا، شکریہ',
        'بعد میں بات ہوگی', 'صبح بخیر ☀️', 'شب بخیر 🌙', 'خدا حافظ، خیال رکھیں 👋'
      ],
      es: [
        'Hola 🙏', '¿Cómo estás?', 'Sí, perfecto 👍', 'No, ahora no puedo',
        '¿Me escuchas bien? 🎙️', 'Te veo muy claro 📹', 'Mi señal está lenta 📶', 'Por favor habla más fuerte 🔊',
        'Espera 2 minutos ⏳', 'Te llamo en 5 minutos 📞', 'Estoy en una reunión', 'Voy en camino, hablamos luego',
        'Enviando foto / documento 📄', 'Envía el enlace 🔗', 'Comparte la ubicación 📍', '¿Cuál es el precio? 💰',
        'Listo, terminado ✅', '¡Excelente! 👏', 'Perdón por la demora 🙏', 'Entendido, gracias',
        'Hablamos después', 'Buenos días ☀️', 'Buenas noches 🌙', 'Adiós, cuídate 👋'
      ],
      fr: [
        'Bonjour 🙏', 'Comment allez-vous ?', 'Oui, très bien 👍', 'Non, pas maintenant',
        'Vous m’entendez bien ? 🎙️', 'Je vous vois clairement 📹', 'Ma connexion est lente 📶', 'Parlez un peu plus fort svp 🔊',
        'Attendez 2 minutes ⏳', 'Je vous rappelle dans 5 min 📞', 'Je suis en réunion', 'Je suis en route, à tout à l’heure',
        'J’envoie la photo / document 📄', 'Envoyez le lien svp 🔗', 'Partagez l’adresse 📍', 'Quel est le prix ? 💰',
        'C’est fait ✅', 'Très bien ! 👏', 'Désolé pour le retard 🙏', 'Compris, merci',
        'On se reparle plus tard', 'Bonne journée ☀️', 'Bonne nuit 🌙', 'Au revoir, prenez soin 👋'
      ],
      ar: [
        'مرحباً 🙏', 'كيف حالك؟', 'نعم، حسناً 👍', 'لا، ليس الآن',
        'هل تسمعني بوضوح؟ 🎙️', 'أراك بوضوح 📹', 'الشبكة بطيئة قليلاً 📶', 'ارفع صوتك قليلاً من فضلك 🔊',
        'انتظر دقيقتين ⏳', 'سأتصل بك خلال 5 دقائق 📞', 'أنا في اجتماع الآن', 'أنا في الطريق، نتحدث لاحقاً',
        'أرسل الصورة / المستند 📄', 'أرسل الرابط من فضلك 🔗', 'شارك الموقع 📍', 'كم السعر؟ 💰',
        'تم إنجاز العمل ✅', 'رائع جداً 👏', 'آسف على التأخير 🙏', 'فهمت، شكراً لك',
        'نتحدث لاحقاً', 'صباح الخير ☀️', 'تصبح على خير 🌙', 'مع السلامة 👋'
      ]
    };
    return presets[lang] || presets.en;
  },

  openAutoMessagesModal(targetMode = 'btalk') {
    this._autoMsgTargetMode = targetMode || 'btalk';
    const lang = targetMode === 'btalk'
      ? (document.getElementById('btChatWriteLang')?.value || this.user?.speakLang || 'bn')
      : (document.getElementById('callSubLangSelect')?.value || (typeof AppState !== 'undefined' ? AppState.speakLang : null) || this.user?.speakLang || 'bn');
    const sel = document.getElementById('btAutoMsgLangSelect');
    if (sel) sel.value = lang;
    this.renderAutoMessagesModalList(lang);
    document.getElementById('btAutoMsgsModal')?.classList.remove('hidden');
  },

  async onAutoMsgLangChanged(lang) {
    if (this._autoMsgTargetMode === 'call-chat' || this._autoMsgTargetMode === 'call-speak') {
      if (typeof onCallMsgLangChanged === 'function') onCallMsgLangChanged(lang, true);
      this.renderAutoMessagesModalList(lang);
      return;
    }
    const cw = document.getElementById('btChatWriteLang');
    const gs = document.getElementById('btGlobalSpeakLang');
    if (cw) cw.value = lang;
    if (gs) gs.value = lang;
    if (this.user) {
      this.user.speakLang = lang;
      this.user.translationConsent = true;
    }
    this.renderAutoMessagesModalList(lang);
    await this.api('/api/btalk/me/update', { method: 'POST', body: { speakLang: lang, translationConsent: true } });
  },

  renderAutoMessagesModalList(lang) {
    const list = document.getElementById('btAutoMsgsList');
    if (!list) return;
    const items = this.getSmartReplyPresets(lang);
    list.innerHTML = items.map((txt, idx) =>
      `<button type="button" class="bt-auto-msg-btn" onclick="BTalkApp.sendSmartReply(${idx})">${escapeHtml(txt)} <span>➤</span></button>`
    ).join('');
  },

  toggleSmartRepliesBar() {
    this.openAutoMessagesModal('btalk');
  },

  renderSmartReplies() {
    // Keep inline strip hidden so Automatic Messages live cleanly inside ➕ -> ⚡ Automatic Messages
    const row = document.getElementById('btSmartReplyRow');
    if (row) {
      row.classList.add('hidden');
      row.innerHTML = '';
    }
    const lang = document.getElementById('btChatWriteLang')?.value || this.user?.speakLang || 'bn';
    this.renderAutoMessagesModalList(lang);
  },

  async sendSmartReply(idx) {
    const mode = this._autoMsgTargetMode || 'btalk';
    const lang = document.getElementById('btAutoMsgLangSelect')?.value || document.getElementById('btChatWriteLang')?.value || this.user?.speakLang || 'bn';
    const text = this.getSmartReplyPresets(lang)[idx];
    if (!text) return;
    this.closeModal('btAutoMsgsModal');

    if (mode === 'call-chat') {
      if (typeof onCallMsgLangChanged === 'function') onCallMsgLangChanged(lang, true);
      if (typeof sendChatMsg === 'function') sendChatMsg(text);
      return;
    }
    if (mode === 'call-speak') {
      if (typeof onCallMsgLangChanged === 'function') onCallMsgLangChanged(lang, true);
      if (typeof sendManualVoicePhrase === 'function') sendManualVoicePhrase(text);
      return;
    }

    if (!this.activeConvId) return;
    const { ok, data } = await this.api('/api/btalk/messages/send', {
      method: 'POST',
      body: { conversationId: this.activeConvId, kind: 'text', text, lang }
    });
    if (!ok) showToast(data?.error || 'Could not send message');
  },

  closeMobileChat() {
    this.aiOpen = false;
    this.clearMessageSelection(true);
    document.getElementById('btWorkspace')?.classList.remove('mobile-chat-open');
    document.body.classList.remove('bt-in-chat-room');
    if (typeof BimiShell !== 'undefined') BimiShell.renderMobileBottomNav();
    this.renderConversationsList();
  },

  // ==================== WHATSAPP-STYLE MULTILINGUAL BTalk AI CHAT ====================
  async openBTalkAiChat() {
    if (!this.user) {
      showToast('Please sign in to BTalk first to chat with BTalk AI.');
      return;
    }
    this.closeAllMenus();
    this.aiOpen = true;
    this.activeConvId = null;
    this.aiLang = localStorage.getItem('btalk_ai_lang') || this.user.listenLang || this.user.speakLang || 'bn';

    document.getElementById('btChatEmpty')?.classList.add('hidden');
    document.getElementById('btChatActive')?.classList.add('hidden');
    document.getElementById('btAiChatPanel')?.classList.remove('hidden');
    document.getElementById('btWorkspace')?.classList.add('mobile-chat-open');
    document.body.classList.add('bt-in-chat-room');
    document.getElementById('mobileDynNav')?.classList.add('hidden');
    this.renderConversationsList();

    const { ok, data } = await this.api('/api/btalk/ai/history');
    if (ok) {
      this.aiMessages = data.messages || [];
    }
    // Only show the language chooser card when chat is fresh/empty; keep screen spacious when chatting!
    document.getElementById('btAiLangChooser')?.classList.toggle('hidden', this.aiMessages.length > 0);
    this.chooseAiLanguage(this.aiLang, true);
    this.renderAiMessages();
    setTimeout(() => document.getElementById('btAiInput')?.focus(), 80);
  },

  chooseAiLanguage(lang, silent = false) {
    this.aiLang = lang || 'bn';
    try { localStorage.setItem('btalk_ai_lang', this.aiLang); } catch (_) {}
    const sel = document.getElementById('btAiLangSelect');
    if (sel) sel.value = this.aiLang;
    document.querySelectorAll('#btAiLangChips .bt-ai-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.ailang === this.aiLang);
    });
    const langLabels = { bn: 'বাংলা', hi: 'हिन्दी', en: 'English', te: 'తెలుగు', ta: 'தமிழ்', mr: 'मराठी' };
    const sub = document.getElementById('btAiStatusSub');
    if (sub) sub.textContent = langLabels[this.aiLang] || this.aiLang;
    const inp = document.getElementById('btAiInput');
    if (inp) inp.placeholder = `Ask BTalk AI (${langLabels[this.aiLang] || this.aiLang})...`;
    // Collapse chooser cleanly after explicit user choice so chat space stays uncluttered
    if (!silent) {
      document.getElementById('btAiLangChooser')?.classList.add('hidden');
      showToast(`✨ BTalk AI: ${langLabels[this.aiLang] || this.aiLang}`);
    }
    this.renderAiPromptChips();
  },

  renderAiPromptChips() {
    const row = document.getElementById('btAiPromptChips');
    if (!row) return;
    if (this.aiMessages && this.aiMessages.length > 0) {
      row.classList.add('hidden');
      row.innerHTML = '';
      return;
    }
    row.classList.remove('hidden');
    const prompts = {
      bn: ['নমস্কার!', '250 * 18 কত?', 'মেসেজ লিখে দাও'],
      hi: ['नमस्ते!', '250 * 18 कितना?', 'मैसेज लिखो'],
      en: ['Hello!', '250 * 18 = ?', 'Write a message'],
      te: ['నమస్కారం!', 'మెసేజ్ రాయండి'],
      ta: ['வணக்கம்!', 'செய்தி எழுதுங்கள்'],
      mr: ['नमस्कार!', 'मेसेज लिहा']
    };
    const items = prompts[this.aiLang] || prompts.en;
    this._aiQuickPrompts = items;
    row.innerHTML = items.map((p, idx) =>
      `<button type="button" class="assist-phrase-chip" onclick="BTalkApp.sendAiMessage(BTalkApp._aiQuickPrompts[${idx}])">${escapeHtml(p)}</button>`
    ).join('');
  },

  renderAiMessages() {
    const feed = document.getElementById('btAiMessagesFeed');
    if (!feed) return;
    if (!this.aiMessages.length && !this._aiThinking) {
      feed.innerHTML = `<div style="text-align:center;color:var(--muted);font-size:0.84rem;margin:auto;padding:24px 16px;">
        ✨ Ask <strong>BTalk AI</strong> anything by typing below or tapping <strong>🎙️</strong>
      </div>`;
      return;
    }
    let html = this.aiMessages.map((m, idx) => {
      const mine = m.role === 'user';
      const time = m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      return `
        <div class="bt-msg-row ${mine ? 'mine' : ''}">
          <div class="bt-msg-bubble">
            <div style="white-space:pre-line;">${escapeHtml(m.text)}</div>
            <div class="bt-msg-meta"><span>${escapeHtml(time)}</span></div>
          </div>
          ${!mine ? `
            <div class="bt-msg-actions">
              <button class="bt-msg-act-btn" onclick="BTalkApp.speakAiMessage(${idx})">🔊</button>
              <button class="bt-msg-act-btn" onclick="BTalkApp.copyAiMessage(${idx})">📋</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    if (this._aiThinking) {
      html += `
        <div class="bt-msg-row">
          <div class="bt-msg-bubble" style="opacity:0.8;">
            <div>✨ BTalk AI is typing...</div>
          </div>
        </div>
      `;
    }
    feed.innerHTML = html;
    requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
  },

  async sendAiMessage(customText = null) {
    const inp = document.getElementById('btAiInput');
    const text = (customText !== null ? String(customText) : (inp?.value || '')).trim();
    if (!text) return;
    if (customText === null && inp) inp.value = '';

    // Hide chooser & chips immediately so user sees the answer cleanly even with mobile keyboard open
    document.getElementById('btAiLangChooser')?.classList.add('hidden');
    document.getElementById('btAiPromptChips')?.classList.add('hidden');

    // Optimistic user bubble + live typing bubble
    this.aiMessages.push({ role: 'user', lang: this.aiLang, text, createdAt: new Date().toISOString() });
    this._aiThinking = true;
    this.renderAiMessages();

    const { ok, data } = await this.api('/api/btalk/ai/chat', {
      method: 'POST',
      body: { text, lang: this.aiLang }
    });
    this._aiThinking = false;
    if (!ok) {
      const errText = data?.error || 'Could not reach BTalk AI. Please check your connection and try again.';
      this.aiMessages.push({ role: 'assistant', lang: this.aiLang, text: `⚠️ ${errText}`, createdAt: new Date().toISOString() });
      this.renderAiMessages();
      return;
    }
    this.aiMessages.pop();
    if (data.userMessage) this.aiMessages.push(data.userMessage);
    if (data.aiMessage) this.aiMessages.push(data.aiMessage);
    this.renderAiMessages();

    if (typeof AppState !== 'undefined' && AppState.assistMode === 'voice-assist' && data.aiMessage && typeof VoiceAI !== 'undefined') {
      VoiceAI.speakTranslated(data.aiMessage.text, this.aiLang, null, true);
    }
  },

  dictateAiPrompt() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return showToast('🎙️ Voice input requires Chrome / Edge / BTalk Android app.');
    const bcp = (typeof VOICE_LANGS !== 'undefined' && VOICE_LANGS[this.aiLang]?.bcp47) || 'bn-IN';
    const btn = document.getElementById('btAiVoiceBtn');
    const rec = new SR();
    rec.lang = bcp;
    rec.interimResults = false;
    btn?.classList.add('recording');
    rec.onresult = (ev) => {
      const spoken = (ev.results?.[0]?.[0]?.transcript || '').trim();
      if (spoken) this.sendAiMessage(spoken);
    };
    rec.onend = () => btn?.classList.remove('recording');
    try {
      rec.start();
      showToast(`🎙️ Listening (${bcp})... Ask BTalk AI now!`);
    } catch (_) {
      btn?.classList.remove('recording');
    }
  },

  speakAiMessage(idx) {
    const m = this.aiMessages[idx];
    if (!m?.text || typeof VoiceAI === 'undefined') return;
    VoiceAI.speakTranslated(m.text, m.lang || this.aiLang || 'bn', null, true);
  },

  copyAiMessage(idx) {
    const m = this.aiMessages[idx];
    if (!m?.text) return;
    if (typeof copyTextFallback === 'function') copyTextFallback(m.text);
    showToast('📋 AI answer copied!');
  },

  async clearAiChat() {
    if (!confirm('Clear your BTalk AI conversation history?')) return;
    await this.api('/api/btalk/ai/history', { method: 'DELETE' });
    this.aiMessages = [];
    this.renderAiMessages();
    showToast('🗑️ BTalk AI chat cleared');
  },

  updateActiveChatHeader() {
    if (!this.activeConv) return;
    const av = document.getElementById('btActiveAvatar');
    const title = document.getElementById('btActiveTitle');
    const sub = document.getElementById('btActiveSub');
    if (av) {
      if (this.activeConv.type === 'direct' && this.activeConv.otherUser?.avatarDataUrl) {
        av.innerHTML = `<img src="${escapeHtml(this.activeConv.otherUser.avatarDataUrl)}" alt="">`;
      } else {
        av.textContent = getInitials(this.activeConv.title);
      }
      av.classList.toggle('group', this.activeConv.type === 'group');
    }
    if (title) title.textContent = this.activeConv.title;

    const typMap = this.typingUsers.get(this.activeConv.id);
    if (typMap && typMap.size > 0) {
      const names = Array.from(typMap.values()).map((v) => v.name).join(', ');
      if (sub) sub.textContent = `${names} is typing...`;
      return;
    }
    if (sub) {
      if (this.activeConv.type === 'direct' && this.activeConv.otherUser) {
        sub.textContent = this.activeConv.otherUser.online
          ? '🟢 Online'
          : (this.activeConv.otherUser.phone ? `${this.activeConv.otherUser.countryCode || ''} ${this.activeConv.otherUser.phone}`.trim() : this.activeConv.otherUser.btalkId);
      } else if (this.activeConv.type === 'direct') {
        sub.textContent = this.activeConv.phone || this.activeConv.savedPhone || 'BTalk';
      } else {
        sub.textContent = this.activeConv.subtitle || 'Group Conversation';
      }
    }
    // Never show distracting "not saved / not registered" warning banners inside chat!
    const soloBanner = document.getElementById('btSoloContactBanner');
    if (soloBanner) {
      soloBanner.classList.add('hidden');
      soloBanner.innerHTML = '';
    }
  },

  async markConversationRead(convId) {
    await this.api('/api/btalk/messages/read', { method: 'POST', body: { conversationId: convId } });
    const conv = this.conversations.find((c) => c.id === convId);
    if (conv) conv.unreadCount = 0;
    this.updateUnreadBadge();
  },

  renderMessages() {
    const feed = document.getElementById('btMessagesFeed');
    if (!feed) return;
    if (!this.messages.length) {
      feed.innerHTML = `<div style="text-align:center;color:var(--muted);font-size:0.84rem;margin:auto;padding:18px;">${escapeHtml(tSite('noMessagesYet'))}</div>`;
      return;
    }
    const myId = this.user?.id;
    const isDeafMode = (typeof AppState !== 'undefined' && AppState.assistMode === 'text-assist') || this.getAssistPrefs().visualAlerts;
    feed.innerHTML = this.messages.map((m) => {
      const mine = m.senderId === myId;
      const isDeleted = Boolean(m.deletedAt);
      const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const readTicks = mine ? (m.readBy && m.readBy.length > 1 ? '✓✓' : '✓') : '';
      const serverTr = (m.translatedText && m.translatedLang && m.translatedText.trim() !== String(m.text || '').trim())
        ? { text: m.translatedText, target: m.translatedLang }
        : null;
      const tr = this.translatedCache[m.id] || serverTr;
      const showingOriginalOnly = this._showOriginalIds.has(m.id);
      const isTranslating = this._translatingIds.has(m.id);

      let bodyHtml = '';
      if (isDeleted) {
        bodyHtml = `<em style="opacity:0.75;">${escapeHtml(tSite('deletedMsgLbl'))}</em>`;
      } else {
        if (m.forwardedFrom) {
          bodyHtml += `<div class="bt-msg-fwd">↪ ${escapeHtml(tSite('forwardedFrom', { name: m.forwardedFrom }))}</div>`;
        }
        if (m.replyPreview) {
          bodyHtml += `<div class="bt-msg-reply-box"><strong>${escapeHtml(m.replyPreview.senderName)}</strong>: ${escapeHtml(m.replyPreview.text)}</div>`;
        }
        if (m.text && m.kind !== 'meet-invite') {
          const origText = m.originalText || m.text;
          bodyHtml += `<div class="bt-msg-original-txt" style="white-space:pre-line;">${this.formatMessageTextWithLinks(origText)}</div>`;
          const dlInfo = this.detectAppDownloadLink(origText);
          if (dlInfo) {
            bodyHtml += `
              <div class="bt-app-dl-card">
                <div class="bt-app-dl-head">💬 BTalk Android App</div>
                <div class="bt-app-dl-sub">Tap Download to install or Share</div>
                <div class="bt-app-dl-actions">
                  <a href="${escapeHtml(dlInfo.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-teal btn-xs" onclick="event.stopPropagation()">⬇️ Download BTalk</a>
                  <button type="button" class="btn btn-outline btn-xs" onclick="event.stopPropagation();BTalkApp.openAppDownloadShareModal('btalk')">📲 ${escapeHtml(tSite('shareBtn'))}</button>
                </div>
              </div>
            `;
          }
        }
        if (m.kind === 'voice' || (m.kind === 'audio' && m.attachment?.dataUrl)) {
          const defaultListenLang = this._voiceMsgListenLangs?.[m.id]
            || (mine
              ? (document.getElementById('btChatWriteLang')?.value || m.lang || 'bn')
              : (document.getElementById('btChatReadLang')?.value || this.user?.listenLang || 'en'));
          const langOpts = Object.entries(typeof VOICE_LANGS !== 'undefined' ? VOICE_LANGS : { bn: { name: 'বাংলা' }, hi: { name: 'हिन्दी' }, en: { name: 'English' } })
            .map(([code, info]) => `<option value="${code}" ${code === defaultListenLang ? 'selected' : ''}>🔊 ${escapeHtml(info.name)}</option>`)
            .join('');
          const hasText = Boolean(m.text && m.text !== 'Voice Note');
          bodyHtml += `
            <div class="bt-voice-tr-card" onclick="event.stopPropagation()">
              <div class="bt-voice-inline-row">
                ${hasText ? `
                  <button type="button" class="bt-voice-play-mini" onclick="event.stopPropagation();BTalkApp.playTranslatedVoiceMessage('${m.id}')" title="${escapeHtml(tSite('listenAction'))}" aria-label="${escapeHtml(tSite('listenAction'))}">▶</button>
                ` : ''}
                ${m.attachment?.dataUrl ? `<audio controls src="${m.attachment.dataUrl}" class="bt-voice-audio-el"></audio>` : ''}
              </div>
              ${isDeafMode && hasText ? `<div class="bt-deaf-transcript">📝 ${escapeHtml(m.text)}</div>` : ''}
              <div class="bt-voice-lang-row">
                <select class="bt-voice-msg-lang-dd" onclick="event.stopPropagation()" onchange="event.stopPropagation();BTalkApp.onVoiceMsgListenLangChange('${m.id}', this.value)" aria-label="${escapeHtml(tSite('listenAction'))}">
                  ${langOpts}
                </select>
              </div>
            </div>
          `;
        } else if (m.kind === 'video' && m.attachment?.dataUrl) {
          bodyHtml += `
            <div class="bt-att-video-wrap" onclick="event.stopPropagation()">
              <video controls playsinline src="${m.attachment.dataUrl}" class="bt-att-video"></video>
              <button type="button" class="bt-vid-expand-btn" onclick="event.stopPropagation();BTalkApp.openVideoLightbox('${m.id}')">⛶</button>
            </div>
          `;
        } else if (m.kind === 'image' && m.attachment?.dataUrl) {
          bodyHtml += `<img src="${m.attachment.dataUrl}" alt="${escapeHtml(m.attachment.name)}" class="bt-att-img">`;
        } else if (m.kind === 'file' && m.attachment?.dataUrl) {
          bodyHtml += `<a href="${m.attachment.dataUrl}" download="${escapeHtml(m.attachment.name)}" class="bt-att-file">📄 ${escapeHtml(m.attachment.name)}</a>`;
        }
        if (m.kind === 'meet-invite') {
          const isVid = m.meetMeta?.mode === 'video' || m.meetMeta?.mode === 'group-video';
          bodyHtml = `<div class="bt-simple-call-log">${isVid ? `📹 ${escapeHtml(tSite('missedVideoCallLbl'))}` : `📞 ${escapeHtml(tSite('missedCallLbl'))}`}</div>`;
        }
        // Translation block + Original/Translated toggle & inline Translate chip
        if (m.text && m.kind !== 'meet-invite') {
          if (tr && !showingOriginalOnly) {
            const langLabel = VOICE_LANGS[tr.target]?.name || tr.target.toUpperCase();
            bodyHtml += `
              <div class="bt-msg-translated">
                <div class="bt-msg-tr-head">
                  <span>🌐 <strong>${escapeHtml(tSite('translatedBadge', { lang: langLabel }))}</strong></span>
                  <div class="bt-msg-tr-btns">
                    <button type="button" class="bt-msg-mini-chip" onclick="event.stopPropagation();BTalkApp.speakMessageAloud('${m.id}')" aria-label="${escapeHtml(tSite('listenAction'))}">🔊</button>
                    <button type="button" class="bt-msg-mini-chip" onclick="event.stopPropagation();BTalkApp.toggleMessageOriginal('${m.id}')">${escapeHtml(tSite('showOriginalAction'))}</button>
                  </div>
                </div>
                <div class="bt-msg-tr-body">${escapeHtml(tr.text)}</div>
              </div>
            `;
          } else if (tr && showingOriginalOnly) {
            bodyHtml += `
              <div class="bt-msg-inline-bar">
                <button type="button" class="bt-msg-mini-chip" onclick="event.stopPropagation();BTalkApp.toggleMessageOriginal('${m.id}')">🌐 ${escapeHtml(tSite('showTranslationAction'))}</button>
                <button type="button" class="bt-msg-mini-chip" onclick="event.stopPropagation();BTalkApp.speakMessageAloud('${m.id}')" aria-label="${escapeHtml(tSite('listenAction'))}">🔊 ${escapeHtml(tSite('listenAction'))}</button>
              </div>
            `;
          } else if (!mine) {
            bodyHtml += `
              <div class="bt-msg-inline-bar">
                <button type="button" class="bt-msg-mini-chip" onclick="event.stopPropagation();BTalkApp.translateMessage('${m.id}', false)" ${isTranslating ? 'disabled' : ''}>🌐 ${escapeHtml(isTranslating ? tSite('translatingLbl') : tSite('translateAction'))}</button>
                <button type="button" class="bt-msg-mini-chip" onclick="event.stopPropagation();BTalkApp.speakMessageAloud('${m.id}')" aria-label="${escapeHtml(tSite('listenAction'))}">🔊</button>
              </div>
            `;
          }
        }
        if (m.scamWarning?.flagged) {
          bodyHtml += `<div class="bt-scam-alert">🛡️ <strong>Alert:</strong> ${escapeHtml(m.scamWarning.reason)}</div>`;
        }
        if (m.expiresAt) {
          bodyHtml += `<div style="font-size:0.66rem;opacity:0.75;margin-top:3px;">⏱️ Disappearing message</div>`;
        }
      }

      const isSelected = !isDeleted && this.selectedMsgIds.has(m.id);
      return `
        <div class="bt-msg-row ${mine ? 'mine' : ''} ${isSelected ? 'selected' : ''}" data-msgid="${m.id}" ${!isDeleted ? `onclick="BTalkApp.onMessageRowClick('${m.id}', event)"` : ''}>
          ${!isDeleted ? `<button type="button" class="bt-row-sel-dot ${isSelected ? 'checked' : ''}" onclick="event.stopPropagation();BTalkApp.toggleMessageSelection('${m.id}')" aria-label="Select Message">${isSelected ? '✓' : ''}</button>` : ''}
          <div class="bt-msg-bubble ${isSelected ? 'selected' : ''}" ${!isDeleted ? `onclick="BTalkApp.onMessageBubbleClick('${m.id}', event)"` : ''}>
            ${isSelected ? '<span class="bt-msg-sel-badge" aria-label="Selected">✓</span>' : ''}
            ${!mine && this.activeConv?.type === 'group' ? `<div class="bt-msg-sender">${escapeHtml(m.senderName)}</div>` : ''}
            ${bodyHtml}
            <div class="bt-msg-meta">
              ${m.editedAt ? `<span>${escapeHtml(tSite('editedLbl'))}</span>` : ''}
              <span>${escapeHtml(time)}</span>
              <span>${readTicks}</span>
            </div>
          </div>
          ${!isDeleted ? `<button type="button" class="bt-msg-opt-pill" onclick="BTalkApp.openMsgOptionsMenu('${m.id}', event)" aria-label="${escapeHtml(tSite('msgOptTitle'))}">▾</button>` : ''}
        </div>
      `;
    }).join('');
    feed.scrollTop = feed.scrollHeight;
    this.updateSelectionBar();

    if (this.autoTranslateThread) {
      const target = document.getElementById('btChatReadLang')?.value || this.user?.listenLang || 'en';
      this.messages.slice(-15).forEach((m) => {
        if (!m.deletedAt && m.text && m.kind !== 'meet-invite' && m.senderId !== myId && !this.translatedCache[m.id] && !this._translatingIds.has(m.id)) {
          const detected = this.detectQuickTextScript(m.text);
          if (detected !== target) {
            this.translateMessage(m.id, true, target);
          }
        }
      });
    }
  },

  toggleMessageOriginal(msgId) {
    if (this._showOriginalIds.has(msgId)) this._showOriginalIds.delete(msgId);
    else this._showOriginalIds.add(msgId);
    this.renderMessages();
  },

  onMessageRowClick(msgId, ev) {
    if (ev && ev.target && ev.target.closest('button, a, audio, video, input, select, .bt-msg-bubble')) return;
    if (this.selectedMsgIds.size > 0) this.toggleMessageSelection(msgId);
  },

  onMessageBubbleClick(msgId, ev) {
    if (ev && ev.target && ev.target.closest('button, a, audio, video, input, select')) return;
    this.toggleMessageSelection(msgId);
  },

  toggleMessageSelection(msgId) {
    const m = this.messages.find((x) => x.id === msgId && !x.deletedAt);
    if (!m) return;
    if (this.selectedMsgIds.has(msgId)) this.selectedMsgIds.delete(msgId);
    else this.selectedMsgIds.add(msgId);

    const row = document.querySelector(`.bt-msg-row[data-msgid="${CSS.escape(msgId)}"]`);
    if (row) {
      const sel = this.selectedMsgIds.has(msgId);
      row.classList.toggle('selected', sel);
      const dot = row.querySelector('.bt-row-sel-dot');
      if (dot) {
        dot.classList.toggle('checked', sel);
        dot.textContent = sel ? '✓' : '';
      }
      const bubble = row.querySelector('.bt-msg-bubble');
      if (bubble) {
        bubble.classList.toggle('selected', sel);
        let badge = bubble.querySelector('.bt-msg-sel-badge');
        if (sel && !badge) {
          badge = document.createElement('span');
          badge.className = 'bt-msg-sel-badge';
          badge.setAttribute('aria-label', 'Selected');
          badge.textContent = '✓';
          bubble.prepend(badge);
        } else if (!sel && badge) {
          badge.remove();
        }
      }
    }
    this.updateSelectionBar();
  },

  toggleSelectAllMessages() {
    const selectable = this.messages.filter((m) => !m.deletedAt);
    if (!selectable.length) return;
    const allSelected = selectable.every((m) => this.selectedMsgIds.has(m.id));
    this.selectedMsgIds.clear();
    if (!allSelected) {
      selectable.forEach((m) => this.selectedMsgIds.add(m.id));
    }
    this.renderMessages();
    if (!allSelected) {
      showToast(`☑️ Selected all ${selectable.length} messages`);
    }
  },

  clearMessageSelection(silent = false) {
    this.selectedMsgIds.clear();
    if (!silent) {
      document.querySelectorAll('.bt-msg-row.selected').forEach((r) => {
        r.classList.remove('selected');
        const dot = r.querySelector('.bt-row-sel-dot');
        if (dot) {
          dot.classList.remove('checked');
          dot.textContent = '';
        }
        r.querySelector('.bt-msg-bubble')?.classList.remove('selected');
        r.querySelector('.bt-msg-sel-badge')?.remove();
      });
    }
    this.updateSelectionBar();
  },

  updateSelectionBar() {
    const count = this.selectedMsgIds.size;
    const selBar = document.getElementById('btChatSelectBar');
    const normHead = document.getElementById('btChatNormalHeader');
    const countEl = document.getElementById('btSelectCountText');
    const feed = document.getElementById('btMessagesFeed');
    const allBtn = document.getElementById('btSelectAllBtn');
    const totalSelectable = this.messages.filter((m) => !m.deletedAt).length;
    if (selBar) selBar.classList.toggle('hidden', count === 0);
    if (normHead) normHead.classList.toggle('hidden', count > 0);
    if (countEl) countEl.textContent = `${count} selected`;
    if (feed) feed.classList.toggle('has-selection-mode', count > 0);
    if (allBtn) {
      allBtn.classList.toggle('active', totalSelectable > 0 && count === totalSelectable);
    }
  },

  openMsgOptionsMenu(msgId, ev) {
    if (ev) ev.stopPropagation();
    const m = this.messages.find((x) => x.id === msgId);
    if (!m || m.deletedAt) return;
    const mine = m.senderId === this.user?.id;
    const isSel = this.selectedMsgIds.has(m.id);
    const prev = document.getElementById('btMsgOptionsPreview');
    if (prev) prev.textContent = m.text || `[${m.kind}]`;
    const list = document.getElementById('btMsgOptionsList');
    if (!list) return;
    const rows = [
      { ico: '☑️', lbl: isSel ? 'Unselect Message' : 'Select Multiple (একসাথে অনেকগুলো)', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.toggleMessageSelection('${m.id}')` },
      { ico: '↪️', lbl: 'Share / Forward (শেয়ার)', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.openForwardModal('${m.id}')` },
      { ico: '📋', lbl: 'Copy (কপি)', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.copyMessageText('${m.id}')` },
      { ico: '↩️', lbl: 'Reply', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.setReplyTo('${m.id}')` },
      m.text ? { ico: '🔊', lbl: 'Listen', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.speakMessageAloud('${m.id}')` } : null,
      m.text ? { ico: '🌐', lbl: 'Translate', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.translateMessage('${m.id}')` } : null,
      { ico: '📌', lbl: 'Pin Message', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.pinMessage('${m.id}')` },
      (mine && m.kind === 'text') ? { ico: '✏️', lbl: 'Edit', fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.startEditMessage('${m.id}')` } : null,
      { ico: '🗑️', lbl: 'Delete (৩টি অপশন)', danger: true, fn: `BTalkApp.closeModal('btMsgOptionsModal');BTalkApp.openDeleteOptionsModal('${m.id}')` }
    ].filter(Boolean);
    list.innerHTML = rows.map((r) =>
      `<button type="button" class="${r.danger ? 'danger' : ''}" onclick="${r.fn}"><span>${r.ico}</span><span>${r.lbl}</span></button>`
    ).join('');
    document.getElementById('btMsgOptionsModal')?.classList.remove('hidden');
  },

  onTypingInput() {
    if (!this.activeConvId) return;
    const now = Date.now();
    if (now - this.typingSentAt > 2000) {
      this.typingSentAt = now;
      this.api('/api/btalk/typing', { method: 'POST', body: { conversationId: this.activeConvId, typing: true } });
    }
  },

  setReplyTo(msgId) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m) return;
    this.editingMsg = null;
    this.replyToMsg = m;
    document.getElementById('btReplyBanner')?.classList.remove('hidden');
    document.getElementById('btReplyBannerText').textContent = `Replying to ${m.senderName}: ${(m.text || m.kind).slice(0, 60)}`;
    document.getElementById('btMsgInput')?.focus();
  },

  startEditMessage(msgId) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m) return;
    this.replyToMsg = null;
    this.editingMsg = m;
    document.getElementById('btReplyBanner')?.classList.remove('hidden');
    document.getElementById('btReplyBannerText').textContent = `Editing message`;
    const inp = document.getElementById('btMsgInput');
    if (inp) {
      inp.value = m.text;
      inp.focus();
    }
  },

  clearComposerMode() {
    this.replyToMsg = null;
    this.editingMsg = null;
    document.getElementById('btReplyBanner')?.classList.add('hidden');
  },

  toggleAttachmentSheet(ev) {
    if (ev) ev.stopPropagation();
    this._attachSheetOpen = !this._attachSheetOpen;
    if (this._attachSheetOpen) {
      document.getElementById('btMsgInput')?.blur();
    }
    this.updateComposerState();
  },

  closeAttachmentSheet() {
    if (!this._attachSheetOpen) return;
    this._attachSheetOpen = false;
    this.updateComposerState();
  },

  updateComposerState() {
    const wrap = document.getElementById('btComposerWrap');
    const row = document.getElementById('btComposerRow');
    const inp = document.getElementById('btMsgInput');
    const hasText = Boolean((inp?.value || '').trim().length > 0);
    const sendBtn = document.getElementById('btSendMsgBtn');
    const micBtn = document.getElementById('btVoiceNoteBtn');
    const recBar = document.getElementById('btVoiceRecBar');
    const dicBar = document.getElementById('btDictateBar');
    const attSheet = document.getElementById('btAttachSheet');

    let state = 'idle';
    if (this.isRecordingVoice) state = 'recording';
    else if (this._attachSheetOpen) state = 'attach';
    else if (this._isDictatingText) state = 'dictating';
    else if (hasText) state = 'typing';

    if (wrap) wrap.setAttribute('data-composer-state', state);

    // State D (Voice Recording): HIDE normal composer row & keyboard; SHOW dedicated recording bar (Delete Left · Timer+Lang Center · Send Right)
    if (row) row.classList.toggle('hidden', state === 'recording');
    if (recBar) recBar.classList.toggle('hidden', state !== 'recording');
    if (dicBar) dicBar.classList.toggle('hidden', state !== 'dictating');
    if (attSheet) attSheet.classList.toggle('hidden', state !== 'attach');

    // State A (Idle) vs State B (Typing): Send arrow ONLY visible when text exists!
    if (sendBtn) sendBtn.classList.toggle('hidden', !hasText);
    if (micBtn) micBtn.classList.toggle('hidden', hasText);
  },

  updateComposerSendState() {
    this.updateComposerState();
  },

  onComposerPrimarySend() {
    if (this.isRecordingVoice) {
      this.finishAndSendVoiceNote();
      return;
    }
    this.sendMessage();
  },

  async sendMessage() {
    const inp = document.getElementById('btMsgInput');
    const text = inp?.value.trim();
    if (!text || !this.activeConvId) return;

    if (this._isDictatingText) this.stopVoiceToText();
    this.closeAttachmentSheet();

    if (this.editingMsg) {
      const { ok, data } = await this.api('/api/btalk/messages/edit', {
        method: 'POST',
        body: { messageId: this.editingMsg.id, text }
      });
      if (!ok) return showToast(data.error || 'Edit failed');
      inp.value = '';
      this.clearComposerMode();
      this.updateComposerState();
      return;
    }

    inp.value = '';
    this.updateComposerState();
    const speakLang = document.getElementById('btChatWriteLang')?.value || localStorage.getItem('btalk_send_lang') || this.user?.speakLang || 'bn';
    const originalText = text;
    let translatedText = null;
    let translatedLang = null;
    const detected = this.detectQuickTextScript(originalText);
    const needsTranslate = this.autoTranslateThread && (detected !== speakLang);
    const replyToId = this.replyToMsg?.id || null;
    this.clearComposerMode();

    // Instant Optimistic UI render — ALWAYS preserves original text, never silently replaces it!
    const tempId = 'tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const tempMsg = {
      id: tempId,
      _optimistic: true,
      conversationId: this.activeConvId,
      senderId: this.user?.id || 'me',
      senderName: this.user?.displayName || 'You',
      kind: 'text',
      text: originalText,
      originalText,
      translatedText: null,
      translatedLang: null,
      lang: speakLang,
      readBy: [this.user?.id || 'me'],
      createdAt: new Date().toISOString()
    };
    this.messages.push(tempMsg);
    this.renderMessages();

    // Real outgoing translation workflow (preserves originalText + attaches clearly labeled translation!)
    if (needsTranslate) {
      try {
        const trRes = await Promise.race([
          this.api('/api/btalk/translate', {
            method: 'POST',
            body: { text: originalText, source: 'auto', target: speakLang, feature: 'btalk-send', grantConsent: true }
          }),
          new Promise((r) => setTimeout(() => r({ ok: false }), 2500))
        ]);
        if (trRes?.ok && trRes.data?.translated && trRes.data.translated.trim() !== originalText.trim()) {
          translatedText = trRes.data.translated.trim();
          translatedLang = speakLang;
          tempMsg.translatedText = translatedText;
          tempMsg.translatedLang = translatedLang;
          this.translatedCache[tempId] = { text: translatedText, target: translatedLang };
          this.renderMessages();
          if (this.user) this.user.translationConsent = true;
        }
      } catch (_) {}
    }

    const payload = {
      conversationId: this.activeConvId,
      kind: 'text',
      text: originalText,
      originalText,
      translatedText,
      translatedLang,
      lang: speakLang,
      replyToId
    };
    let { ok, status, data } = await this.api('/api/btalk/messages/send', { method: 'POST', body: payload });
    if (!ok && status === 404 && (this.activeConv?.otherUser?.id || this.activeConv?.savedContactId)) {
      const re = await this.api('/api/btalk/conversations/saved-direct', {
        method: 'POST',
        body: { savedContactId: this.activeConv.savedContactId || '', targetUserId: this.activeConv.otherUser?.id || '' }
      });
      if (re.ok && re.data?.conversation?.id) {
        this.activeConvId = re.data.conversation.id;
        this.activeConv = re.data.conversation;
        payload.conversationId = this.activeConvId;
        const retry = await this.api('/api/btalk/messages/send', { method: 'POST', body: payload });
        ok = retry.ok; status = retry.status; data = retry.data;
      }
    }
    if (!ok) {
      this.messages = this.messages.filter((m) => m.id !== tempId);
      this.renderMessages();
      showToast(data?.error || tSite('toastMsgSendFailed'));
      return;
    }
    if (data?.message) {
      if (translatedText && translatedLang) {
        data.message.originalText = data.message.originalText || originalText;
        data.message.translatedText = data.message.translatedText || translatedText;
        data.message.translatedLang = data.message.translatedLang || translatedLang;
        this.translatedCache[data.message.id] = { text: translatedText, target: translatedLang };
      }
      delete this.translatedCache[tempId];
      const idx = this.messages.findIndex((m) => m.id === tempId);
      if (idx >= 0) {
        this.messages[idx] = data.message;
        this.renderMessages();
      }
    }
  },

  openDeleteOptionsModal(msgId = null) {
    if (!this.activeConvId) return;
    const myId = this.user?.id;
    let targetMsgs = [];
    if (msgId) {
      const m = this.messages.find((x) => x.id === msgId && !x.deletedAt);
      if (m) targetMsgs = [m];
    } else if (this.selectedMsgIds.size > 0) {
      targetMsgs = this.messages.filter((m) => !m.deletedAt && this.selectedMsgIds.has(m.id));
    } else {
      const latest = [...this.messages].reverse().find((m) => !m.deletedAt && m.senderId === myId)
        || [...this.messages].reverse().find((m) => !m.deletedAt)
        || null;
      if (latest) targetMsgs = [latest];
    }
    this._deleteTargetMsgIds = targetMsgs.map((m) => m.id);
    this._deleteTargetMsgId = this._deleteTargetMsgIds[0] || null;

    const sub = document.getElementById('btDeleteTargetSub');
    if (sub) {
      if (targetMsgs.length > 1) {
        sub.textContent = `${targetMsgs.length} messages selected — choose how to delete:`;
      } else if (targetMsgs.length === 1) {
        sub.textContent = `Selected: "${(targetMsgs[0].text || `[${targetMsgs[0].kind}]`).slice(0, 60)}"`;
      } else {
        sub.textContent = 'No individual message selected — you can clear all messages in this chat.';
      }
    }
    const hasAnyMine = targetMsgs.some((m) => m.senderId === myId);
    const delEveryBtn = document.getElementById('btDelEveryoneBtn');
    const delMeBtn = document.getElementById('btDelForMeBtn');
    if (delEveryBtn) delEveryBtn.classList.toggle('hidden', !hasAnyMine);
    if (delMeBtn) delMeBtn.classList.toggle('hidden', targetMsgs.length === 0);
    document.getElementById('btDeleteOptionsModal')?.classList.remove('hidden');
  },

  async executeDeleteChoice(mode) {
    this.closeModal('btDeleteOptionsModal');
    if (!this.activeConvId) return;
    if (mode === 'all') {
      const { ok, data } = await this.api('/api/btalk/conversations/clear', {
        method: 'POST',
        body: { conversationId: this.activeConvId, scope: 'everyone' }
      });
      if (!ok) return showToast(data?.error || 'Could not clear chat');
      this.messages = [];
      this.clearMessageSelection(true);
      this.renderMessages();
      this.loadConversations();
      showToast('🧹 All messages deleted from this chat!');
      return;
    }
    const ids = Array.isArray(this._deleteTargetMsgIds) && this._deleteTargetMsgIds.length
      ? this._deleteTargetMsgIds
      : (this._deleteTargetMsgId ? [this._deleteTargetMsgId] : []);
    if (!ids.length) return showToast('No message to delete.');
    await this.deleteMessagesBatch(ids, mode === 'me' ? 'me' : 'everyone');
  },

  async deleteMessagesBatch(msgIds, scope = 'everyone') {
    const ids = Array.isArray(msgIds) ? msgIds.filter(Boolean) : [msgIds].filter(Boolean);
    if (!ids.length) return;
    const { ok, data } = await this.api('/api/btalk/messages/delete', {
      method: 'POST',
      body: ids.length === 1 ? { messageId: ids[0], scope } : { messageIds: ids, scope }
    });
    if (!ok) return showToast(data?.error || 'Could not delete message');
    this.clearMessageSelection(true);
    if (scope === 'me') {
      const idSet = new Set(ids);
      this.messages = this.messages.filter((m) => !idSet.has(m.id));
      this.renderMessages();
      this.loadConversations();
      showToast(ids.length > 1 ? `👤 Deleted ${ids.length} messages for you` : '👤 Deleted for you');
    } else {
      const hiddenSet = new Set(data?.hiddenForMeIds || []);
      if (hiddenSet.size) {
        this.messages = this.messages.filter((m) => !hiddenSet.has(m.id));
      }
      this.renderMessages();
      this.loadConversations();
      showToast(ids.length > 1 ? `🗑️ Deleted ${ids.length} messages` : '🗑️ Deleted for everyone');
    }
  },

  async deleteMessage(msgId, scope = 'everyone') {
    return this.deleteMessagesBatch([msgId], scope);
  },

  readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Could not read file'));
      reader.readAsDataURL(file);
    });
  },

  compressImageFile(file, maxDim = 900, quality = 0.68) {
    return new Promise((resolve) => {
      if (!file) return resolve(null);
      const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name || '');
      if (isGif) {
        return this.readFileAsDataUrl(file).then(resolve).catch(() => resolve(null));
      }
      const reader = new FileReader();
      reader.onload = () => {
        const rawUrl = String(reader.result || '');
        const img = new Image();
        img.onload = () => {
          // Iteratively compress until comfortably under 260KB base64 so Android photos NEVER stall or fail!
          const steps = [
            { dim: maxDim, q: quality },
            { dim: 720, q: 0.56 },
            { dim: 520, q: 0.46 }
          ];
          let out = rawUrl;
          for (const st of steps) {
            let w = img.width || 640;
            let h = img.height || 640;
            if (w > st.dim || h > st.dim) {
              if (w >= h) { h = Math.max(1, Math.round((h * st.dim) / w)); w = st.dim; }
              else { w = Math.max(1, Math.round((w * st.dim) / h)); h = st.dim; }
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            try {
              out = canvas.toDataURL('image/jpeg', st.q);
            } catch (_) {
              break;
            }
            if (out.length <= 260000) break;
          }
          resolve(out);
        };
        img.onerror = () => resolve(rawUrl || null);
        img.src = rawUrl;
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  },

  async handleFileSelected(e, explicitKind = 'auto') {
    const files = Array.from(e.target.files || []).slice(0, 20);
    e.target.value = '';
    if (!files.length) return;
    if (!this.activeConvId) {
      return showToast('আগে কোনো চ্যাট খুলুন, তারপর ছবি পাঠান।');
    }

    let sent = 0;
    let skipped = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const fname = String(file.name || 'photo.jpg');
      const ftype = String(file.type || '').toLowerCase();
      let kind = explicitKind;
      if (!kind || kind === 'auto') {
        if (ftype.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(fname)) kind = 'image';
        else if (ftype.startsWith('video/') || /\.(mp4|mov|webm|mkv|3gp)$/i.test(fname)) kind = 'video';
        else if (ftype.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac)$/i.test(fname)) kind = 'audio';
        else kind = 'file';
      }
      if (kind !== 'image' && file.size > 5.5 * 1024 * 1024) {
        skipped += 1;
        showToast('ফাইলটি ৫.৫ MB-এর বেশি — ছোট ভিডিও বা ফাইল সিলেক্ট করুন।');
        continue;
      }
      showToast(files.length === 1
        ? (kind === 'image' ? '🖼️ ছবি পাঠানো হচ্ছে...' : kind === 'video' ? '🎬 ভিডিও পাঠানো হচ্ছে...' : '📎 ফাইল পাঠানো হচ্ছে...')
        : `পাঠানো হচ্ছে ${i + 1} / ${files.length}...`);
      try {
        const dataUrl = kind === 'image'
          ? await this.compressImageFile(file)
          : await this.readFileAsDataUrl(file);
        if (!dataUrl || dataUrl.length > 7.5 * 1024 * 1024) {
          skipped += 1;
          if (files.length === 1) showToast('ছবি/ভিডিওটি অনেক বড় (৫.৫ MB লিমিট) — ছোট ফাইল দিন।');
          continue;
        }
        const mime = kind === 'image' && dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : (file.type || 'image/jpeg');
        const tempId = 'tmp_img_' + Date.now() + '_' + i;
        const tempMsg = {
          id: tempId,
          _optimistic: true,
          conversationId: this.activeConvId,
          senderId: this.user?.id || 'me',
          senderName: this.user?.displayName || 'You',
          kind,
          text: (kind === 'image' || kind === 'video') ? '' : fname,
          attachment: { name: fname, mime, size: Math.round((dataUrl.length * 3) / 4), dataUrl },
          readBy: [this.user?.id || 'me'],
          createdAt: new Date().toISOString()
        };
        this.messages.push(tempMsg);
        this.renderMessages();

        const { ok, data } = await this.api('/api/btalk/messages/send', {
          method: 'POST',
          body: {
            conversationId: this.activeConvId,
            kind,
            text: (kind === 'image' || kind === 'video') ? '' : fname,
            attachment: { name: fname, mime, size: Math.round((dataUrl.length * 3) / 4), dataUrl }
          }
        });
        if (ok && data?.message) {
          sent += 1;
          const idx = this.messages.findIndex((m) => m.id === tempId);
          if (idx >= 0) {
            this.messages[idx] = data.message;
          } else if (!this.messages.some((m) => m.id === data.message.id)) {
            this.messages.push(data.message);
          }
          this.renderMessages();
          this.loadConversations();
        } else {
          this.messages = this.messages.filter((m) => m.id !== tempId);
          this.renderMessages();
          showToast(data?.error || 'ছবি পাঠানো যায়নি — ইন্টারনেট চেক করুন।');
        }
      } catch (err) {
        showToast('ছবি পড়তে বা পাঠাতে সমস্যা হয়েছে — আবার চেষ্টা করুন।');
      }
    }

    if (files.length > 1) {
      showToast(`✅ ${sent}টি ফাইল পাঠানো হয়েছে${skipped ? ` (${skipped}টি বাদ গেছে)` : ''}`);
    }
  },

  openVideoLightbox(msgId) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m?.attachment?.dataUrl) return;
    const box = document.getElementById('btVideoLightbox');
    const vid = document.getElementById('btVideoLightboxPlayer');
    if (!box || !vid) return;
    this._lbZoomFill = false;
    this._lbLandscape = false;
    box.classList.remove('hidden', 'lb-zoom-fill', 'lb-landscape');
    vid.src = m.attachment.dataUrl;
    vid.play().catch(() => {});
  },

  closeVideoLightbox() {
    const box = document.getElementById('btVideoLightbox');
    const vid = document.getElementById('btVideoLightboxPlayer');
    if (vid) {
      try { vid.pause(); } catch (_) {}
      vid.src = '';
    }
    if (box) box.classList.add('hidden');
    this._lbLandscape = false;
    try { window.BMeetNativeVoice?.setScreenOrientation?.('auto'); } catch (_) {}
    try { screen.orientation?.unlock?.(); } catch (_) {}
  },

  toggleLightboxZoom() {
    this._lbZoomFill = !this._lbZoomFill;
    document.getElementById('btVideoLightbox')?.classList.toggle('lb-zoom-fill', this._lbZoomFill);
    showToast(this._lbZoomFill ? '⛶ জুম চালু' : '🖼️ স্বাভাবিক সাইজ');
  },

  toggleLightboxRotate() {
    this._lbLandscape = !this._lbLandscape;
    document.getElementById('btVideoLightbox')?.classList.toggle('lb-landscape', this._lbLandscape);
    try { window.BMeetNativeVoice?.setScreenOrientation?.(this._lbLandscape ? 'landscape' : 'portrait'); } catch (_) {}
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        if (this._lbLandscape) screen.orientation.lock('landscape').catch(() => {});
        else screen.orientation.unlock?.();
      }
    } catch (_) {}
    showToast(this._lbLandscape ? '⟳ চওড়া স্ক্রিন (Landscape)' : '⟳ স্বাভাবিক স্ক্রিন');
  },

  onVoiceMsgListenLangChange(msgId, lang) {
    this._voiceMsgListenLangs = this._voiceMsgListenLangs || {};
    this._voiceMsgListenLangs[msgId] = lang;
    this.playTranslatedVoiceMessage(msgId, lang);
  },

  onVoiceRecLangChanged(lang) {
    if (!lang) return;
    this._voiceRecSpeakLang = lang;
    const cw = document.getElementById('btChatWriteLang');
    if (cw) cw.value = lang;
    if (this.user) this.user.speakLang = lang;
    // If live transcript helper is active during voice recording, switch its language cleanly
    if (this._voiceNoteSttActive && typeof VoiceAI !== 'undefined') {
      try {
        VoiceAI.stopRecognition();
        this._startVoiceNoteTranscriptHelper(lang);
      } catch (_) {}
    }
  },

  _startVoiceNoteTranscriptHelper(lang) {
    this._voiceNoteTranscriptParts = this._voiceNoteTranscriptParts || [];
    this._voiceNoteSttActive = false;
    // Only run browser SpeechRecognition alongside MediaRecorder on non-Android desktop/web
    // (On Android, running native SpeechRecognizer simultaneously with getUserMedia causes mic contention!)
    const isAndroid = /Android/i.test(navigator.userAgent || '');
    const SR = !isAndroid && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SR) return;
    try {
      const rec = new SR();
      rec.lang = (typeof VOICE_LANGS !== 'undefined' && VOICE_LANGS[lang]?.bcp47) || 'bn-IN';
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i]?.[0]?.transcript?.trim();
          if (t && ev.results[i].isFinal) this._voiceNoteTranscriptParts.push(t);
        }
      };
      rec.onerror = () => {};
      rec.start();
      this._voiceNoteSttRec = rec;
      this._voiceNoteSttActive = true;
    } catch (_) {}
  },

  _stopVoiceNoteTranscriptHelper() {
    this._voiceNoteSttActive = false;
    if (this._voiceNoteSttRec) {
      try { this._voiceNoteSttRec.stop(); } catch (_) {}
      this._voiceNoteSttRec = null;
    }
  },

  async playTranslatedVoiceMessage(msgId, explicitLang = null) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m) return;
    const mine = m.senderId === this.user?.id;
    const targetLang = explicitLang
      || this._voiceMsgListenLangs?.[m.id]
      || (mine
        ? (document.getElementById('btChatWriteLang')?.value || m.lang || 'bn')
        : (document.getElementById('btChatReadLang')?.value || this.user?.listenLang || 'en'));
    if (!m.text || m.text === 'Voice Note') {
      const row = document.querySelector(`.bt-msg-row[data-msgid="${CSS.escape(msgId)}"] audio`);
      if (row) {
        row.play().catch(() => {});
      }
      showToast('🔊 এই ভয়েস নোটে অডিও চালানো হচ্ছে (অনুবাদের জন্য 🎤 ভয়েস-টু-টেক্সট ব্যবহার করুন)');
      return;
    }
    let textToSpeak = this.translatedCache[m.id]?.target === targetLang
      ? this.translatedCache[m.id].text
      : m.text;
    const detected = this.detectQuickTextScript(textToSpeak);
    if (detected !== targetLang) {
      showToast(`🌐 ${(VOICE_LANGS[targetLang]?.name || targetLang)} ভাষায় শোনানো হচ্ছে...`);
      const trRes = await this.api('/api/btalk/translate', {
        method: 'POST',
        body: { text: m.text, source: 'auto', target: targetLang, feature: 'btalk-voice-play', grantConsent: true }
      });
      if (trRes.ok && trRes.data?.translated) {
        textToSpeak = trRes.data.translated;
        this.translatedCache[m.id] = { text: textToSpeak, target: targetLang };
        this.renderMessages();
      }
    }
    if (typeof VoiceAI !== 'undefined') {
      VoiceAI.speakTranslated(textToSpeak, targetLang, null, true);
    }
  },

  async finishAndSendVoiceNote() {
    if (!this.isRecordingVoice) return;
    this._cancelVoiceFlag = false;
    this._stopVoiceNoteTranscriptHelper();
    if (this._smartVoiceMode) {
      if (typeof VoiceAI !== 'undefined') VoiceAI.stopRecognition();
      this._smartVoiceMode = false;
    }
    if (this.voiceRecorder && this.voiceRecorder.state !== 'inactive') {
      try { this.voiceRecorder.stop(); } catch (_) {}
    }
    this.stopVoiceRecUi();
  },

  cancelVoiceNoteRecording() {
    if (!this.isRecordingVoice) return;
    this._cancelVoiceFlag = true;
    this._stopVoiceNoteTranscriptHelper();
    this._smartVoiceMode = false;
    if (this.voiceRecorder && this.voiceRecorder.state !== 'inactive') {
      try { this.voiceRecorder.stop(); } catch (_) {}
    }
    this.stopVoiceRecUi();
    showToast(`🗑️ ${tSite('toastVoiceDiscarded')}`);
  },

  stopVoiceRecUi() {
    this.isRecordingVoice = false;
    if (this._voiceRecInterval) {
      clearInterval(this._voiceRecInterval);
      this._voiceRecInterval = null;
    }
    document.getElementById('btVoiceNoteBtn')?.classList.remove('recording');
    this.updateComposerState();
  },

  async toggleVoiceNoteRecording() {
    if (!this.activeConvId) return showToast('আগে কোনো চ্যাট খুলুন।');
    const btn = document.getElementById('btVoiceNoteBtn');
    if (this.isRecordingVoice) {
      this.finishAndSendVoiceNote();
      return;
    }

    // Request native Android Microphone permission cleanly BEFORE getUserMedia so recording NEVER fails silently!
    try {
      if (typeof waitForNativeCallPermissions === 'function') {
        await waitForNativeCallPermissions(false);
      }
    } catch (_) {}

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      this.voiceChunks = [];
      this._cancelVoiceFlag = false;
      this._voiceRecStartedAt = Date.now();

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      let chosenMime = '';
      if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
        chosenMime = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      }
      const mrOpts = chosenMime ? { mimeType: chosenMime, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 };
      let mr;
      try {
        mr = new MediaRecorder(stream, mrOpts);
      } catch (_) {
        mr = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      }
      this.voiceRecorder = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.voiceChunks.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (this._cancelVoiceFlag) return;
        const mime = mr.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(this.voiceChunks, { type: mime });
        if (!blob.size || blob.size < 200) {
          return showToast('🎙️ ভয়েস খুব ছোট ছিল — একটু ধরে কথা বলুন, তারপর ➤ চাপুন।');
        }
        if (blob.size > 4.5 * 1024 * 1024) {
          return showToast('ভয়েস রেকর্ডিং অনেক বড় (>4.5 MB)।');
        }
        const durationSec = Math.max(1, Math.round((Date.now() - (this._voiceRecStartedAt || Date.now())) / 1000));
        const ext = mime.includes('mp4') ? 'm4a' : (mime.includes('ogg') ? 'ogg' : 'webm');
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = String(reader.result || '');
          if (!dataUrl) return;
          const capturedText = (this._voiceNoteTranscriptParts || []).join(' ').trim();
          this._voiceNoteTranscriptParts = [];
          const chosenLang = this._voiceRecSpeakLang || document.getElementById('btVoiceRecLangSelect')?.value || document.getElementById('btChatWriteLang')?.value || this.user?.speakLang || 'bn';
          const tempId = 'tmp_vn_' + Date.now();
          const tempMsg = {
            id: tempId,
            _optimistic: true,
            conversationId: this.activeConvId,
            senderId: this.user?.id || 'me',
            senderName: this.user?.displayName || 'You',
            kind: 'voice',
            text: capturedText,
            lang: chosenLang,
            attachment: { name: `voice-note.${ext}`, mime, size: blob.size, durationSec, dataUrl },
            readBy: [this.user?.id || 'me'],
            createdAt: new Date().toISOString()
          };
          this.messages.push(tempMsg);
          this.renderMessages();

          let reqBody = {
            conversationId: this.activeConvId,
            kind: 'voice',
            text: capturedText,
            lang: chosenLang,
            attachment: { name: `voice-note.${ext}`, mime, size: blob.size, durationSec, dataUrl }
          };
          let { ok, status, data } = await this.api('/api/btalk/messages/send', { method: 'POST', body: reqBody });
          if (!ok && status === 404 && (this.activeConv?.otherUser?.id || this.activeConv?.savedContactId)) {
            const re = await this.api('/api/btalk/conversations/saved-direct', {
              method: 'POST',
              body: { savedContactId: this.activeConv.savedContactId || '', targetUserId: this.activeConv.otherUser?.id || '' }
            });
            if (re.ok && re.data?.conversation?.id) {
              this.activeConvId = re.data.conversation.id;
              this.activeConv = re.data.conversation;
              reqBody.conversationId = this.activeConvId;
              const retry = await this.api('/api/btalk/messages/send', { method: 'POST', body: reqBody });
              ok = retry.ok; status = retry.status; data = retry.data;
            }
          }
          if (ok && data?.message) {
            const idx = this.messages.findIndex((m) => m.id === tempId);
            if (idx >= 0) this.messages[idx] = data.message;
            this.renderMessages();
            this.loadConversations();
            showToast('🎙️ ভয়েস রেকর্ডিং পাঠানো হয়েছে!');
          } else {
            this.messages = this.messages.filter((m) => m.id !== tempId);
            this.renderMessages();
            showToast(data?.error || 'ভয়েস রেকর্ডিং পাঠানো যায়নি — ইন্টারনেট চেক করুন।');
          }
        };
        reader.readAsDataURL(blob);
      };
      mr.start(250);
      this.isRecordingVoice = true;
      this.closeAttachmentSheet();
      if (this._isDictatingText) this.stopVoiceToText();
      document.getElementById('btMsgInput')?.blur();
      btn?.classList.add('recording');
      const recTimer = document.getElementById('btVoiceRecTimer');
      const recLangSel = document.getElementById('btVoiceRecLangSelect');
      const activeSpeakLang = document.getElementById('btChatWriteLang')?.value || localStorage.getItem('btalk_send_lang') || this.user?.speakLang || 'bn';
      this._voiceRecSpeakLang = activeSpeakLang;
      if (recLangSel) recLangSel.value = activeSpeakLang;
      this._voiceNoteTranscriptParts = [];
      this._startVoiceNoteTranscriptHelper(activeSpeakLang);
      let sec = 0;
      if (recTimer) recTimer.textContent = '0:00';
      this._voiceRecInterval = setInterval(() => {
        sec += 1;
        const m = Math.floor(sec / 60);
        const s = String(sec % 60).padStart(2, '0');
        if (recTimer) recTimer.textContent = `${m}:${s}`;
      }, 1000);
      this.updateComposerState();
    } catch (err) {
      showToast(`🎙️ ${tSite('errMicPermission')}`);
    }
  },

  stopVoiceToText() {
    this._isDictatingText = false;
    document.getElementById('btVoiceToTextBtn')?.classList.remove('dictating');
    const interimEl = document.getElementById('btDictateInterimText');
    if (interimEl) interimEl.textContent = '';
    if (typeof VoiceAI !== 'undefined') VoiceAI.stopRecognition();
    try { this._webDictationRec?.stop(); } catch (_) {}
    this._webDictationRec = null;
    this.updateComposerState();
  },

  dictateVoiceToText() {
    const btn = document.getElementById('btVoiceToTextBtn');
    const lang = document.getElementById('btChatWriteLang')?.value || localStorage.getItem('btalk_send_lang') || this.user?.speakLang || 'bn';
    if (this._isDictatingText) {
      this.stopVoiceToText();
      return;
    }
    if (typeof VOICE_LANGS !== 'undefined' && !VOICE_LANGS[lang]) {
      return showToast(`⚠️ ${tSite('toastUnsupportedLang')}`);
    }
    this.closeAttachmentSheet();
    const langName = (typeof VOICE_LANGS !== 'undefined' && VOICE_LANGS[lang]?.name) || lang;
    const statusEl = document.getElementById('btDictateStatusText');
    const interimEl = document.getElementById('btDictateInterimText');
    if (statusEl) statusEl.textContent = tSite('dictatingBanner', { lang: langName });
    if (interimEl) interimEl.textContent = '';

    if (typeof VoiceAI !== 'undefined' && VoiceAI.hasNativeSpeech()) {
      this._isDictatingText = true;
      btn?.classList.add('dictating');
      this.updateComposerState();
      const ok = VoiceAI.startRecognition(
        () => document.getElementById('btChatWriteLang')?.value || lang,
        (text) => {
          const inp = document.getElementById('btMsgInput');
          if (text && inp) {
            inp.value = (inp.value ? inp.value + ' ' : '') + text;
            inp.focus();
          }
          this.stopVoiceToText();
        },
        (interim) => {
          if (interimEl) interimEl.textContent = interim;
        }
      );
      if (ok) return;
      this.stopVoiceToText();
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast(`⚠️ ${tSite('errSpeechUnsupported')}`);
      return;
    }
    try {
      const rec = new SR();
      this._webDictationRec = rec;
      this._isDictatingText = true;
      btn?.classList.add('dictating');
      this.updateComposerState();
      rec.lang = (typeof VOICE_LANGS !== 'undefined' && VOICE_LANGS[lang]?.bcp47) || 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let interimTxt = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const chunk = ev.results[i]?.[0]?.transcript?.trim();
          if (!chunk) continue;
          if (ev.results[i].isFinal) {
            const inp = document.getElementById('btMsgInput');
            if (inp) {
              inp.value = (inp.value ? inp.value + ' ' : '') + chunk;
              this.updateComposerState();
              inp.focus();
            }
          } else {
            interimTxt += (interimTxt ? ' ' : '') + chunk;
          }
        }
        if (interimEl) interimEl.textContent = interimTxt;
      };
      rec.onend = () => {
        if (this._isDictatingText) this.stopVoiceToText();
      };
      rec.onerror = (ev) => {
        const code = ev?.error || '';
        this.stopVoiceToText();
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showToast(`🎙️ ${tSite('errMicPermission')}`);
        } else if (code === 'language-not-supported') {
          showToast(`⚠️ ${tSite('toastUnsupportedLang')}`);
        }
      };
      rec.start();
    } catch (_) {
      this.stopVoiceToText();
      showToast(`⚠️ ${tSite('errSpeechUnsupported')}`);
    }
  },

  // ==================== BTALK REAL TRANSLATION ENGINE ====================
  toggleAutoTranslateThread() {
    if (!this.user?.translationConsent) {
      this.api('/api/btalk/me/update', { method: 'POST', body: { translationConsent: true } }).then(() => this.refreshMe());
      if (this.user) this.user.translationConsent = true;
    }
    this.autoTranslateThread = !this.autoTranslateThread;
    const btn = document.getElementById('btAutoTrToggleBtn');
    btn?.classList.toggle('btn-teal-soft', this.autoTranslateThread);
    this.syncChatLangBar();
    showToast(`🌐 ${tSite(this.autoTranslateThread ? 'toastAutoTrOn' : 'toastAutoTrOff')}`);
    this.renderMessages();
  },

  async translateMessage(msgId, silent = false, explicitTarget = null) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m || !m.text) return;
    if (this._translatingIds.has(msgId)) return;
    const isMine = m.senderId === this.user?.id;
    const target = explicitTarget || (isMine
      ? (document.getElementById('btChatWriteLang')?.value || localStorage.getItem('btalk_send_lang') || this.user?.speakLang || 'bn')
      : (document.getElementById('btChatReadLang')?.value || localStorage.getItem('btalk_recv_lang') || this.user?.listenLang || 'en'));
    if (typeof VOICE_LANGS !== 'undefined' && !VOICE_LANGS[target]) {
      if (!silent) showToast(`⚠️ ${tSite('toastUnsupportedLang')}`);
      return;
    }
    const sourceText = m.originalText || m.text;
    const source = this.detectQuickTextScript(sourceText);

    if (silent && source === target && !explicitTarget) return;

    this._translatingIds.add(msgId);
    if (!silent) this.renderMessages();
    try {
      const { ok, data } = await this.api('/api/btalk/translate', {
        method: 'POST',
        body: { text: sourceText, source, target, feature: 'btalk-msg', grantConsent: true }
      });
      if (!ok || !data?.translated) {
        if (!silent) showToast(data?.error || tSite('toastTranslateFailed'));
        return;
      }
      if (this.user) this.user.translationConsent = true;
      if (data.usage) this.user.translationUsedChars = data.usage.usedChars;
      this._showOriginalIds.delete(msgId);
      if (data.translated.trim() && (data.translated.trim() !== sourceText.trim() || !silent)) {
        this.translatedCache[msgId] = { text: data.translated.trim(), target, engine: data.engine || 'server' };
      }
    } finally {
      this._translatingIds.delete(msgId);
      this.renderMessages();
    }
  },

  // ==================== ONE-TAP CHAT-TO-MEET & CALLING ====================
  openActiveChatContactProfile() {
    if (!this.activeConv) return;
    if (this.activeConv.type === 'direct' && this.activeConv.otherUser?.id && typeof BimiShell !== 'undefined') {
      BimiShell.openContactProfileById(this.activeConv.otherUser.id);
    } else if (this.activeConv.savedContactId && typeof BimiShell !== 'undefined') {
      BimiShell.openContactProfileById(this.activeConv.savedContactId);
    } else if (this.activeConv.type === 'group') {
      const names = (this.activeConv.members || []).map((m) => `${m.displayName} (${m.btalkId})`).join(', ');
      showToast(`👥 ${this.activeConv.title}: ${names}`);
    }
  },

  async quickDirectCall(targetUserId, mode = 'voice', callTitle = '') {
    const { ok, data } = await this.api('/api/btalk/calls/start-group', {
      method: 'POST',
      body: { participantIds: [targetUserId], mode, translationEnabled: true }
    });
    if (!ok) return showToast(data.error || 'কল শুরু করা যায়নি');
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    showToast(`📞 ${callTitle || 'কল'} রিং হচ্ছে...`);
    this.joinCallRoom(data.call.roomCode, mode, data.call.id, true, callTitle || data.call.title || 'BTalk Call', false);
  },

  async startChatToMeet(mode) {
    if (!this.activeConvId) return;
    if (!this.requireMobileForCalling()) return;
    if (this.activeConv?.type === 'direct' && !this.activeConv?.otherUser) {
      // Try live direct lookup by phone/name first (even if unsaved or linked later!)
      return this.callSavedContact(this.activeConv.savedContactId || null, null, mode, this.activeConv.title || '', this.activeConv.savedPhone || this.activeConv.phone || '');
    }
    const { ok, data } = await this.api('/api/btalk/calls/start', {
      method: 'POST',
      body: { conversationId: this.activeConvId, mode, translationEnabled: true }
    });
    if (!ok) return showToast(data.error || 'কল শুরু করা যায়নি');
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    const title = this.activeConv?.title || data.call.title || 'BTalk Call';
    showToast(`📞 ${title}-কে কল যাচ্ছে...`);
    this.joinCallRoom(data.call.roomCode, mode, data.call.id, data.call.translationEnabled !== false, title, false);
  },

  joinCallRoom(roomCode, mode = 'video', callId = null, translationEnabled = true, callTitle = '', isIncoming = false) {
    if (callId) this.activeCallId = callId;
    if (mode === 'text-voice' && typeof setAssistMode === 'function') {
      setAssistMode('text-assist', false);
    }
    const audioOnly = mode === 'voice' || mode === 'group-voice' || AppState.assistMode === 'voice-assist';
    if (typeof launchBMeetDirect === 'function') {
      launchBMeetDirect({
        roomCode,
        audioOnly,
        callId: callId || this.activeCallId || null,
        callTitle: callTitle || this.activeConv?.title || 'BTalk Call',
        isIncoming,
        translationEnabled: translationEnabled !== false,
        displayName: this.user?.displayName || 'BTalk User',
        speakLang: this.user?.speakLang || 'bn',
        listenLang: this.user?.listenLang || 'en',
        returnToBTalk: true
      });
    }
  },

  showIncomingCall(payload) {
    if (!payload?.call?.id) return;
    this._seenRingCallIds = this._seenRingCallIds || new Set();
    if (this._seenRingCallIds.has(payload.call.id) && this.incomingCall?.call?.id === payload.call.id) return;
    this._seenRingCallIds.add(payload.call.id);
    this.incomingCall = payload;

    const rawMode = String(payload.call.mode || 'voice').toLowerCase();
    const isVideoCall = rawMode === 'video' || rawMode === 'group-video';
    const isAudioCall = !isVideoCall;
    this._incomingCallMode = isVideoCall ? 'video' : 'voice';

    const callerName = payload.caller?.displayName || 'BTalk Contact';
    const initials = (typeof getInitials === 'function') ? getInitials(callerName) : callerName.slice(0, 2).toUpperCase();
    const iconEl = document.getElementById('incCallIcon');
    if (iconEl) {
      if (payload.caller?.avatarUrl) {
        iconEl.innerHTML = `<img src="${escapeHtml(payload.caller.avatarUrl)}" alt="${escapeHtml(callerName)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
      } else {
        iconEl.textContent = initials;
      }
    }
    const handleIcon = document.getElementById('incHandleIcon');
    if (handleIcon) handleIcon.textContent = isVideoCall ? '📹' : '📞';

    const titleEl = document.getElementById('incCallTitle');
    if (titleEl) titleEl.textContent = callerName;
    const subEl = document.getElementById('incCallSubtitle');
    if (subEl) subEl.textContent = isVideoCall ? '📹 BTalk ভিডিও কল আসছে' : '📞 BTalk অডিও কল আসছে';
    const statusEl = document.getElementById('incCallTimerHint');
    if (statusEl) statusEl.textContent = 'রিং হচ্ছে...';

    // STRICT CALL STATE ISOLATION:
    document.getElementById('incAcceptAudioBtn')?.classList.toggle('hidden', !isAudioCall);
    document.getElementById('incAcceptVideoBtn')?.classList.toggle('hidden', !isVideoCall);
    document.getElementById('incomingCallModal')?.classList.remove('hidden');

    this.initIncomingCallSwipe();

    if (typeof startIncomingCallTone === 'function') startIncomingCallTone();
    if (navigator.vibrate) {
      try { navigator.vibrate([320, 180, 320, 180, 320]); } catch (_) {}
    }
    // Auto-dismiss incoming call after 60 seconds (1 minute) so phone NEVER rings endlessly!
    if (this._incomingCallTimeout) clearTimeout(this._incomingCallTimeout);
    const ringCallId = payload.call.id;
    this._incomingCallTimeout = setTimeout(() => {
      if (this.incomingCall?.call?.id === ringCallId) {
        if (typeof stopIncomingCallTone === 'function') stopIncomingCallTone();
        this.closeModal('incomingCallModal');
        this.incomingCall = null;
        showToast('📞 মিসড কল (১ মিনিট রিং হওয়ার পর কেটে গেছে)');
      }
    }, 60000);

    const prefs = this.getAssistPrefs();
    if (AppState.assistMode === 'text-assist' || prefs.visualAlerts) {
      this.triggerVisualAlert(
        tSite('visualIncomingCall', { mode: isVideoCall ? tSite('videoLbl') : 'Audio', name: callerName }),
        true
      );
    }
    if (AppState.assistMode === 'voice-assist' || prefs.voiceGuide) {
      VoiceAI.announceStatus(
        tSite('visualIncomingCall', { mode: isVideoCall ? tSite('videoLbl') : 'Audio', name: callerName }),
        this.user?.listenLang || getSiteLang(),
        true
      );
    }
  },

  initIncomingCallSwipe() {
    const handle = document.getElementById('incSwipeHandle');
    if (!handle || handle.dataset.swipeBound === '1') return;
    handle.dataset.swipeBound = '1';
    let startX = 0;
    let startY = 0;
    let dragging = false;

    const resetHandle = () => {
      handle.style.transition = 'transform 0.22s ease, background 0.2s ease';
      handle.style.transform = 'translate(0px, 0px) scale(1)';
      handle.classList.remove('swiping-accept', 'swiping-decline');
    };

    const onStart = (x, y) => {
      dragging = true;
      startX = x;
      startY = y;
      handle.style.transition = 'none';
    };

    const onMove = (x, y) => {
      if (!dragging) return;
      const dx = Math.max(-110, Math.min(110, x - startX));
      const dy = Math.max(-120, Math.min(30, y - startY));
      handle.style.transform = `translate(${dx}px, ${dy}px) scale(1.06)`;
      handle.classList.toggle('swiping-accept', dy < -40 || dx > 45);
      handle.classList.toggle('swiping-decline', dx < -45 && dy > -35);
    };

    const onEnd = (x, y) => {
      if (!dragging) return;
      dragging = false;
      const dx = x - startX;
      const dy = y - startY;
      resetHandle();
      if (dy < -55 || dx > 65) {
        this.acceptIncomingCall(this._incomingCallMode || 'voice');
      } else if (dx < -65) {
        this.declineIncomingCall();
      }
    };

    handle.addEventListener('touchstart', (e) => {
      if (!e.touches?.length) return;
      onStart(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    handle.addEventListener('touchmove', (e) => {
      if (!dragging || !e.touches?.length) return;
      e.preventDefault();
      onMove(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: false });
    handle.addEventListener('touchend', (e) => {
      if (!e.changedTouches?.length) return;
      onEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
    }, { passive: true });

    handle.addEventListener('mousedown', (e) => onStart(e.clientX, e.clientY));
    window.addEventListener('mousemove', (e) => { if (dragging) onMove(e.clientX, e.clientY); });
    window.addEventListener('mouseup', (e) => { if (dragging) onEnd(e.clientX, e.clientY); });
    handle.addEventListener('click', () => {
      // Single tap on center handle also hints or accepts cleanly
      this.acceptIncomingCall(this._incomingCallMode || 'voice');
    });
  },

  async syncAssistMode(mode) {
    if (!this.token) return;
    await this.api('/api/btalk/me/update', { method: 'POST', body: { assistMode: mode } });
    if (this.user) this.user.assistMode = mode;
  },

  renderQuickPhrases() {
    const bar = document.getElementById('btQuickPhrasesBar');
    if (!bar) return;
    const show = AppState.assistMode === 'text-assist';
    bar.classList.toggle('hidden', !show);
    if (!show) return;
    const lang = this.user?.speakLang || AppState.speakLang || 'bn';
    const list = (typeof ASSIST_QUICK_PHRASES !== 'undefined' && ASSIST_QUICK_PHRASES[lang]) || ASSIST_QUICK_PHRASES?.en || [];
    bar.innerHTML = list.map((phrase, idx) =>
      `<button class="assist-phrase-chip" onclick="BTalkApp.sendQuickChatPhrase(${idx})">${escapeHtml(phrase)}</button>`
    ).join('');
  },

  async sendQuickChatPhrase(idx) {
    const lang = this.user?.speakLang || AppState.speakLang || 'bn';
    const list = (typeof ASSIST_QUICK_PHRASES !== 'undefined' && ASSIST_QUICK_PHRASES[lang]) || ASSIST_QUICK_PHRASES?.en || [];
    const text = list[idx];
    if (!text || !this.activeConvId) return;
    await this.api('/api/btalk/messages/send', {
      method: 'POST',
      body: { conversationId: this.activeConvId, kind: 'text', text, lang }
    });
  },

  speakMessageAloud(msgId) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m || !m.text) return;
    const tr = this.translatedCache[msgId];
    const spokenText = tr ? tr.text : m.text;
    const lang = tr ? tr.target : (m.lang || this.user?.listenLang || 'en');
    VoiceAI.speakTranslated(`${m.senderName}: ${spokenText}`, lang, null, true);
  },

  async autoSpeakIncomingMessage(message) {
    const target = this.user?.listenLang || AppState.listenLang || 'en';
    let textToSpeak = message.text || `sent a ${message.kind}`;
    let speakLang = message.lang || target;
    if (message.text && this.user?.translationConsent && message.lang && message.lang !== target) {
      const { ok, data } = await this.api('/api/btalk/translate', {
        method: 'POST',
        body: { text: message.text, source: message.lang, target, feature: 'btalk-blind-auto' }
      });
      if (ok && data.translated) {
        textToSpeak = data.translated;
        speakLang = target;
        this.translatedCache[message.id] = { text: data.translated, target };
        if (message.conversationId === this.activeConvId) this.renderMessages();
      }
    }
    VoiceAI.speakTranslated(`${message.senderName}: ${textToSpeak}`, speakLang, null, true);
  },

  async acceptIncomingCall(mode) {
    if (!this.incomingCall) return;
    if (this._incomingCallTimeout) {
      clearTimeout(this._incomingCallTimeout);
      this._incomingCallTimeout = null;
    }
    const payload = this.incomingCall;
    const call = payload.call;
    this.incomingCall = null;
    if (typeof stopIncomingCallTone === 'function') stopIncomingCallTone();
    try { window.BMeetNativeVoice?.clearIncomingCallNotification?.(); } catch (_) {}
    this.closeModal('incomingCallModal');
    this.activeCallId = call.id;
    this.activeCall = call;
    this.api('/api/btalk/calls/respond', { method: 'POST', body: { callId: call.id, action: 'accept' } }).catch(() => {});
    const callerTitle = payload.caller?.displayName || payload.conversationTitle || call.callerName || 'BTalk Call';
    this.joinCallRoom(call.roomCode, mode, call.id, call.translationEnabled !== false, callerTitle, true);
  },

  async declineIncomingCall() {
    if (!this.incomingCall) return;
    if (this._incomingCallTimeout) {
      clearTimeout(this._incomingCallTimeout);
      this._incomingCallTimeout = null;
    }
    const call = this.incomingCall.call;
    this.incomingCall = null;
    if (typeof stopIncomingCallTone === 'function') stopIncomingCallTone();
    try { window.BMeetNativeVoice?.clearIncomingCallNotification?.(); } catch (_) {}
    this.closeModal('incomingCallModal');
    await this.api('/api/btalk/calls/respond', { method: 'POST', body: { callId: call.id, action: 'decline' } });
  },

  // ==================== WHATSAPP-STYLE PHONE CONTACT SYNC & NATIVE BRIDGE ====================
  openContactsTabDirect() {
    switchBimiModule('btalk');
    document.getElementById('navTabBMeet')?.classList.remove('active');
    document.getElementById('navTabBTalk')?.classList.remove('active');
    document.getElementById('navTabContacts')?.classList.add('active');
    if (this.user) {
      this.closeMobileChat();
      this.switchSideTab('contacts');
    }
  },

  openSyncContactsModal() {
    if (!this.user) {
      switchBimiModule('btalk');
      showToast('Please sign in first to select or import your contacts.');
      return;
    }
    const box = document.getElementById('btSyncResultsBox');
    if (box) box.innerHTML = '';
    const nameInp = document.getElementById('btManualContactName');
    if (nameInp) nameInp.value = '';
    const inp = document.getElementById('btManualPhonesInput');
    if (inp) inp.value = '';

    const searchInp = document.getElementById('btContactSearchInput');
    if (searchInp) searchInp.value = this.importedSearchQuery || '';
    const clearSearchBtn = document.getElementById('btContactSearchClearBtn');
    if (clearSearchBtn) clearSearchBtn.classList.toggle('hidden', !this.importedSearchQuery);

    const caps = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.detectCapabilities()
      : { isHttps: location.protocol === 'https:', isSecure: window.isSecureContext, hasWebContactPicker: false, hasNativeFullAccess: false };

    const apiBadge = document.getElementById('btContactsApiBadge');
    const httpsBtn = document.getElementById('btContactsHttpsBtn');
    const pickBtn = document.getElementById('btPickPhoneBtn');
    const nativeBtn = document.getElementById('btNativeFullContactsBtn');
    const liveHttpsUrl = (typeof AppState !== 'undefined' && AppState.publicUrl && AppState.publicUrl.startsWith('https://'))
      ? `${AppState.publicUrl}/btalk`
      : '';

    if (httpsBtn) {
      if (!caps.isHttps && liveHttpsUrl) {
        httpsBtn.href = liveHttpsUrl;
        httpsBtn.classList.remove('hidden');
      } else {
        httpsBtn.classList.add('hidden');
      }
    }

    if (nativeBtn) {
      nativeBtn.classList.toggle('hidden', !caps.hasNativeFullAccess);
    }

    if (apiBadge) {
      if (caps.hasNativeFullAccess) {
        apiBadge.innerHTML = '<span class="wa-status-chip registered">✓ Android App Contacts Ready — tap Load All Android Contacts (READ_CONTACTS permission) or pick individual contacts</span>';
      } else if (caps.hasWebContactPicker) {
        // Clean positive status when HTTPS Android Contact Picker IS available — no misleading warning!
        apiBadge.innerHTML = '<span class="wa-status-chip registered">✓ Android Contact Picker Ready — tap Contacts to select from your phone</span>';
      } else if (!caps.isSecure) {
        apiBadge.innerHTML = `<div class="bt-error-box" style="margin:0;padding:8px 10px;">
          <strong>HTTP Local Address Detected (${escapeHtml(window.location.host)}):</strong> Android Chrome/Edge disables <code>navigator.contacts</code> on insecure HTTP Wi-Fi IPs. Open your live <strong>HTTPS</strong> URL on Android Chrome/Edge for direct Contact Picker access, or import a <strong>.vcf</strong> file / enter numbers below.
        </div>`;
      } else {
        apiBadge.innerHTML = `<div class="small-muted" style="margin:0;">
          ℹ️ <strong>Browser Notice:</strong> ${caps.isIos
            ? 'Safari on iOS does not expose the Web Contact Picker API. Use <strong>Import (.vcf)</strong> or Manual Entry below.'
            : 'Direct phone Contact Picker works on <strong>Android Chrome / Edge over HTTPS</strong> (selected contacts only; full phonebook listing requires the native Android Capacitor app). On this browser, use <strong>Import (.vcf)</strong> or Manual Entry below.'}
        </div>`;
      }
    }

    if (pickBtn) {
      pickBtn.disabled = false;
      pickBtn.textContent = caps.hasWebContactPicker ? '📱 Contacts' : '📱 Pick Phone Contacts';
    }

    this.renderImportedContactsList();
    document.getElementById('syncContactsModal')?.classList.remove('hidden');
  },

  addImportedContacts(newList, autoSelect = true) {
    if (!Array.isArray(newList) || !newList.length) return 0;
    const byId = new Map(this.importedContacts.map((c) => [c.id, c]));
    let addedCount = 0;
    for (const item of newList) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
        addedCount++;
      } else {
        const prev = byId.get(item.id);
        byId.set(item.id, { ...prev, ...item, name: item.name || prev.name });
      }
      if (autoSelect) this.selectedContactIds.add(item.id);
    }
    this.importedContacts = Array.from(byId.values())
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    this.renderImportedContactsList();
    return addedCount;
  },

  /**
   * PART 1: Direct user-click trigger for navigator.contacts.select()
   * Must NOT show confirm() or await anything before calling navigator.contacts.select().
   */
  async pickDeviceContacts() {
    if (typeof BMeetContacts === 'undefined') {
      return showToast('Contacts module not loaded.');
    }
    const res = await BMeetContacts.pickWithWebApi();
    if (!res.ok) {
      if (res.code === 'CANCELLED' || res.code === 'EMPTY') {
        showToast(res.message);
        return;
      }
      const box = document.getElementById('btSyncResultsBox');
      if (box) {
        box.innerHTML = `<div class="bt-error-box">${escapeHtml(res.message)}</div>`;
      }
      showToast(res.message);
      return;
    }

    this.addImportedContacts(res.contacts, true);
    showToast(`✅ Imported ${res.contacts.length} contact(s). Search, select, and tap Check Selected.`);
  },

  /**
   * PART 2B: Native Android Full Contacts (Capacitor + READ_CONTACTS runtime permission).
   */
  async loadNativeAndroidContacts() {
    if (typeof BMeetContacts === 'undefined') return;
    const explain = confirm(
      'Android READ_CONTACTS Permission:\n\nAllow BMeet & BTalk to read your phone contacts so you can search them locally and choose which contacts to check for BMeet & BTalk accounts? Nothing is uploaded until you explicitly tap Check Selected.'
    );
    if (!explain) return;

    const res = await BMeetContacts.loadNativeAndroidContacts();
    if (!res.ok) {
      const box = document.getElementById('btSyncResultsBox');
      if (box) box.innerHTML = `<div class="bt-error-box">${escapeHtml(res.message)}</div>`;
      showToast(res.message);
      return;
    }

    // Load locally (do NOT auto-upload; user searches & selects explicitly!)
    this.addImportedContacts(res.contacts, false);
    if (typeof BimiShell !== 'undefined' && typeof BimiShell.mergeLocalUnmatchedContacts === 'function') {
      BimiShell.mergeLocalUnmatchedContacts(res.contacts);
    }
    showToast(`📒 Loaded ${res.contacts.length} Android phone contacts locally. Search & select contacts to check.`);
  },

  handleVcfFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const parsed = typeof BMeetContacts !== 'undefined'
        ? BMeetContacts.parseVcf(raw)
        : [];
      if (!parsed.length) return showToast('No valid phone numbers found in that .vcf file.');
      this.addImportedContacts(parsed, true);
      showToast(`📂 Loaded ${parsed.length} contact(s) from .vcf. Search or select contacts to check.`);
    };
    reader.readAsText(file);
  },

  addManualToImportedList() {
    const raw = document.getElementById('btManualPhonesInput')?.value || '';
    const customName = document.getElementById('btManualContactName')?.value.trim() || '';
    const nums = raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!nums.length) return showToast('Enter at least one phone number.');
    const rawList = nums.map((phone, idx) => ({
      name: (customName && idx === 0) ? customName : '',
      phone
    }));
    const entries = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.normalizeEntries(rawList, 'manual')
      : [];
    if (!entries.length) return showToast('Please enter a valid mobile number (at least 7 digits).');
    this.addImportedContacts(entries, true);
    document.getElementById('btManualContactName').value = '';
    document.getElementById('btManualPhonesInput').value = '';
    showToast(`✅ Added ${entries.length} contact(s) to list.`);
  },

  onImportedContactsSearch() {
    const inp = document.getElementById('btContactSearchInput');
    this.importedSearchQuery = inp ? inp.value : '';
    const clearBtn = document.getElementById('btContactSearchClearBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', !this.importedSearchQuery);
    this.renderImportedContactsList();
  },

  clearImportedSearch() {
    this.importedSearchQuery = '';
    const inp = document.getElementById('btContactSearchInput');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    document.getElementById('btContactSearchClearBtn')?.classList.add('hidden');
    this.renderImportedContactsList();
  },

  toggleImportedContact(contactId, checked) {
    if (checked) this.selectedContactIds.add(contactId);
    else this.selectedContactIds.delete(contactId);
    this.renderImportedContactsList();
  },

  toggleSelectAllImported(checked) {
    const visible = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.filterContacts(this.importedContacts, this.importedSearchQuery)
      : this.importedContacts;
    for (const c of visible) {
      if (checked) this.selectedContactIds.add(c.id);
      else this.selectedContactIds.delete(c.id);
    }
    this.renderImportedContactsList();
  },

  clearImportedContacts() {
    // Revoke any blob avatar URLs created from picker icons
    for (const c of this.importedContacts) {
      if (c.avatarUrl && c.avatarUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(c.avatarUrl); } catch (_) {}
      }
    }
    this.importedContacts = [];
    this.selectedContactIds.clear();
    this.importedSearchQuery = '';
    const inp = document.getElementById('btContactSearchInput');
    if (inp) inp.value = '';
    document.getElementById('btContactSearchClearBtn')?.classList.add('hidden');
    const resultsBox = document.getElementById('btSyncResultsBox');
    if (resultsBox) resultsBox.innerHTML = '';
    if (typeof BimiShell !== 'undefined') {
      BimiShell.syncedPhoneContacts = [];
      BimiShell.renderFullContactsPage(true);
    }
    this.renderImportedContactsList();
    showToast('🗑️ Cleared imported contacts from BMeet & BTalk.');
  },

  renderImportedContactsList() {
    const listEl = document.getElementById('btImportedContactsList');
    const toolbarEl = document.getElementById('btImportedToolbar');
    const clearBtn = document.getElementById('btClearImportedBtn');
    const checkBtn = document.getElementById('btCheckSelectedBtn');
    const countText = document.getElementById('btImportedCountText');
    const counterPill = document.getElementById('btImportedCounterPill');
    const selectAllChk = document.getElementById('btSelectAllImportedChk');

    const total = this.importedContacts.length;
    const selectedCount = this.importedContacts.filter((c) => this.selectedContactIds.has(c.id)).length;

    if (toolbarEl) toolbarEl.classList.toggle('hidden', total === 0);
    if (clearBtn) clearBtn.classList.toggle('hidden', total === 0);
    if (checkBtn) {
      checkBtn.classList.toggle('hidden', total === 0);
      checkBtn.disabled = selectedCount === 0;
      checkBtn.textContent = `🔍 Check Selected on BMeet & BTalk (${selectedCount})`;
    }
    if (counterPill) {
      counterPill.classList.toggle('hidden', total === 0);
      counterPill.textContent = `Selected: ${selectedCount} / ${total}`;
    }
    if (countText) {
      countText.textContent = `Selected: ${selectedCount} / ${total}`;
    }

    if (!listEl) return;
    if (total === 0) {
      listEl.innerHTML = '';
      return;
    }

    const filtered = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.filterContacts(this.importedContacts, this.importedSearchQuery)
      : this.importedContacts;

    if (selectAllChk) {
      selectAllChk.checked = filtered.length > 0 && filtered.every((c) => this.selectedContactIds.has(c.id));
    }

    if (!filtered.length) {
      listEl.innerHTML = `<div class="small-muted center-text" style="padding:14px;">No imported contacts match "<strong>${escapeHtml(this.importedSearchQuery)}</strong>".</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((c) => {
      const checked = this.selectedContactIds.has(c.id);
      const safeId = escapeHtml(c.id);
      const avatarHtml = c.avatarUrl
        ? `<img src="${escapeHtml(c.avatarUrl)}" alt="" class="bt-avatar-img">`
        : escapeHtml(getInitials(c.name));
      return `
        <label class="contact-pick-row ${checked ? 'selected' : ''}">
          <div class="contact-pick-left">
            <div class="bt-avatar" style="width:36px;height:36px;font-size:0.78rem;">${avatarHtml}</div>
            <div class="contact-pick-meta">
              <div class="contact-pick-name">${escapeHtml(c.name)}</div>
              <div class="contact-pick-phone">${escapeHtml(c.displayPhone || c.phone)}${c.email ? ' • ' + escapeHtml(c.email) : ''}</div>
            </div>
          </div>
          <input type="checkbox" class="contact-pick-check" ${checked ? 'checked' : ''} onchange="BTalkApp.toggleImportedContact('${safeId}', this.checked)">
        </label>
      `;
    }).join('');
  },

  async checkSelectedImportedContacts() {
    const selected = this.importedContacts.filter((c) => this.selectedContactIds.has(c.id));
    if (!selected.length) return showToast('Select at least one contact to check.');
    // Send ONLY explicitly selected contact names & normalized phone numbers
    const payload = selected.map((c) => ({ name: c.name, phone: c.e164 || c.phone }));
    await this.runContactSyncMatch(payload);
  },

  matchManualPhones() {
    const raw = document.getElementById('btManualPhonesInput')?.value || '';
    const customName = document.getElementById('btManualContactName')?.value.trim() || '';
    const nums = raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!nums.length) return showToast('Enter at least one phone number to check.');
    const rawList = nums.map((phone, idx) => ({
      name: (customName && idx === 0) ? customName : '',
      phone
    }));
    const entries = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.normalizeEntries(rawList, 'manual')
      : rawList;
    if (!entries.length) return showToast('Please enter a valid mobile number (at least 7 digits).');
    this.addImportedContacts(entries, true);
    this.runContactSyncMatch(entries.map((c) => ({ name: c.name, phone: c.e164 || c.phone })));
  },

  async runContactSyncMatch(contactsList) {
    const box = document.getElementById('btSyncResultsBox');
    if (box) box.innerHTML = '<div class="small-muted">Checking selected numbers securely against BMeet &amp; BTalk...</div>';
    const saveSynced = Boolean(document.getElementById('btSaveSyncedContactsChk')?.checked);
    const { ok, data } = await this.api('/api/btalk/contacts/sync', {
      method: 'POST',
      body: { permissionGranted: true, enableSync: true, saveSynced, contacts: contactsList }
    });
    if (!ok) {
      if (box) box.innerHTML = `<div class="bt-error-box">${escapeHtml(data.error || 'Contact matching failed')}</div>`;
      return;
    }
    if (this.user) this.user.contactSyncEnabled = true;
    await this.loadContacts();

    const onBimi = data.onBimi || [];
    const notOnBimi = data.notOnBimi || [];

    // Also update the full-screen Contacts page local cache cleanly
    if (typeof BimiShell !== 'undefined') {
      BimiShell.mergeMatchedPhoneContacts(onBimi, notOnBimi);
    }

    let html = `<div class="bt-section-label">✅ Already on BMeet &amp; BTalk (${onBimi.length})</div>`;
    if (!onBimi.length) {
      html += `<div class="small-muted">None of the selected contacts are registered yet. Use Invite below!</div>`;
    } else {
      html += onBimi.map((m) => `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.86rem;">${m.user.online ? '🟢 ' : ''}${escapeHtml(m.user.displayName)} ${m.user.verified ? '✓' : ''}</div>
            <div style="font-size:0.72rem;color:var(--muted);">Saved as: ${escapeHtml(m.phoneBookName)} • ${escapeHtml(m.user.btalkId)}${m.matchedPhone ? ' • ' + escapeHtml(m.matchedPhone) : ''}</div>
          </div>
          <button class="btn btn-teal btn-xxs" onclick="BTalkApp.connectMatchedUser('${m.user.id}')">💬 Message</button>
        </div>
      `).join('');
    }

    html += `<div class="bt-section-label">📤 Not yet on BMeet &amp; BTalk (${notOnBimi.length})</div>`;
    if (!notOnBimi.length) {
      html += `<div class="small-muted">All selected contacts are already on BMeet &amp; BTalk!</div>`;
    } else {
      html += notOnBimi.slice(0, 50).map((n) => `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.84rem;">${escapeHtml(n.name)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(n.phone)}</div>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-orange-soft btn-xxs" onclick="BTalkApp.inviteExternalPhone('${escapeHtml(n.phone)}','${escapeHtml(n.name)}')">📤 Invite</button>
            <button class="btn btn-outline btn-xxs" onclick="BTalkApp.copyExternalInvite('${escapeHtml(n.phone)}','${escapeHtml(n.name)}')">📋 Copy</button>
          </div>
        </div>
      `).join('');
    }

    if (box) box.innerHTML = html;
    showToast(`Matched: ${onBimi.length} on BMeet & BTalk, ${notOnBimi.length} to invite.`);
  },

  async copyExternalInvite(phone, name) {
    const { ok, data } = await this.api('/api/btalk/invites/create', {
      method: 'POST',
      body: { type: 'contact', expiresHours: 168, maxUses: 5 }
    });
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const link = ok && data.invite
      ? `${origin}/invite/${encodeURIComponent(data.invite.token)}`
      : origin;
    const msg = `Hi ${name}! Join me on BMeet & BTalk for HD video meetings, business chat & live voice translation: ${link}`;
    if (typeof copyTextFallback === 'function') copyTextFallback(msg);
    showToast(`📋 Invite copied for ${name}!`);
  },

  async connectMatchedUser(targetUserId) {
    const { ok, data } = await this.api('/api/btalk/contacts/connect-matched', {
      method: 'POST',
      body: { targetUserId }
    });
    if (!ok) return showToast(data.error || 'Could not connect');
    this.closeModal('syncContactsModal');
    await Promise.all([this.loadContacts(), this.loadConversations()]);
    this.switchSideTab('chats');
    this.openConversation(data.conversationId);
    showToast('✅ Connected automatically — no manual ID needed!');
  },

  async inviteExternalPhone(phone, name) {
    const { ok, data } = await this.api('/api/btalk/invites/create', {
      method: 'POST',
      body: { type: 'contact', expiresHours: 168, maxUses: 5 }
    });
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const link = ok && data.invite
      ? `${origin}/invite/${encodeURIComponent(data.invite.token)}`
      : origin;
    const msg = `Hi ${name}! Join me on BMeet & BTalk for business chat, BMeet video calls & live language translation: ${link}`;
    const digits = String(phone || '').replace(/[^0-9]/g, '');
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Join me on BMeet & BTalk', text: msg, url: link });
        return;
      } catch (_) {}
    }
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, '_blank');
  },

  // ==================== CONTACTS, GROUPS, FORWARD & INVITES ====================
  openAddContactModal() {
    if (!this.user) {
      showToast('🔒 Please sign in first to search BMeet & BTalk users.');
      if (typeof BimiShell !== 'undefined') BimiShell.openModule('bitk');
      return;
    }
    document.getElementById('btSearchResults').innerHTML = '<div class="small-muted">Enter a name, @username, BTalk ID (e.g. BIMI-1002), or phone number and click Search.</div>';
    document.getElementById('btSearchUserInput').value = '';
    document.getElementById('addContactModal')?.classList.remove('hidden');
    document.getElementById('btSearchUserInput')?.focus();
  },

  async searchUsers() {
    const q = document.getElementById('btSearchUserInput')?.value.trim();
    const box = document.getElementById('btSearchResults');
    if (!q || q.length < 2) {
      const msg = 'Please enter at least 2 characters (name, username, ID, or phone) to search.';
      showToast('⚠️ ' + msg);
      if (box) box.innerHTML = `<div class="bt-error-box">${escapeHtml(msg)}</div>`;
      return;
    }
    if (!this.user) {
      const msg = 'Please sign in first to search BMeet & BTalk users.';
      showToast('🔒 ' + msg);
      if (box) box.innerHTML = `<div class="bt-error-box">${escapeHtml(msg)}</div>`;
      return;
    }
    if (box) box.innerHTML = `<div class="small-muted">🔍 Searching for "${escapeHtml(q)}"...</div>`;
    const { ok, data } = await this.api(`/api/btalk/users/search?q=${encodeURIComponent(q)}`);
    if (!box) return;
    if (!ok) {
      const errMsg = data?.error || 'Search failed. Please sign in and try again.';
      box.innerHTML = `<div class="bt-error-box">❌ ${escapeHtml(errMsg)}</div>`;
      showToast('❌ ' + errMsg);
      return;
    }
    const list = data.results || [];
    if (!list.length) {
      const noMsg = `No user found matching "${q}". Check spelling or share an Invite Link.`;
      box.innerHTML = `<div class="bt-error-box">⚠️ ${escapeHtml(noMsg)}</div>`;
      showToast(`⚠️ User "${q}" not found`);
      return;
    }
    showToast(`✅ Found ${list.length} user(s) matching "${q}"`);
    box.innerHTML = list.map((u) => `
      <div class="bt-contact-card">
        <div>
          <div style="font-weight:700;font-size:0.86rem;">${escapeHtml(u.displayName)} ${u.verified ? '✓' : ''}</div>
          <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(u.btalkId)} • @${escapeHtml(u.username)}</div>
        </div>
        ${u.relationStatus === 'accepted'
          ? `<button class="btn btn-teal btn-xxs" onclick="BTalkApp.startDirectChat('${u.id}')">Chat</button>`
          : u.relationStatus === 'pending' && u.requestedByMe
            ? `<span style="font-size:0.74rem;color:var(--muted);">Requested</span>`
            : `<button class="btn btn-blue btn-xxs" onclick="BTalkApp.sendContactRequest('${u.id}')">+ Connect</button>`
        }
      </div>
    `).join('');
  },

  async sendContactRequest(targetUserId) {
    const { ok, data } = await this.api('/api/btalk/contacts/request', {
      method: 'POST',
      body: { targetUserId }
    });
    if (!ok) return showToast(data.error || 'Request failed');
    showToast(data.status === 'accepted' ? '✅ Connected! Opening chat...' : '✅ Contact request sent');
    await this.loadContacts();
    if (data.conversationId) {
      this.closeModal('addContactModal');
      await this.loadConversations();
      this.openConversation(data.conversationId);
    } else {
      this.searchUsers();
    }
  },

  async respondContact(contactId, action) {
    const { ok, data } = await this.api('/api/btalk/contacts/respond', {
      method: 'POST',
      body: { contactId, action }
    });
    if (!ok) return showToast(data.error || 'Action failed');
    await Promise.all([this.loadContacts(), this.loadConversations()]);
    if (action === 'accept' && data.conversationId) {
      this.switchSideTab('chats');
      this.openConversation(data.conversationId);
    }
  },

  async startDirectChat(targetUserId) {
    const { ok, data } = await this.api('/api/btalk/conversations/direct', {
      method: 'POST',
      body: { targetUserId }
    });
    if (!ok) return showToast(data.error || 'Could not start chat');
    this.closeModal('addContactModal');
    this.switchSideTab('chats');
    await this.loadConversations();
    this.openConversation(data.conversation.id);
  },

  async blockUser(targetUserId) {
    if (!confirm('Block this contact? They will no longer be able to message or call you.')) return;
    await this.api('/api/btalk/contacts/block', { method: 'POST', body: { targetUserId } });
    showToast('Contact blocked');
    this.loadContacts();
    this.loadConversations();
  },

  async unblockUser(targetUserId) {
    await this.api('/api/btalk/contacts/unblock', { method: 'POST', body: { targetUserId } });
    showToast('Contact unblocked');
    this.loadContacts();
  },

  getCallableContactsPool() {
    const map = new Map();
    for (const c of this.contacts.accepted || []) {
      map.set(c.user.id, c.user);
    }
    for (const sc of this.savedContacts || []) {
      if (sc.user && !sc.blockedByMe && !map.has(sc.user.id)) {
        map.set(sc.user.id, { ...sc.user, displayName: sc.name || sc.user.displayName });
      }
    }
    for (const s of this.suggestions || []) {
      if (!map.has(s.id)) map.set(s.id, s);
    }
    return Array.from(map.values()).sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
  },

  openNewGroupModal() {
    this.selectedGroupMembers = new Set();
    const inp = document.getElementById('btGroupTitleInput');
    if (inp) inp.value = '';
    const search = document.getElementById('btGroupMemberSearch');
    if (search) search.value = '';
    this.renderGroupMemberPicker();
    document.getElementById('newGroupModal')?.classList.remove('hidden');
  },

  toggleGroupMember(uid) {
    if (this.selectedGroupMembers.has(uid)) this.selectedGroupMembers.delete(uid);
    else this.selectedGroupMembers.add(uid);
    this.renderGroupMemberPicker();
  },

  renderGroupMemberPicker() {
    const picker = document.getElementById('btGroupMemberPicker');
    const chips = document.getElementById('btGroupSelectedChips');
    if (!picker) return;
    const q = (document.getElementById('btGroupMemberSearch')?.value || '').trim().toLowerCase();
    const pool = (this.contacts.accepted || []).map((c) => c.user);

    if (chips) {
      const selUsers = pool.filter((u) => this.selectedGroupMembers.has(u.id));
      chips.innerHTML = selUsers.map((u) => `
        <span class="selected-chip">${escapeHtml(u.displayName)} <button type="button" onclick="BTalkApp.toggleGroupMember('${u.id}')">✕</button></span>
      `).join('');
    }

    const filtered = q
      ? pool.filter((u) =>
          (u.displayName || '').toLowerCase().includes(q) ||
          (u.btalkId || '').toLowerCase().includes(q) ||
          (u.phone || '').includes(q)
        )
      : pool;

    if (!filtered.length) {
      picker.innerHTML = `<div class="small-muted">${pool.length ? 'No matching contacts.' : 'Accept at least one BTalk contact first to create a group.'}</div>`;
      return;
    }
    picker.innerHTML = filtered.map((u) => {
      const added = this.selectedGroupMembers.has(u.id);
      return `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.84rem;">${escapeHtml(u.displayName)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(u.btalkId)}</div>
          </div>
          <button type="button" class="btn ${added ? 'btn-teal' : 'btn-outline'} btn-xxs" onclick="BTalkApp.toggleGroupMember('${u.id}')">${added ? '✓ Added' : '+ Add'}</button>
        </div>
      `;
    }).join('');
  },

  async createGroup(startVideoCall = false) {
    const title = document.getElementById('btGroupTitleInput')?.value.trim();
    const memberIds = Array.from(this.selectedGroupMembers);
    const { ok, data } = await this.api('/api/btalk/conversations/group', {
      method: 'POST',
      body: { title, memberIds }
    });
    if (!ok) return showToast(data.error || 'Could not create group');
    this.closeModal('newGroupModal');
    await this.loadConversations();
    await this.openConversation(data.conversation.id);
    showToast(`👥 Group "${title}" created!`);
    if (startVideoCall) {
      this.startChatToMeet('group-video');
    }
  },

  // ==================== SINGLE & GROUP CALLING + IN-CALL ADD PARTICIPANT ====================
  openGroupCallModal(preselectedIds = [], defaultMode = 'voice') {
    if (!this.user) {
      showToast('Please sign in first to place BTalk calls.');
      if (typeof BimiShell !== 'undefined') BimiShell.openModule('bitk');
      return;
    }
    this.selectedGroupCallMembers = new Set(Array.isArray(preselectedIds) ? preselectedIds : []);
    this._groupCallDefaultMode = defaultMode;
    const titleEl = document.getElementById('btCallTitleInput');
    if (titleEl) titleEl.value = '';
    const searchEl = document.getElementById('btGroupCallSearch');
    if (searchEl) searchEl.value = '';
    this.renderGroupCallPicker();
    document.getElementById('groupCallModal')?.classList.remove('hidden');
  },

  toggleGroupCallMember(uid) {
    if (this.selectedGroupCallMembers.has(uid)) this.selectedGroupCallMembers.delete(uid);
    else this.selectedGroupCallMembers.add(uid);
    this.renderGroupCallPicker();
  },

  renderGroupCallPicker() {
    const listEl = document.getElementById('btGroupCallPickerList');
    const chipsEl = document.getElementById('btGroupCallSelectedChips');
    if (!listEl) return;
    const q = (document.getElementById('btGroupCallSearch')?.value || '').trim().toLowerCase();
    const pool = this.getCallableContactsPool();

    if (chipsEl) {
      const chosen = pool.filter((u) => this.selectedGroupCallMembers.has(u.id));
      chipsEl.innerHTML = chosen.length
        ? chosen.map((u) => `<span class="selected-chip">${escapeHtml(u.displayName)} <button type="button" onclick="BTalkApp.toggleGroupCallMember('${u.id}')">✕</button></span>`).join('')
        : '<span class="small-muted" style="margin:0;">Tap + Add below to pick participants one by one</span>';
    }

    const filtered = q
      ? pool.filter((u) =>
          (u.displayName || '').toLowerCase().includes(q) ||
          (u.btalkId || '').toLowerCase().includes(q) ||
          (u.username || '').toLowerCase().includes(q) ||
          (u.phone || '').includes(q)
        )
      : pool;

    if (!filtered.length) {
      listEl.innerHTML = '<div class="small-muted center-text" style="padding:12px;">No matching BTalk contacts found.</div>';
      return;
    }
    listEl.innerHTML = filtered.map((u) => {
      const added = this.selectedGroupCallMembers.has(u.id);
      return `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.84rem;">${u.online ? '🟢 ' : ''}${escapeHtml(u.displayName)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(u.btalkId)}${u.phone ? ' • ' + escapeHtml(u.phone) : ''}</div>
          </div>
          <button type="button" class="btn ${added ? 'btn-teal' : 'btn-blue'} btn-xxs" onclick="BTalkApp.toggleGroupCallMember('${u.id}')">${added ? '✓ Selected' : '+ Add'}</button>
        </div>
      `;
    }).join('');
  },

  async launchSelectedGroupCall(baseMode = 'voice') {
    if (!this.requireMobileForCalling()) return;
    const participantIds = Array.from(this.selectedGroupCallMembers);
    if (!participantIds.length) {
      return showToast('Please add at least one participant to start the call.');
    }
    const title = document.getElementById('btCallTitleInput')?.value.trim() || '';
    const translationEnabled = Boolean(document.getElementById('btGroupCallTranslateChk')?.checked);
    const mode = participantIds.length > 1 ? (baseMode === 'video' ? 'group-video' : 'group-voice') : baseMode;

    const { ok, data } = await this.api('/api/btalk/calls/start-group', {
      method: 'POST',
      body: { participantIds, mode, title, translationEnabled, createGroupChat: participantIds.length > 1 }
    });
    if (!ok) return showToast(data.error || 'Could not start call');
    this.closeModal('groupCallModal');
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    this.loadCallHistory();
    this.loadConversations();
    showToast(`📞 Ringing ${participantIds.length} participant(s)...`);
    this.joinCallRoom(data.call.roomCode, mode, data.call.id, translationEnabled);
  },

  openInCallAddParticipantModal() {
    if (!this.user) {
      return showToast('Sign in to your BTalk account to ring & add contacts directly into this call.');
    }
    const inp = document.getElementById('btInCallSearchInput');
    if (inp) inp.value = '';
    this.renderInCallParticipantPicker();
    document.getElementById('inCallAddParticipantModal')?.classList.remove('hidden');
  },

  renderInCallParticipantPicker() {
    const listEl = document.getElementById('btInCallParticipantList');
    if (!listEl) return;
    const q = (document.getElementById('btInCallSearchInput')?.value || '').trim().toLowerCase();
    const alreadyIds = new Set([this.user?.id, ...(this.activeCall?.calleeIds || [])]);
    const pool = this.getCallableContactsPool().filter((u) => !alreadyIds.has(u.id));
    const filtered = q
      ? pool.filter((u) =>
          (u.displayName || '').toLowerCase().includes(q) ||
          (u.btalkId || '').toLowerCase().includes(q) ||
          (u.phone || '').includes(q)
        )
      : pool;

    if (!filtered.length) {
      listEl.innerHTML = '<div class="small-muted center-text" style="padding:12px;">No additional BTalk contacts found to add. You can also share the room link via Invite.</div>';
      return;
    }
    listEl.innerHTML = filtered.map((u) => `
      <div class="bt-contact-card">
        <div>
          <div style="font-weight:700;font-size:0.84rem;">${u.online ? '🟢 ' : ''}${escapeHtml(u.displayName)}</div>
          <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(u.btalkId)}</div>
        </div>
        <button type="button" class="btn btn-teal btn-xxs" onclick="BTalkApp.addParticipantToLiveCall('${u.id}')">➕ Ring &amp; Add</button>
      </div>
    `).join('');
  },

  async addParticipantToLiveCall(targetUserId) {
    const { ok, data } = await this.api('/api/btalk/calls/add-participant', {
      method: 'POST',
      body: {
        callId: this.activeCallId || null,
        roomCode: (typeof AppState !== 'undefined' && AppState.roomCode) || null,
        targetUserId,
        mode: (typeof AppState !== 'undefined' && AppState.lowNetworkMode) ? 'group-voice' : 'group-video'
      }
    });
    if (!ok) return showToast(data.error || 'Could not add participant');
    this.activeCallId = data.call.id;
    this.activeCall = data.call;
    showToast(`📞 Ringing ${data.addedUser?.displayName || 'contact'} to join this call!`);
    this.renderInCallParticipantPicker();
  },

  async openShareContactInChatModal() {
    if (!this.activeConvId) return showToast('Open a chat conversation first.');
    const caps = typeof BMeetContacts !== 'undefined' ? BMeetContacts.detectCapabilities() : { hasNativeFullAccess: false };
    if (caps.hasNativeFullAccess && this.importedContacts.length === 0) {
      const res = await BMeetContacts.loadNativeAndroidContacts();
      if (res.ok && res.contacts.length) {
        this.addImportedContacts(res.contacts, false);
        if (typeof BimiShell !== 'undefined') BimiShell.mergeLocalUnmatchedContacts(res.contacts);
      }
    }
    const inp = document.getElementById('btShareContactSearch');
    if (inp) inp.value = '';
    this.renderShareContactChatList();
    document.getElementById('shareContactChatModal')?.classList.remove('hidden');
  },

  renderShareContactChatList() {
    const listEl = document.getElementById('btShareContactChatList');
    if (!listEl) return;
    const q = (document.getElementById('btShareContactSearch')?.value || '').trim();
    const byKey = new Map();
    for (const c of this.contacts.accepted || []) {
      const phone = c.user.phone ? `${c.user.countryCode || ''} ${c.user.phone}` : '';
      byKey.set(`u:${c.user.id}`, { name: c.user.displayName, phone, displayPhone: phone, btalkId: c.user.btalkId });
    }
    for (const p of this.importedContacts || []) {
      const k = `p:${p.matchKey || p.phone}`;
      if (!byKey.has(k)) byKey.set(k, { name: p.name, phone: p.e164 || p.phone, displayPhone: p.displayPhone || p.phone, digits: p.digits, e164: p.e164, matchKey: p.matchKey, btalkId: '' });
    }
    const combined = Array.from(byKey.values());
    const filtered = typeof BMeetContacts !== 'undefined' ? BMeetContacts.filterContacts(combined, q) : combined;
    this._shareChatContactsIndex = filtered;

    if (!filtered.length) {
      listEl.innerHTML = `<div class="small-muted center-text" style="padding:14px;">No contacts loaded yet. Tap <strong>Contacts</strong> tab to load your mobile contacts, or send your own ID below.<br><button type="button" class="btn btn-teal btn-xs" style="margin-top:8px;" onclick="BTalkApp.sendMyOwnContactInChat()">🆔 Send My Own ID &amp; Phone</button></div>`;
      return;
    }

    listEl.innerHTML = `
      <div class="bt-contact-card" style="border-color:var(--bimi-blue);">
        <div>
          <div style="font-weight:700;font-size:0.84rem;">🆔 Share My Own ID (${escapeHtml(this.user?.btalkId || '')})</div>
          <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(this.user?.displayName || '')}</div>
        </div>
        <button type="button" class="btn btn-teal btn-xxs" onclick="BTalkApp.sendMyOwnContactInChat()">Send →</button>
      </div>
      ${filtered.slice(0, 60).map((c, idx) => `
        <div class="bt-contact-card">
          <div>
            <div style="font-weight:700;font-size:0.84rem;">${escapeHtml(c.name)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(c.displayPhone || c.phone || c.btalkId || '')}${c.btalkId ? ' • ' + escapeHtml(c.btalkId) : ''}</div>
          </div>
          <button type="button" class="btn btn-blue btn-xxs" onclick="BTalkApp.sendContactCardInChat(${idx})">Send →</button>
        </div>
      `).join('')}
    `;
  },

  async sendMyOwnContactInChat() {
    if (!this.activeConvId || !this.user) return;
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const phone = this.user.phone ? `${this.user.countryCode || ''} ${this.user.phone}` : '';
    const text = `👤 Contact Shared\nName: ${this.user.displayName}\nID: ${this.user.btalkId}${phone ? `\nPhone: ${phone}` : ''}\nJoin Link: ${origin}`;
    await this.api('/api/btalk/messages/send', {
      method: 'POST',
      body: { conversationId: this.activeConvId, kind: 'text', text, lang: this.user.speakLang || 'en' }
    });
    this.closeModal('shareContactChatModal');
    showToast('👤 Your Name & ID sent in chat!');
  },

  async sendContactCardInChat(idx) {
    const c = (this._shareChatContactsIndex || [])[idx];
    if (!c || !this.activeConvId) return;
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const phone = c.displayPhone || c.phone || '';
    const text = `👤 Contact Shared\nName: ${c.name}${phone ? `\nPhone: ${phone}` : ''}${c.btalkId ? `\nID: ${c.btalkId}` : ''}\nJoin Link: ${origin}`;
    await this.api('/api/btalk/messages/send', {
      method: 'POST',
      body: { conversationId: this.activeConvId, kind: 'text', text, lang: this.user?.speakLang || 'en' }
    });
    this.closeModal('shareContactChatModal');
    showToast(`👤 Sent ${c.name} in chat!`);
  },

  describeMessageBrief(m) {
    if (!m) return '';
    if (m.kind === 'image') return `🖼️ Photo${m.attachment?.name ? `: ${m.attachment.name}` : ''}`;
    if (m.kind === 'video') return `🎬 Video${m.attachment?.name ? `: ${m.attachment.name}` : ''}`;
    if (m.kind === 'audio' || m.kind === 'voice') return `🎵 Audio${m.attachment?.name ? `: ${m.attachment.name}` : ''}`;
    if (m.kind === 'file') return `📄 Document${m.attachment?.name ? `: ${m.attachment.name}` : ''}`;
    return m.text || `[${m.kind}]`;
  },

  copyMessagesList(msgs) {
    const valid = (msgs || []).filter((m) => m && !m.deletedAt);
    if (!valid.length) return;
    this.copiedMessages = valid.map((m) => ({
      id: m.id,
      kind: m.kind,
      text: m.text || '',
      lang: m.lang || 'bn',
      attachment: m.attachment ? { ...m.attachment } : null,
      senderName: m.senderName || ''
    }));
    const textLines = valid.map((m) => m.text || this.describeMessageBrief(m)).filter(Boolean).join('\n');
    if (textLines && typeof copyTextFallback === 'function') {
      copyTextFallback(textLines);
    }
    this.renderPasteCopiedBar();
    showToast(
      valid.length === 1
        ? '📋 Copied! Open any chat to Paste & Send or tap Share.'
        : `📋 Copied ${valid.length} items! Open any chat to Paste & Send or tap Share.`
    );
  },

  copyMessageText(msgId) {
    const m = this.messages.find((x) => x.id === msgId);
    if (!m || m.deletedAt) return;
    this.copyMessagesList([m]);
  },

  copySelectedMessages() {
    const selected = this.messages.filter((m) => !m.deletedAt && this.selectedMsgIds.has(m.id));
    if (!selected.length) return showToast('Select at least one message first.');
    this.copyMessagesList(selected);
    this.clearMessageSelection();
  },

  renderPasteCopiedBar() {
    const bar = document.getElementById('btPasteCopiedBar');
    const txt = document.getElementById('btPasteCopiedText');
    if (!bar) return;
    const items = this.copiedMessages || [];
    if (!items.length || !this.activeConvId) {
      bar.classList.add('hidden');
      return;
    }
    if (txt) {
      txt.textContent = items.length === 1
        ? `📋 Copied: ${this.describeMessageBrief(items[0]).slice(0, 44)}`
        : `📋 ${items.length} copied items ready to send`;
    }
    bar.classList.remove('hidden');
  },

  clearCopiedMessages() {
    this.copiedMessages = [];
    this.renderPasteCopiedBar();
  },

  async pasteCopiedMessagesHere() {
    if (!this.activeConvId || !this.copiedMessages?.length) return;
    const items = [...this.copiedMessages];
    let sent = 0;
    for (const m of items) {
      const { ok } = await this.api('/api/btalk/messages/send', {
        method: 'POST',
        body: {
          conversationId: this.activeConvId,
          kind: m.kind || 'text',
          text: m.text || '',
          lang: m.lang || this.user?.speakLang || 'bn',
          attachment: m.attachment || null,
          forwardedFrom: m.senderName || null
        }
      });
      if (ok) sent += 1;
    }
    this.clearCopiedMessages();
    if (sent > 0) showToast(`✅ Sent ${sent} copied item${sent > 1 ? 's' : ''}!`);
  },

  getForwardCandidates() {
    const list = [];
    const seenConvIds = new Set();
    const seenUserIds = new Set();
    const seenSavedIds = new Set();

    for (const c of this.conversations || []) {
      seenConvIds.add(c.id);
      if (c.type === 'direct' && c.otherUser?.id) seenUserIds.add(c.otherUser.id);
      if (c.savedContactId) seenSavedIds.add(c.savedContactId);
      list.push({
        key: `conv:${c.id}`,
        name: c.title || 'Chat',
        sub: c.type === 'group' ? 'Group Chat' : (c.otherUser?.btalkId || c.savedPhone || 'Chat'),
        avatarDataUrl: c.type === 'direct' ? (c.otherUser?.avatarDataUrl || '') : '',
        isGroup: c.type === 'group',
        target: { conversationId: c.id }
      });
    }

    for (const sc of this.savedContacts || []) {
      if (seenSavedIds.has(sc.id)) continue;
      if (sc.user?.id && seenUserIds.has(sc.user.id)) continue;
      seenSavedIds.add(sc.id);
      if (sc.user?.id) seenUserIds.add(sc.user.id);
      list.push({
        key: `saved:${sc.id}`,
        name: sc.name || 'Saved Contact',
        sub: sc.phone || sc.user?.btalkId || 'Saved Contact',
        avatarDataUrl: sc.user?.avatarDataUrl || '',
        isGroup: false,
        target: { savedContactId: sc.id, targetUserId: sc.user?.id || '' }
      });
    }

    for (const rel of this.contacts?.accepted || []) {
      const u = rel.user;
      if (!u || seenUserIds.has(u.id)) continue;
      seenUserIds.add(u.id);
      list.push({
        key: `usr:${u.id}`,
        name: u.displayName || 'BTalk Contact',
        sub: u.btalkId || u.phone || 'BTalk Contact',
        avatarDataUrl: u.avatarDataUrl || '',
        isGroup: false,
        target: { targetUserId: u.id }
      });
    }

    return list;
  },

  openForwardModal(msgId = null) {
    let msgs = [];
    if (msgId) {
      const m = this.messages.find((x) => x.id === msgId && !x.deletedAt);
      if (m) msgs = [m];
    } else if (this.selectedMsgIds.size > 0) {
      msgs = this.messages.filter((m) => !m.deletedAt && this.selectedMsgIds.has(m.id));
    } else {
      const latest = [...this.messages].reverse().find((m) => !m.deletedAt);
      if (latest) msgs = [latest];
    }
    if (!msgs.length) return showToast('Select a message, photo, or video to share.');

    this.forwardMsg = msgs[0];
    this.forwardMsgIds = msgs.map((m) => m.id);
    this.forwardSelectedKeys = new Set();
    this._forwardCandidates = this.getForwardCandidates();

    const prev = document.getElementById('btForwardPreview');
    if (prev) {
      prev.textContent = msgs.length === 1
        ? `Sharing: ${this.describeMessageBrief(msgs[0]).slice(0, 75)}`
        : `Sharing ${msgs.length} selected items (${msgs.map((m) => this.describeMessageBrief(m).slice(0, 22)).slice(0, 3).join(', ')}${msgs.length > 3 ? '…' : ''})`;
    }
    const searchEl = document.getElementById('btForwardSearchInput');
    if (searchEl) searchEl.value = '';
    this.renderForwardTargetList();
    document.getElementById('forwardModal')?.classList.remove('hidden');
  },

  renderForwardTargetList() {
    const listEl = document.getElementById('btForwardTargetList');
    const badgeEl = document.getElementById('btForwardLimitBadge');
    const namesEl = document.getElementById('btForwardSelectedNames');
    const sendBtn = document.getElementById('btForwardSendBtn');
    const q = (document.getElementById('btForwardSearchInput')?.value || '').trim().toLowerCase();
    const candidates = this._forwardCandidates || [];
    const filtered = q
      ? candidates.filter((c) => c.name.toLowerCase().includes(q) || String(c.sub || '').toLowerCase().includes(q))
      : candidates;

    const selCount = this.forwardSelectedKeys.size;
    if (badgeEl) badgeEl.textContent = `${selCount} / 5`;

    const selItems = candidates.filter((c) => this.forwardSelectedKeys.has(c.key));
    if (namesEl) {
      namesEl.textContent = selItems.length
        ? selItems.map((c) => c.name).join(', ')
        : 'Select 1–5 recipients';
    }
    if (sendBtn) {
      sendBtn.disabled = selCount === 0;
      sendBtn.classList.toggle('ready', selCount > 0);
    }

    if (!listEl) return;
    if (!filtered.length) {
      listEl.innerHTML = `<div class="small-muted" style="padding:14px;text-align:center;">No matching contacts or chats found.</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((c) => {
      const checked = this.forwardSelectedKeys.has(c.key);
      const avHtml = c.avatarDataUrl
        ? `<img src="${escapeHtml(c.avatarDataUrl)}" alt="">`
        : escapeHtml(getInitials(c.name));
      return `
        <button type="button" class="bt-fwd-row ${checked ? 'selected' : ''}" onclick="BTalkApp.toggleForwardTarget('${escapeHtml(c.key)}')">
          <div class="bt-avatar ${c.isGroup ? 'group' : ''}" style="width:38px;height:38px;font-size:0.8rem;">${avHtml}</div>
          <div style="min-width:0;flex:1;text-align:left;">
            <div class="bt-conv-name">${escapeHtml(c.name)}</div>
            <div class="bt-conv-preview">${escapeHtml(c.sub)}</div>
          </div>
          <span class="bt-fwd-check ${checked ? 'checked' : ''}">${checked ? '✓' : ''}</span>
        </button>
      `;
    }).join('');
  },

  toggleForwardTarget(key) {
    if (this.forwardSelectedKeys.has(key)) {
      this.forwardSelectedKeys.delete(key);
    } else {
      if (this.forwardSelectedKeys.size >= 5) {
        showToast('⚠️ Maximum 5 contacts allowed at once (Govt. forward limit)');
        return;
      }
      this.forwardSelectedKeys.add(key);
    }
    this.renderForwardTargetList();
  },

  async confirmForwardSelected() {
    const keys = Array.from(this.forwardSelectedKeys);
    if (!keys.length || !this.forwardMsgIds?.length) return;
    const targets = (this._forwardCandidates || [])
      .filter((c) => this.forwardSelectedKeys.has(c.key))
      .map((c) => c.target);
    if (!targets.length) return;

    const sendBtn = document.getElementById('btForwardSendBtn');
    if (sendBtn) sendBtn.disabled = true;

    const { ok, data } = await this.api('/api/btalk/messages/forward', {
      method: 'POST',
      body: { messageIds: this.forwardMsgIds, targets }
    });
    if (sendBtn) sendBtn.disabled = false;
    if (!ok) return showToast(data?.error || 'Could not share messages');

    this.closeModal('forwardModal');
    this.clearMessageSelection();
    await this.loadConversations();
    const convIds = Array.isArray(data?.conversationIds) ? data.conversationIds : [];
    showToast(`✅ Shared ${data.messageCount || this.forwardMsgIds.length} item(s) to ${data.recipientCount || targets.length} contact(s)!`);
    if (convIds.length === 1 && convIds[0] !== this.activeConvId) {
      await this.openConversation(convIds[0]);
    }
  },

  async confirmForward(targetConvId) {
    if (!this.forwardMsg) return;
    this.forwardMsgIds = [this.forwardMsg.id];
    this.forwardSelectedKeys = new Set([`conv:${targetConvId}`]);
    this._forwardCandidates = [{ key: `conv:${targetConvId}`, name: 'Chat', target: { conversationId: targetConvId } }];
    return this.confirmForwardSelected();
  },

  formatMessageTextWithLinks(rawText) {
    const escaped = escapeHtml(String(rawText || ''));
    return escaped.replace(/(https?:\/\/[^\s<]+)/gi, (url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="bt-chat-link" onclick="event.stopPropagation()">${url}</a>`;
    });
  },

  detectAppDownloadLink(rawText) {
    const txt = String(rawText || '');
    const m = txt.match(/https?:\/\/[^\s]+/i);
    if (!m) return null;
    const url = m[0];
    if (/bmeet(?:-latest|-v[0-9.]+)?\.apk|\/get-bmeet/i.test(url)) {
      return { app: 'bmeet', url };
    }
    if (/btalk(?:-latest|-v[0-9.]+)?\.apk|\/get-btalk/i.test(url)) {
      return { app: 'btalk', url };
    }
    return null;
  },

  getShareableAppDownloadInfo(app = 'bmeet') {
    const target = app === 'btalk' ? 'btalk' : 'bmeet';
    const isHttpsPublic = typeof window !== 'undefined'
      && window.location.protocol === 'https:'
      && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '');
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : (typeof window !== 'undefined' ? window.location.origin : '');
    const hasPublicHttps = isHttpsPublic || (origin.startsWith('https://') && !origin.includes('localhost'));

    let url;
    if (hasPublicHttps) {
      url = target === 'btalk' ? `${origin}/get-btalk` : `${origin}/get-bmeet`;
    } else {
      // Universal public direct APK download URL so anyone on 4G/5G/Wi-Fi anywhere can download immediately!
      url = target === 'btalk'
        ? (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.PUBLIC_BTALK_APK_URL) || 'https://github.com/BMeet1983/BMeet/raw/main/releases/BTalk-latest.apk'
        : (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.PUBLIC_BMEET_APK_URL) || 'https://github.com/BMeet1983/BMeet/raw/main/releases/BMeet-latest.apk';
    }
    const appTitle = target === 'btalk' ? 'BTalk' : 'BMeet';
    const message = target === 'btalk'
      ? `💬 BTalk অ্যাপ ডাউনলোড করুন (বাংলা/হিন্দি/ইংরেজি লাইভ চ্যাট ও ভিডিও কল):\n${url}`
      : `📹 BMeet অ্যাপ ডাউনলোড করুন (HD ভিডিও মিটিং ও লাইভ ভয়েস ট্রান্সলেশন — Bright Career Technology):\n${url}`;
    return { app: target, appTitle, url, message };
  },

  openAppDownloadShareModal(defaultApp = 'bmeet') {
    this._appShareTarget = defaultApp === 'btalk' ? 'btalk' : 'bmeet';
    this.selectAppShareTarget(this._appShareTarget);
    document.getElementById('btAppShareModal')?.classList.remove('hidden');
  },

  selectAppShareTarget(app) {
    this._appShareTarget = app === 'btalk' ? 'btalk' : 'bmeet';
    const info = this.getShareableAppDownloadInfo(this._appShareTarget);
    document.getElementById('btShareTabBmeet')?.classList.toggle('active', this._appShareTarget === 'bmeet');
    document.getElementById('btShareTabBtalk')?.classList.toggle('active', this._appShareTarget === 'btalk');
    const inp = document.getElementById('btAppShareUrlInput');
    if (inp) inp.value = info.url;
    const desc = document.getElementById('btAppShareDesc');
    if (desc) {
      desc.innerHTML = `যাকেই এই লিংক পাঠাবেন, লিংকে ক্লিক করলেই সরাসরি <strong>${info.appTitle} অ্যাপ</strong> ডাউনলোড হয়ে যাবে (WhatsApp, Telegram বা BTalk বেছে নিন):`;
    }
  },

  copyAppDownloadLink() {
    const info = this.getShareableAppDownloadInfo(this._appShareTarget || 'bmeet');
    if (typeof copyTextFallback === 'function') copyTextFallback(info.message);
    showToast(`📋 ${info.appTitle} download link copied!`);
  },

  async shareAppDownloadVia(platform) {
    const info = this.getShareableAppDownloadInfo(this._appShareTarget || 'bmeet');
    if (platform === 'whatsapp') {
      this.closeModal('btAppShareModal');
      window.open(`https://wa.me/?text=${encodeURIComponent(info.message)}`, '_blank');
      showToast(`💬 Opening WhatsApp to share ${info.appTitle} link...`);
      return;
    }
    if (platform === 'telegram') {
      this.closeModal('btAppShareModal');
      window.open(`https://t.me/share/url?url=${encodeURIComponent(info.url)}&text=${encodeURIComponent(info.message)}`, '_blank');
      showToast(`✈️ Opening Telegram to share ${info.appTitle} link...`);
      return;
    }
    if (platform === 'btalk-chat') {
      this.closeModal('btAppShareModal');
      if (this.activeConvId) {
        const { ok, data } = await this.api('/api/btalk/messages/send', {
          method: 'POST',
          body: {
            conversationId: this.activeConvId,
            kind: 'text',
            text: info.message,
            lang: this.user?.speakLang || 'bn'
          }
        });
        if (!ok) return showToast(data?.error || 'Could not send download link');
        showToast(`💜 ${info.appTitle} download link sent in BTalk chat!`);
      } else {
        this.copyAppDownloadLink();
        showToast('💜 Open any BTalk chat to send the copied download link!');
      }
      return;
    }
    if (platform === 'download-now') {
      this.closeModal('btAppShareModal');
      if (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.downloadLatestApk === 'function') {
        BMeetAndroid.downloadLatestApk(info.app);
      } else {
        window.open(info.url, '_blank');
      }
      return;
    }
    // Native Android / Mobile Share Sheet (shows WhatsApp, Telegram, BTalk, Facebook, SMS, etc.)
    if (navigator.share) {
      try {
        await navigator.share({ title: `Download ${info.appTitle} App`, text: info.message, url: info.url });
        this.closeModal('btAppShareModal');
        return;
      } catch (_) {}
    }
    this.copyAppDownloadLink();
  },

  // ==================== INVITE LINKS & VISUAL QR MATRIX ====================
  openInviteModal() {
    document.getElementById('btInviteResultBox')?.classList.add('hidden');
    document.getElementById('inviteQrModal')?.classList.remove('hidden');
  },

  async generateInviteLink() {
    const type = document.getElementById('btInviteType')?.value || 'contact';
    const expiresHours = Number(document.getElementById('btInviteHours')?.value || 72);
    const { ok, data } = await this.api('/api/btalk/invites/create', {
      method: 'POST',
      body: { type, expiresHours, maxUses: 20 }
    });
    if (!ok) return showToast(data.error || 'Could not create invite');
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const url = `${origin}/invite/${encodeURIComponent(data.invite.token)}`;
    document.getElementById('btGeneratedInviteUrl').value = url;
    document.getElementById('btInviteQrCaption').textContent = `${this.user.displayName} • ${this.user.btalkId} (${type.toUpperCase()})`;
    document.getElementById('btInviteResultBox')?.classList.remove('hidden');
    this.drawDeterministicCodeMatrix(document.getElementById('btInviteQrCanvas'), url);
    showToast('🔗 Secure expiring invite created!');
  },

  // Crisp visual identity matrix for offline/zero-dependency sharing card
  drawDeterministicCodeMatrix(canvas, text) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const modules = 21;
    const cell = Math.floor(size / modules);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#0A1F44';

    const drawFinder = (ox, oy) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          if (border || center) ctx.fillRect((ox + c) * cell, (oy + r) * cell, cell, cell);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(modules - 7, 0);
    drawFinder(0, modules - 7);

    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        const inFinder = (r < 8 && c < 8) || (r < 8 && c >= modules - 8) || (r >= modules - 8 && c < 8);
        if (inFinder) continue;
        const bit = ((hash ^ (r * 31 + c * 17) ^ text.charCodeAt((r * modules + c) % text.length)) >>> 0) % 3 === 0;
        if (bit) ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
  },

  async resolveInviteLanding(token) {
    const { ok, data } = await this.api(`/api/btalk/invites/resolve?token=${encodeURIComponent(token)}`);
    const modal = document.getElementById('inviteLandingModal');
    if (!ok || !data.invite) {
      showToast(data.error || 'Invitation link is invalid or expired.');
      return;
    }
    const inv = data.invite;
    document.getElementById('invLandTitle').textContent = inv.type === 'meeting'
      ? `📹 BMeet Meeting Invite (${inv.roomCode})`
      : `👋 BTalk Contact Invite`;
    document.getElementById('invLandDesc').textContent =
      `${inv.creator?.displayName || 'A Bimi user'} (${inv.creator?.btalkId || ''}) invited you to connect on Bimi Connect.`;

    const act = document.getElementById('invLandActions');
    let btns = '';
    if (inv.type === 'meeting' && inv.roomCode) {
      btns += `<button class="btn btn-teal" onclick="BTalkApp.closeModal('inviteLandingModal');openGreenRoom('${escapeHtml(inv.roomCode)}')">Join Meeting as Guest</button>`;
    }
    if (this.user) {
      btns += `<button class="btn btn-blue" onclick="BTalkApp.redeemInviteToken('${escapeHtml(token)}')">Connect on BTalk</button>`;
    } else {
      btns += `<button class="btn btn-blue" onclick="BTalkApp.closeModal('inviteLandingModal');switchBimiModule('btalk')">Sign In / Create Account to Connect</button>`;
    }
    act.innerHTML = btns;
    modal?.classList.remove('hidden');
  },

  async redeemInviteToken(token) {
    const { ok, data } = await this.api('/api/btalk/invites/accept', { method: 'POST', body: { token } });
    this.pendingInviteToken = null;
    this.closeModal('inviteLandingModal');
    if (!ok) return showToast(data.error || 'Could not accept invite');
    showToast('✅ Connected via invite link!');
    await Promise.all([this.loadContacts(), this.loadConversations()]);
    if (data.type === 'meeting' && data.roomCode) {
      openGreenRoom(data.roomCode);
    } else if (data.conversationId) {
      switchBimiModule('btalk');
      this.openConversation(data.conversationId);
    }
    try { history.replaceState({}, '', '/'); } catch (_) {}
  },

  // ==================== SCHEDULED BMEET MEETINGS ====================
  openScheduleModal() {
    if (!this.user) {
      showToast('Please sign in to your Bimi Connect account to schedule meetings.');
      switchBimiModule('btalk');
      return;
    }
    const dt = new Date(Date.now() + 3600 * 1000);
    const localIso = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    document.getElementById('btSchedTitle').value = '';
    document.getElementById('btSchedTime').value = localIso;
    document.getElementById('scheduleModal')?.classList.remove('hidden');
  },

  async saveScheduledMeeting() {
    const title = document.getElementById('btSchedTitle')?.value.trim();
    const scheduledFor = document.getElementById('btSchedTime')?.value;
    const waitingRoom = Boolean(document.getElementById('btSchedLobby')?.checked);
    const { ok, data } = await this.api('/api/btalk/meetings/schedule', {
      method: 'POST',
      body: { title, scheduledFor, waitingRoom }
    });
    if (!ok) return showToast(data.error || 'Could not schedule meeting');
    this.closeModal('scheduleModal');
    showToast(`📅 Scheduled "${title}" — Room ${data.meeting.roomCode}`);
    this.loadScheduledMeetings();
  },

  async loadScheduledMeetings() {
    if (!this.token) return this.renderHomeScheduled();
    const { ok, data } = await this.api('/api/btalk/meetings/scheduled');
    if (!ok) return;
    this.scheduledMeetings = data.meetings || [];
    this.renderHomeScheduled();
  },

  renderHomeScheduled() {
    const sec = document.getElementById('homeScheduledSection');
    const list = document.getElementById('homeScheduledList');
    if (!sec || !list) return;
    if (!this.user || !this.scheduledMeetings.length) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');
    list.innerHTML = this.scheduledMeetings.slice(0, 5).map((m) => `
      <div class="bt-sched-item">
        <div>
          <div style="font-weight:700;font-size:0.86rem;">${escapeHtml(m.title)}</div>
          <div style="font-size:0.74rem;color:var(--muted);">${escapeHtml(new Date(m.scheduledFor).toLocaleString())} • Room <strong>${escapeHtml(m.roomCode)}</strong></div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-teal btn-xs" onclick="openGreenRoom('${escapeHtml(m.roomCode)}')">Join</button>
          <button class="btn btn-outline btn-xs" onclick="copyTextFallback((typeof BMeetAndroid!=='undefined'?BMeetAndroid.getPublicOrigin():window.location.origin) + '/room/${escapeHtml(m.roomCode)}');showToast('🔗 Link copied!')">Copy Link</button>
        </div>
      </div>
    `).join('');
  },

  // ==================== BIMI SMART NOTES (CONSENT-GATED) ====================
  async openSmartNotesGenerator() {
    const consent = confirm(
      'Bimi Smart Notes Notice & Consent:\n\nGenerating AI Meeting Summary, Decisions & Action Items sends the meeting transcript/notes to the Bimi processing service. Ensure all participants are notified and consent. Continue?'
    );
    if (!consent) return;

    const lines = [
      ...(AppState.transcript || []).map((t) => ({ time: t.time, speaker: t.speaker, text: t.originalText })),
      ...(AppState.notes || []).map((n) => ({ time: n.time, speaker: n.speaker, text: n.text }))
    ];
    const targetLang = AppState.listenLang || 'en';
    const { ok, data } = await this.api('/api/btalk/smart-notes/generate', {
      method: 'POST',
      body: { lines, targetLang, roomCode: AppState.roomCode, consentConfirmed: true }
    });
    if (!ok) return showToast(data.error || 'Could not generate Smart Notes');
    const sn = data.smartNotes;
    const box = document.getElementById('smartNotesSummaryBox');
    if (box) {
      box.classList.remove('hidden');
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>✨ Bimi Smart Notes (${escapeHtml(sn.targetLang.toUpperCase())})</strong>
          <button class="btn btn-teal btn-xxs" onclick="BTalkApp.downloadSmartNotes()">📥 .md</button>
        </div>
        <div><strong>Summary:</strong> ${escapeHtml(sn.summary)}</div>
        <div style="margin-top:6px;"><strong>Key Decisions:</strong><br>${sn.decisions.map((d) => `• ${escapeHtml(d.translated)}`).join('<br>') || 'None yet'}</div>
        <div style="margin-top:6px;"><strong>Action Items:</strong><br>${sn.actionItems.map((a) => `• [${escapeHtml(a.owner)}] ${escapeHtml(a.translated)}`).join('<br>') || 'None yet'}</div>
      `;
    }
    this._lastSmartNotes = sn;
    showToast('✨ Bimi Smart Notes generated!');
  },

  downloadSmartNotes() {
    const sn = this._lastSmartNotes;
    if (!sn) return;
    const md = [
      `# Bimi Smart Notes — Room ${sn.roomCode}`,
      `Generated: ${new Date(sn.generatedAt).toLocaleString()} | Language: ${sn.targetLang.toUpperCase()}`,
      '',
      '## Summary',
      sn.summary,
      '',
      '## Important Decisions',
      ...(sn.decisions.map((d) => `- **${d.speaker}**: ${d.translated}`)),
      '',
      '## Action Items',
      ...(sn.actionItems.map((a) => `- [ ] **${a.owner}**: ${a.translated}`))
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Bimi_Smart_Notes_${sn.roomCode}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },

  // ==================== PROFILE, COMPLIANCE & ADMIN DASHBOARD ====================
  openProfileModal() {
    if (!this.user) {
      switchBimiModule('btalk');
      showToast('Sign in to access your profile & account settings');
      return;
    }
    if (typeof BimiShell !== 'undefined') {
      BimiShell.navigate('profile');
      return;
    }
    this.renderMyProfilePage('profileModalBody');
    document.getElementById('profileModal')?.classList.remove('hidden');
  },

  renderMyProfilePage(targetElId = 'myProfilePageBody') {
    const body = document.getElementById(targetElId);
    if (!body) return;
    if (!this.user) {
      body.innerHTML = `<div class="center-text" style="padding:20px;"><p class="small-muted">Please sign in first to view your Profile, Account &amp; PIN settings.</p><button class="btn btn-teal btn-sm" onclick="BimiShell.openModule('bitk')">Sign In →</button></div>`;
      return;
    }
    this.pendingAvatarDataUrl = null;
    const u = this.user;
    const pct = Math.min(100, Math.round(((u.translationUsedChars || 0) / (u.translationQuotaChars || 25000)) * 100));
    const visOpt = (cur) => `
      <option value="everyone" ${cur === 'everyone' ? 'selected' : ''}>Everyone</option>
      <option value="contacts" ${cur === 'contacts' ? 'selected' : ''}>My Contacts Only</option>
      <option value="nobody" ${cur === 'nobody' ? 'selected' : ''}>Nobody (Private)</option>
    `;
    body.innerHTML = `
      <div class="bt-contact-card" style="margin-top:4px;">
        <div class="prof-photo-row">
          <div class="prof-photo-preview" id="profAvatarPreview">
            ${u.avatarDataUrl ? `<img src="${escapeHtml(u.avatarDataUrl)}" alt="">` : escapeHtml(getInitials(u.displayName))}
          </div>
          <div>
            <div style="font-weight:800;font-size:1.02rem;">${escapeHtml(u.displayName)} ${u.verified ? '✓' : ''} ${u.role === 'admin' ? '<span class="badge-mini">Admin</span>' : ''}</div>
            <div style="font-size:0.78rem;color:var(--muted);">
              ID: <strong>${escapeHtml(u.btalkId)}</strong> • ${escapeHtml((u.countryCode || '+91') + ' ' + (u.phone || ''))}
            </div>
            <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;">
              <label class="btn btn-outline btn-xxs" style="margin:0;cursor:pointer;">
                📷 Change Photo
                <input type="file" accept="image/*" class="hidden" onchange="BTalkApp.handleProfilePhotoSelect(event)">
              </label>
              ${u.avatarDataUrl ? `<button type="button" class="btn btn-outline btn-xxs" onclick="BTalkApp.removeProfilePhoto()">Remove</button>` : ''}
              <button type="button" class="btn btn-outline btn-xxs" onclick="BTalkApp.copyMyId()">📋 Copy ID</button>
            </div>
          </div>
        </div>
      </div>

      <!-- SECTION 1: PERSONAL PROFILE DETAILS (Name, Phone Number, Email, Bio, Languages) -->
      <div class="privacy-box-card">
        <div style="font-weight:800;font-size:0.88rem;margin-bottom:8px;">📝 Profile Details</div>
        <div class="bt-grid-2">
          <div class="bt-form-row">
            <label for="profName">BTalk / Chat Name</label>
            <input type="text" id="profName" value="${escapeHtml(u.displayName)}">
          </div>
          <div class="bt-form-row">
            <label for="profFullName">Your Full Name</label>
            <input type="text" id="profFullName" value="${escapeHtml(u.fullName || u.displayName)}">
          </div>
          <div class="bt-form-row">
            <label for="profPhone">Phone Number</label>
            <div class="bt-phone-group">
              <input type="text" id="profCC" value="${escapeHtml(u.countryCode || '+91')}" maxlength="5">
              <input type="tel" id="profPhone" value="${escapeHtml(u.phone || '')}" placeholder="10-digit mobile">
            </div>
          </div>
          <div class="bt-form-row">
            <label for="profEmail">Email ID</label>
            <input type="email" id="profEmail" value="${escapeHtml(u.email || '')}" placeholder="name@example.com">
          </div>
          <div class="bt-form-row">
            <label for="profUser">Username</label>
            <input type="text" id="profUser" value="${escapeHtml(u.username)}">
          </div>
          <div class="bt-form-row">
            <label for="profBio">About / Bio</label>
            <input type="text" id="profBio" value="${escapeHtml(u.bio || '')}" placeholder="Available on BTalk">
          </div>
          <div class="bt-form-row">
            <label for="profSpeak">Default Write / Speak Language</label>
            <select id="profSpeak">${this.langOptionsHtml(u.speakLang)}</select>
          </div>
          <div class="bt-form-row">
            <label for="profListen">Default Read / Hear Language</label>
            <select id="profListen">${this.langOptionsHtml(u.listenLang)}</select>
          </div>
        </div>
        <button class="btn btn-teal btn-sm full-w" style="margin-top:6px;" onclick="BTalkApp.saveProfile()">💾 Save Profile Details</button>
      </div>

      <!-- SECTION 2: SECURITY PIN SETTING (4-6 Digit App Lock PIN) -->
      <div class="privacy-box-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <div style="font-weight:800;font-size:0.88rem;">🔐 Security PIN Setting</div>
          <span class="wa-status-chip ${u.appLockEnabled ? 'registered' : 'invite'}">${u.appLockEnabled ? '🔒 PIN Active' : '🔓 PIN Off'}</span>
        </div>
        <div class="small-muted" style="margin-bottom:8px;">Protect your BTalk chats, calls &amp; private contacts with a 4–6 digit Security PIN lock.</div>
        <div class="copy-row" style="margin-bottom:8px;">
          <input type="password" id="profPinInput" inputmode="numeric" maxlength="6" placeholder="Enter new 4–6 digit PIN">
          <button type="button" class="btn btn-blue btn-xs" onclick="BTalkApp.saveSecurityPin()">Save PIN</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${u.appLockEnabled ? `<button type="button" class="btn btn-teal btn-xs" onclick="BTalkApp.lockAppWithPin()">🔒 Lock App Now</button>` : ''}
          ${u.appLockEnabled ? `<button type="button" class="btn btn-outline btn-xs" onclick="BTalkApp.disableSecurityPin()">🔓 Disable PIN</button>` : ''}
        </div>
      </div>

      <!-- SECTION 3: ACCOUNT & PRIVACY SETTINGS -->
      <div class="privacy-box-card">
        <div style="font-weight:800;font-size:0.88rem;margin-bottom:8px;">⚙️ Account &amp; Privacy Settings</div>
        <div class="bt-form-row">
          <label for="profAssistMode">♿ Accessibility Mode (বোবা / অন্ধ সহায়তা)</label>
          <select id="profAssistMode">
            <option value="standard" ${(u.assistMode || 'standard') === 'standard' ? 'selected' : ''}>Standard Mode</option>
            <option value="text-assist" ${u.assistMode === 'text-assist' ? 'selected' : ''}>✍️ Text &amp; Captions (Non-Speaking / Deaf)</option>
            <option value="voice-assist" ${u.assistMode === 'voice-assist' ? 'selected' : ''}>🔊 Voice-First (Blind / Visually Impaired)</option>
          </select>
        </div>
        <div class="bt-grid-2">
          <div class="bt-form-row">
            <label for="profPhotoVis">Profile Picture Visibility</label>
            <select id="profPhotoVis">${visOpt(u.profilePhotoVisibility || 'everyone')}</select>
          </div>
          <div class="bt-form-row">
            <label for="profPhoneVisSelect">Phone Number Visibility</label>
            <select id="profPhoneVisSelect">${visOpt(u.phoneVisibility || (u.phoneVisible ? 'everyone' : 'nobody'))}</select>
          </div>
          <div class="bt-form-row">
            <label for="profOnlineVis">Online &amp; Last Seen</label>
            <select id="profOnlineVis">${visOpt(u.onlineVisibility || 'everyone')}</select>
          </div>
          <div class="bt-form-row">
            <label for="profBioVis">About / Bio Visibility</label>
            <select id="profBioVis">${visOpt(u.bioVisibility || 'everyone')}</select>
          </div>
        </div>
        <label class="bt-check"><input type="checkbox" id="profSyncEnabled" ${u.contactSyncEnabled ? 'checked' : ''}><span>Enable Phone Contact Synchronization</span></label>
        <label class="bt-check"><input type="checkbox" id="profDiscovery" ${u.contactDiscoveryEnabled !== false ? 'checked' : ''}><span>Allow people with my phone number to discover me</span></label>
        <label class="bt-check"><input type="checkbox" id="profTrConsent" ${u.translationConsent ? 'checked' : ''}><span>Enable real-time AI voice &amp; chat translation</span></label>
        <label class="bt-check"><input type="checkbox" id="profAccess" ${u.accessibilityMode ? 'checked' : ''}><span>Accessibility Mode (larger readable text)</span></label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button type="button" class="btn btn-blue btn-xs" onclick="BTalkApp.saveProfile()">💾 Save Account Settings</button>
          <button type="button" class="btn btn-outline btn-xs" onclick="BimiShell.navigate('settings')">⚙️ App Settings</button>
          <button type="button" class="btn btn-danger btn-xs" onclick="BimiShell.revokeAndDeleteSyncedContacts()">🔒 Revoke &amp; Delete Synced Contacts</button>
        </div>
      </div>

      <div class="bt-legal-box" style="margin-top:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>🌐 Live Translation Usage (${escapeHtml((u.plan || 'free').toUpperCase())})</strong>
          <span>${(u.translationUsedChars || 0).toLocaleString()} / ${(u.translationQuotaChars || 25000).toLocaleString()} chars</span>
        </div>
        <div class="bt-meter-bar"><div class="bt-meter-fill" style="width:${pct}%;"></div></div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
        <button class="btn btn-outline btn-xs" onclick="BimiShell.goBack()">← Back to Chats</button>
        <button class="btn btn-outline btn-xs" onclick="BTalkApp.openLegalModal()">🛡️ Privacy &amp; Legal</button>
        <button class="btn btn-outline btn-xs" onclick="BTalkApp.exportMyData()">📥 Export Data</button>
        <button class="btn btn-outline btn-xs" onclick="BTalkApp.submitGrievance()">📨 Report</button>
        <button class="btn btn-outline btn-xs" onclick="BTalkApp.logout()">🚪 Sign Out</button>
        <button class="btn btn-danger btn-xs" onclick="BTalkApp.deleteMyAccount()">🗑️ Delete Account</button>
      </div>
    `;
  },

  async saveSecurityPin() {
    const pin = document.getElementById('profPinInput')?.value.trim() || '';
    const { ok, data } = await this.api('/api/btalk/me/pin-set', {
      method: 'POST',
      body: { enabled: true, pin }
    });
    if (!ok) return showToast(data.error || 'PIN must be 4–6 digits');
    if (this.user) this.user.appLockEnabled = true;
    sessionStorage.setItem('btalk_pin_unlocked', '1');
    showToast('🔐 Security PIN enabled!');
    this.renderMyProfilePage();
  },

  async disableSecurityPin() {
    if (!confirm('Disable BTalk Security PIN lock?')) return;
    const { ok, data } = await this.api('/api/btalk/me/pin-set', {
      method: 'POST',
      body: { enabled: false }
    });
    if (!ok) return showToast(data.error || 'Could not disable PIN');
    if (this.user) this.user.appLockEnabled = false;
    showToast('🔓 Security PIN disabled');
    this.renderMyProfilePage();
  },

  lockAppWithPin() {
    sessionStorage.removeItem('btalk_pin_unlocked');
    const inp = document.getElementById('btPinUnlockInput');
    if (inp) inp.value = '';
    document.getElementById('btPinUnlockErr')?.classList.add('hidden');
    document.getElementById('btPinLockOverlay')?.classList.remove('hidden');
    setTimeout(() => inp?.focus(), 80);
  },

  async verifyUnlockPin() {
    const pin = document.getElementById('btPinUnlockInput')?.value.trim() || '';
    const errEl = document.getElementById('btPinUnlockErr');
    const { ok, data } = await this.api('/api/btalk/me/pin-verify', {
      method: 'POST',
      body: { pin }
    });
    if (!ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Incorrect PIN';
        errEl.classList.remove('hidden');
      }
      return;
    }
    sessionStorage.setItem('btalk_pin_unlocked', '1');
    document.getElementById('btPinLockOverlay')?.classList.add('hidden');
    showToast('🔓 BTalk unlocked!');
  },

  handleProfilePhotoSelect(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        this.pendingAvatarDataUrl = dataUrl;
        const prev = document.getElementById('profAvatarPreview');
        if (prev) prev.innerHTML = `<img src="${dataUrl}" alt="">`;
        showToast('📷 Profile photo ready! Tap Save Profile to apply.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  },

  removeProfilePhoto() {
    this.pendingAvatarDataUrl = '';
    const prev = document.getElementById('profAvatarPreview');
    if (prev && this.user) prev.textContent = getInitials(this.user.displayName);
    showToast('Photo cleared. Tap Save Profile to confirm.');
  },

  langOptionsHtml(selected) {
    return Object.entries(VOICE_LANGS)
      .map(([k, v]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${v.name} (${v.code})</option>`)
      .join('');
  },

  async saveProfile() {
    const phoneVisibility = document.getElementById('profPhoneVisSelect')?.value || 'nobody';
    const payload = {
      displayName: document.getElementById('profName')?.value.trim(),
      fullName: document.getElementById('profFullName')?.value.trim(),
      countryCode: document.getElementById('profCC')?.value.trim(),
      phone: document.getElementById('profPhone')?.value.trim(),
      email: document.getElementById('profEmail')?.value.trim(),
      username: document.getElementById('profUser')?.value.trim(),
      bio: document.getElementById('profBio')?.value.trim(),
      speakLang: document.getElementById('profSpeak')?.value,
      listenLang: document.getElementById('profListen')?.value,
      phoneVisibility,
      phoneVisible: phoneVisibility === 'everyone',
      profilePhotoVisibility: document.getElementById('profPhotoVis')?.value || 'everyone',
      onlineVisibility: document.getElementById('profOnlineVis')?.value || 'everyone',
      bioVisibility: document.getElementById('profBioVis')?.value || 'everyone',
      contactSyncEnabled: Boolean(document.getElementById('profSyncEnabled')?.checked),
      contactDiscoveryEnabled: Boolean(document.getElementById('profDiscovery')?.checked),
      translationConsent: Boolean(document.getElementById('profTrConsent')?.checked),
      accessibilityMode: Boolean(document.getElementById('profAccess')?.checked),
      assistMode: document.getElementById('profAssistMode')?.value || 'standard'
    };
    if (this.pendingAvatarDataUrl !== null) {
      payload.avatarDataUrl = this.pendingAvatarDataUrl;
    }
    const { ok, data } = await this.api('/api/btalk/me/update', {
      method: 'POST',
      body: payload
    });
    if (!ok) return showToast(data.error || 'Could not update profile');
    this.pendingAvatarDataUrl = null;
    await this.refreshMe();
    if (typeof BimiShell !== 'undefined') BimiShell.updateContactSyncControlsUi();
    if (typeof applyAssistModeUI === 'function') applyAssistModeUI(this.user.assistMode || 'standard', false);
    this.closeModal('profileModal');
    showToast('✅ Profile & Privacy settings saved across BMeet & BTalk!');
  },

  copyMyId() {
    if (!this.user) return;
    copyTextFallback(this.user.btalkId);
    showToast(`📋 Copied BTalk ID: ${this.user.btalkId}`);
  },

  exportMyData() {
    const rel = `/api/btalk/me/export?token=${encodeURIComponent(this.token)}`;
    const target = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.resolveUrl === 'function')
      ? BMeetAndroid.resolveUrl(rel)
      : rel;
    window.open(target, '_blank');
  },

  async deleteMyAccount() {
    if (!confirm('Permanently delete your Bimi Connect account and erase personal identifiers under DPDP? This cannot be undone.')) return;
    const { ok } = await this.api('/api/btalk/me/delete', { method: 'POST' });
    if (ok) {
      this.clearSession();
      this.closeModal('profileModal');
      showToast('Account deleted per DPDP Right to Erasure.');
    }
  },

  async reportActiveChat() {
    if (!this.activeConv) return;
    const reason = prompt('Report abuse or grievance for this conversation (describe the issue):');
    if (!reason) return;
    const { ok, data } = await this.api('/api/btalk/reports', {
      method: 'POST',
      body: {
        category: 'chat-abuse',
        conversationId: this.activeConv.id,
        targetUserId: this.activeConv.otherUser?.id || null,
        reason
      }
    });
    if (ok) showToast(`🛡️ Report logged (Ref: ${data.report.id})`);
  },

  async submitGrievance() {
    const reason = prompt('Enter your Grievance / Compliance inquiry for Bright Career Technology Grievance Officer:');
    if (!reason) return;
    const { ok, data } = await this.api('/api/btalk/reports', {
      method: 'POST',
      body: { category: 'grievance', reason }
    });
    if (ok) showToast(`📨 Grievance submitted (Ref: ${data.report.id})`);
  },

  openLegalModal() {
    document.getElementById('legalModal')?.classList.remove('hidden');
  },

  async openAdminModal() {
    this.closeModal('profileModal');
    if (typeof BimiShell !== 'undefined') {
      BimiShell.navigate('admin');
      return;
    }
    const { ok, data } = await this.api('/api/btalk/admin/overview');
    if (!ok) return showToast(data.error || 'Admin access denied');
    const m = data.metrics;
    const body = document.getElementById('adminModalBody');
    body.innerHTML = `
      <div class="bt-kpi-grid">
        <div class="bt-kpi"><div class="bt-kpi-val">${m.registeredUsers}</div><div class="bt-kpi-lbl">Registered Users (${m.onlineUsers} online)</div></div>
        <div class="bt-kpi"><div class="bt-kpi-val">${m.activeBMeetRooms}</div><div class="bt-kpi-lbl">Active BMeet Rooms</div></div>
        <div class="bt-kpi"><div class="bt-kpi-val">${m.totalCallSessions}</div><div class="bt-kpi-lbl">Total Call Sessions</div></div>
        <div class="bt-kpi"><div class="bt-kpi-val">${m.translationCharsTotal.toLocaleString()}</div><div class="bt-kpi-lbl">Translated Chars (~$${m.estimatedTranslationUsd})</div></div>
      </div>

      <div class="bt-section-label">Users &amp; Plan Management</div>
      <div style="overflow-x:auto;">
        <table class="bt-table">
          <thead><tr><th>User</th><th>BTalk ID</th><th>Plan</th><th>Usage</th><th>Actions</th></tr></thead>
          <tbody>
            ${(data.users || []).map((u) => `
              <tr>
                <td><strong>${escapeHtml(u.displayName)}</strong> ${u.verified ? '✓' : ''}<br><small style="color:var(--muted);">@${escapeHtml(u.username)} • ${u.status}</small></td>
                <td>${escapeHtml(u.btalkId)}</td>
                <td>
                  <select onchange="BTalkApp.adminUpdateUser('${u.id}', { plan: this.value })" style="padding:4px 6px;font-size:0.76rem;">
                    <option value="free" ${u.plan === 'free' ? 'selected' : ''}>Free</option>
                    <option value="plus" ${u.plan === 'plus' ? 'selected' : ''}>Plus (₹99)</option>
                    <option value="business" ${u.plan === 'business' ? 'selected' : ''}>Business (₹299)</option>
                  </select>
                </td>
                <td>${(u.translationUsedChars || 0).toLocaleString()} chars</td>
                <td style="display:flex;gap:4px;flex-wrap:wrap;">
                  <button class="btn btn-outline btn-xxs" onclick="BTalkApp.adminUpdateUser('${u.id}', { verified: ${!u.verified} })">${u.verified ? 'Unverify' : 'Verify ✓'}</button>
                  <button class="btn btn-teal btn-xxs" onclick="BTalkApp.adminUpdateUser('${u.id}', { addBonusChars: 50000 })">+50k Cr</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="bt-section-label">Reports &amp; Grievances (${data.reports?.length || 0})</div>
      ${!(data.reports || []).length ? '<div class="small-muted">No reports submitted.</div>' : data.reports.map((r) => `
        <div class="bt-contact-card">
          <div>
            <strong>${escapeHtml(r.category)}</strong> (${escapeHtml(r.status)}) — <small>${escapeHtml(r.reporterName)}</small>
            <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(r.reason)}</div>
          </div>
          ${r.status !== 'resolved' ? `<button class="btn btn-teal btn-xxs" onclick="BTalkApp.adminResolveReport('${r.id}')">Resolve</button>` : '<span>✓</span>'}
        </div>
      `).join('')}
    `;
    document.getElementById('adminModal')?.classList.remove('hidden');
  },

  async adminUpdateUser(targetUserId, patch) {
    const { ok } = await this.api('/api/btalk/admin/user-update', {
      method: 'POST',
      body: { targetUserId, ...patch }
    });
    if (ok) {
      showToast('✅ User updated');
      this.openAdminModal();
    }
  },

  async adminResolveReport(reportId) {
    const { ok } = await this.api('/api/btalk/admin/report-update', {
      method: 'POST',
      body: { reportId, status: 'resolved' }
    });
    if (ok) {
      showToast('✅ Report resolved');
      this.openAdminModal();
    }
  },

  closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
  }
};

window.addEventListener('DOMContentLoaded', () => {
  BTalkApp.init();
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.bt-dd-wrap')) BTalkApp.closeAllMenus();
  });
});

// Native Lock-Screen Incoming Call handoff from BTalkCallService -> Swipe-to-Answer UI
window.__onNativeIncomingCall = function (jsonStr) {
  try {
    const payload = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
    if (payload && payload.call && typeof BTalkApp !== 'undefined') {
      BTalkApp.showIncomingCall(payload);
    }
  } catch (_) {}
};
