/* BMeet & BTalk — Mobile App Shell, Dynamic 5-Position Bottom Navigation, History Back System,
   Full-Screen WhatsApp-Style Contacts, Notifications, Settings, Unified Admin Panel & App Auto-Update
   Bright Career Technology Private Limited (BCT) */

const BimiShell = {
  appConfig: null,
  navCtx: 'main', // 'main' | 'bmit' | 'bitk'
  currentRoute: 'bmit-home',
  historyStack: [],
  syncedPhoneContacts: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('bmeet_saved_phone_contacts_v1') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch (_) { return []; }
  })(), // { name, phone, registered, user, saved }
  selectedContact: null,
  notifications: [],
  adminTab: 'overview',
  adminData: null,
  waitingSw: null,
  knownVersion: null,

  async init() {
    if (typeof BTalkApp !== 'undefined' && BTalkApp.readyPromise) {
      try { await BTalkApp.readyPromise; } catch (_) {}
    }
    await this.loadAppConfig();
    this.setupPwaAutoUpdate();
    this.setupPopState();
    this.restoreInitialRoute();
    this.renderMobileBottomNav();

    // Sync Settings dropdowns with current app state
    this.syncSettingsDropdowns();
  },

  // ==================== APP CONFIG & OFFICIAL BMeet & BTalk BRANDING ====================
  async loadAppConfig() {
    try {
      const r = await fetch('/api/btalk/app-config', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (d.config) {
          this.appConfig = d.config;
          this.applyAppConfig(d.config);
        }
      }
    } catch (_) {}
  },

  applyAppConfig(cfg) {
    if (!cfg) return;
    const appTitle = cfg.appName || 'BMeet & BTalk';
    const nameEl = document.getElementById('brandAppName');
    if (nameEl) nameEl.textContent = appTitle;
    document.title = `${appTitle} — BMeets, BTalk Chat & Voice AI`;

    const verEl = document.getElementById('settingsVersionMeta');
    if (verEl) verEl.textContent = `${appTitle} • Version ${cfg.pwa?.version || '2.1.0'} • Updated ${new Date(cfg.updatedAt || Date.now()).toLocaleDateString()}`;

    const bmitBtn = document.getElementById('navTabBMeet');
    const bitkBtn = document.getElementById('navTabBTalk');
    const cntBtn = document.getElementById('navTabContacts');
    if (bmitBtn) bmitBtn.classList.toggle('hidden', cfg.modules?.bmitEnabled === false);
    if (bitkBtn) bitkBtn.classList.toggle('hidden', cfg.modules?.bitkEnabled === false);
    if (cntBtn) cntBtn.classList.toggle('hidden', cfg.modules?.contactsEnabled === false);

    if (this.knownVersion && cfg.pwa?.version && cfg.pwa.version !== this.knownVersion && cfg.pwa?.autoUpdatePrompt !== false) {
      this.showUpdateBanner(`🆕 ${appTitle} v${cfg.pwa.version} is available!`);
    }
    if (cfg.pwa?.version) this.knownVersion = cfg.pwa.version;
    this.renderMobileBottomNav();
  },

  onAuthStateChanged() {
    this.renderMobileBottomNav();
    if (this.currentRoute === 'admin' || this.currentRoute === 'admin-login') {
      this.renderAdminAppView(this.currentRoute === 'admin-login' && (!BTalkApp.user || BTalkApp.user.role !== 'admin'));
    } else if (this.currentRoute === 'contacts') {
      this.renderFullContactsPage();
    } else if (this.currentRoute === 'notifications') {
      this.loadNotificationsPage();
    }
  },

  // ==================== GLOBAL HISTORY-AWARE ROUTING & BACK BUTTON SYSTEM ====================
  setupPopState() {
    window.addEventListener('popstate', (e) => {
      const state = e.state;
      if (state && state.route) {
        this.applyView(state.route, state.navCtx || 'main', false);
      } else {
        this.restoreInitialRoute(false);
      }
    });
  },

  restoreInitialRoute(push = false) {
    const path = window.location.pathname;
    const qs = new URLSearchParams(window.location.search);

    if (path === '/admin/login') {
      this.applyView('admin-login', 'main', push);
      return;
    }
    if (path === '/admin') {
      this.applyView('admin', 'main', push);
      return;
    }
    if (path === '/contacts') {
      this.applyView('contacts', 'main', push);
      return;
    }
    if (path === '/notifications') {
      this.applyView('notifications', 'main', push);
      return;
    }
    if (path === '/settings') {
      this.applyView('settings', 'main', push);
      return;
    }
    if (path === '/b2b' || path === '/bitk' || path === '/btalk' || ['b2b', 'bitk', 'btalk'].includes(qs.get('tab'))) {
      this.applyView('bitk-chats', 'bitk', push);
      return;
    }
    if (path === '/b2m' || path === '/bmit' || path === '/bmeet' || ['b2m', 'bmit', 'bmeet'].includes(qs.get('tab'))) {
      this.applyView('bmit-home', 'bmit', push);
      return;
    }

    // Open BMeet Home cleanly on "/" (never force an unexpected password/login prompt on initial open!)
    if (!path.startsWith('/room/') && !path.startsWith('/invite/') && !qs.get('room') && qs.get('source') !== 'pwa') {
      const saved = sessionStorage.getItem('bmbk_last_route');
      const savedCtx = sessionStorage.getItem('bmbk_last_ctx') || 'main';
      const isSignedIn = typeof BTalkApp !== 'undefined' && Boolean(BTalkApp.user);
      if (saved && ['contacts', 'notifications', 'settings'].includes(saved)) {
        this.applyView(saved, savedCtx, false);
        return;
      }
      if (saved === 'bitk-chats' && isSignedIn) {
        this.applyView(saved, savedCtx, false);
        return;
      }
    }
    this.applyView('bmit-home', 'main', false);
  },

  openModule(mod) {
    if (mod === 'bmit' || mod === 'bmeet' || mod === 'b2m') {
      if (this.appConfig?.modules?.bmitEnabled === false) return showToast('BMeet module is currently disabled by Admin.');
      this.navigate('bmit-home', { navCtx: 'bmit' });
    } else if (mod === 'bitk' || mod === 'btalk' || mod === 'b2b') {
      if (this.appConfig?.modules?.bitkEnabled === false) return showToast('BTalk module is currently disabled by Admin.');
      this.navigate('bitk-chats', { navCtx: 'bitk' });
    }
  },

  joinFromMobileCode() {
    const mobileInp = document.getElementById('mobileRoomCodeInput');
    const desktopInp = document.getElementById('homeRoomInput');
    const code = (mobileInp?.value || desktopInp?.value || 'BCT-2026').trim();
    if (desktopInp) desktopInp.value = code;
    if (typeof joinFromHome === 'function') joinFromHome();
    else if (typeof openGreenRoom === 'function') openGreenRoom(code || 'BCT-2026');
  },

  returnToMainNav() {
    this.navCtx = 'main';
    this.renderMobileBottomNav();
    const pill = document.getElementById('brandModulePill');
    if (pill) pill.textContent = 'Unified';
    showToast('Main Navigation');
  },

  navigate(route, opts = {}) {
    const nextCtx = opts.navCtx || (route.startsWith('bmit') ? (this.navCtx === 'bmit' ? 'bmit' : 'main') : route.startsWith('bitk') ? 'bitk' : this.navCtx);
    if (this.currentRoute && this.currentRoute !== route) {
      this.historyStack.push({ route: this.currentRoute, navCtx: this.navCtx });
      if (this.historyStack.length > 30) this.historyStack.shift();
    }
    this.applyView(route, nextCtx, true, opts);
  },

  goBack() {
    // If Green Room is open, close it cleanly back to current view
    const gr = document.getElementById('greenRoomView');
    if (gr && !gr.classList.contains('hidden')) {
      if (typeof closeGreenRoom === 'function') closeGreenRoom();
      return;
    }

    // If inside an active mobile BTalk chat conversation, close chat thread first
    const ws = document.getElementById('btWorkspace');
    if (this.currentRoute === 'bitk-chats' && ws && ws.classList.contains('mobile-chat-open')) {
      BTalkApp.closeMobileChat();
      return;
    }

    if (this.historyStack.length > 0) {
      const prev = this.historyStack.pop();
      this.applyView(prev.route, prev.navCtx, false);
      try { window.history.replaceState({ route: prev.route, navCtx: prev.navCtx }, '', this.routeToPath(prev.route)); } catch (_) {}
      return;
    }

    // If inside a module submenu, return to Main Navigation cleanly
    if (this.navCtx !== 'main') {
      this.applyView('bmit-home', 'main', false);
      try { window.history.replaceState({ route: 'bmit-home', navCtx: 'main' }, '', '/'); } catch (_) {}
      return;
    }

    if (window.history.length > 1 && window.location.pathname !== '/') {
      window.history.back();
    } else {
      this.applyView('bmit-home', 'main', false);
    }
  },

  routeToPath(route) {
    const map = {
      'bmit-home': '/',
      'bitk-chats': '/btalk',
      'bitk-calls': '/btalk',
      'contacts': '/contacts',
      'contact-profile': '/contacts',
      'notifications': '/notifications',
      'settings': '/settings',
      'admin': '/admin',
      'admin-login': '/admin/login'
    };
    return map[route] || '/';
  },

  applyView(route, navCtx = 'main', pushHistory = true, opts = {}) {
    // Leave live meeting cleanly only when explicitly navigating away
    if (!document.getElementById('meetingView')?.classList.contains('hidden')) {
      leaveMeeting();
    }
    if (!document.getElementById('greenRoomView')?.classList.contains('hidden')) {
      BMeetRTC.stopLocalMedia();
      document.getElementById('greenRoomView').classList.add('hidden');
    }

    this.currentRoute = route;
    this.navCtx = navCtx;
    sessionStorage.setItem('bmbk_last_route', route);
    sessionStorage.setItem('bmbk_last_ctx', navCtx);

    const viewIds = [
      'homeView',
      'btalkView',
      'contactsFullView',
      'contactProfileView',
      'notificationsView',
      'settingsView',
      'adminAppView'
    ];
    viewIds.forEach((id) => document.getElementById(id)?.classList.add('hidden'));

    // Update Desktop Top Tabs & Native Mobile Top BMeet/BTalk Switcher active state
    document.getElementById('navTabBMeet')?.classList.toggle('active', route === 'bmit-home');
    document.getElementById('navTabBTalk')?.classList.toggle('active', route === 'bitk-chats' || route === 'bitk-calls');
    document.getElementById('navTabContacts')?.classList.toggle('active', route === 'contacts' || route === 'contact-profile');
    document.getElementById('navTabAlerts')?.classList.toggle('active', route === 'notifications');
    document.getElementById('navTabSettings')?.classList.toggle('active', route === 'settings');

    const isBTalkCtx = (route === 'bitk-chats' || route === 'bitk-calls' || route === 'contacts' || route === 'contact-profile');
    document.getElementById('mtsBMeetBtn')?.classList.toggle('active', !isBTalkCtx);
    document.getElementById('mtsBTalkBtn')?.classList.toggle('active', isBTalkCtx);

    const pill = document.getElementById('brandModulePill');
    if (pill) {
      pill.textContent = navCtx === 'bmit' ? 'BMeet' : navCtx === 'bitk' ? 'BTalk' : (route.startsWith('admin') ? 'Admin' : 'Unified');
    }

    if (route === 'bmit-home') {
      document.getElementById('homeView')?.classList.remove('hidden');
    } else if (route === 'bitk-chats' || route === 'bitk-calls') {
      document.getElementById('btalkView')?.classList.remove('hidden');
      if (typeof BTalkApp !== 'undefined') {
        BTalkApp.onModuleOpened();
        if (route === 'bitk-calls' && BTalkApp.user) {
          BTalkApp.closeMobileChat();
          BTalkApp.switchSideTab('calls');
        } else if (BTalkApp.user && opts.subTab === 'chats') {
          BTalkApp.switchSideTab('chats');
        }
      }
    } else if (route === 'contacts') {
      document.getElementById('contactsFullView')?.classList.remove('hidden');
      this.renderFullContactsPage();
    } else if (route === 'contact-profile') {
      document.getElementById('contactProfileView')?.classList.remove('hidden');
      this.renderContactProfilePage();
    } else if (route === 'notifications') {
      document.getElementById('notificationsView')?.classList.remove('hidden');
      this.loadNotificationsPage();
    } else if (route === 'settings') {
      document.getElementById('settingsView')?.classList.remove('hidden');
      this.syncSettingsDropdowns();
    } else if (route === 'admin' || route === 'admin-login') {
      // Company Admin Panel is strictly web-URL only (/admin/login) — never exposed inside the customer Android APK
      if (typeof BMeetAndroid !== 'undefined' && BMeetAndroid.isNative()) {
        this.currentRoute = 'bmit-home';
        document.getElementById('homeView')?.classList.remove('hidden');
        showToast('Company Admin is only available on the dedicated company web URL.');
      } else {
        document.getElementById('adminAppView')?.classList.remove('hidden');
        this.renderAdminAppView(route === 'admin-login');
      }
    }

    document.getElementById('mobileDynNav')?.classList.remove('hidden');
    this.renderMobileBottomNav();

    if (pushHistory) {
      try {
        window.history.pushState({ route, navCtx }, '', this.routeToPath(route));
      } catch (_) {}
    }
  },

  // ==================== DYNAMIC 5-POSITION MOBILE BOTTOM NAVIGATION ====================
  renderMobileBottomNav() {
    const bar = document.getElementById('mobileDynNav');
    if (!bar) return;

    const labels = this.appConfig?.bottomNavLabels || {
      bmit: 'BMeet',
      bitk: 'BTalk',
      contacts: 'Contacts',
      notifications: 'Alerts',
      profile: 'Profile'
    };

    const unreadChat = (typeof BTalkApp !== 'undefined')
      ? (BTalkApp.conversations || []).reduce((s, c) => s + (c.unreadCount || 0), 0) + (BTalkApp.contacts?.incoming?.length || 0)
      : 0;
    const unreadAlerts = (this.notifications || []).filter((n) => !n.read).length + (BTalkApp?.contacts?.incoming?.length || 0);

    bar.className = `mobile-dyn-nav ctx-${this.navCtx}`;
    let slots = [];

    if (this.navCtx === 'bmit') {
      // Dynamic BMeet 5-Slot Navigation
      slots = [
        { ico: '←', lbl: 'Main', cls: 'back-slot', fn: 'BimiShell.returnToMainNav()' },
        { ico: '<img src="/icon.svg" alt="BMeet">', lbl: 'BMeet', active: this.currentRoute === 'bmit-home', fn: "BimiShell.navigate('bmit-home',{navCtx:'bmit'})" },
        { ico: '📅', lbl: 'Schedule', active: false, fn: 'BTalkApp.openScheduleModal()' },
        { ico: '📞', lbl: 'Calls', active: this.currentRoute === 'bitk-calls', fn: "BimiShell.navigate('bitk-calls',{navCtx:'bmit'})" },
        { ico: '⚙️', lbl: 'Settings', active: this.currentRoute === 'settings', fn: "BimiShell.navigate('settings',{navCtx:'bmit'})" }
      ];
    } else if (this.navCtx === 'bitk') {
      // Dynamic BTalk 5-Slot Navigation
      slots = [
        { ico: '←', lbl: 'Main', cls: 'back-slot', fn: 'BimiShell.returnToMainNav()' },
        { ico: '<img src="/bimi-btalk-logo.jpg" alt="BTalk">', lbl: 'Chats', badge: unreadChat, active: this.currentRoute === 'bitk-chats', fn: "BimiShell.navigate('bitk-chats',{navCtx:'bitk',subTab:'chats'})" },
        { ico: '📱', lbl: 'Contacts', active: this.currentRoute === 'contacts' || this.currentRoute === 'contact-profile', fn: "BimiShell.navigate('contacts',{navCtx:'bitk'})" },
        { ico: '📞', lbl: 'Calls', active: this.currentRoute === 'bitk-calls', fn: "BimiShell.navigate('bitk-calls',{navCtx:'bitk'})" },
        { ico: '👤', lbl: 'Profile', active: false, fn: 'BTalkApp.openProfileModal()' }
      ];
    } else {
      // Main 5-Slot Navigation: 1. BMeet  2. BTalk  3. Contacts  4. Alerts  5. Profile
      slots = [
        { ico: '<img src="/icon.svg" alt="BMeet">', lbl: labels.bmit || 'BMeet', active: this.currentRoute === 'bmit-home', fn: "BimiShell.openModule('bmit')" },
        { ico: '<img src="/bimi-btalk-logo.jpg" alt="BTalk">', lbl: labels.bitk || 'BTalk', badge: unreadChat, active: this.currentRoute === 'bitk-chats', fn: "BimiShell.openModule('bitk')" },
        { ico: '📱', lbl: labels.contacts || 'Contacts', active: this.currentRoute === 'contacts' || this.currentRoute === 'contact-profile', fn: "BimiShell.navigate('contacts',{navCtx:'main'})" },
        { ico: '🔔', lbl: labels.notifications || 'Alerts', badge: unreadAlerts, active: this.currentRoute === 'notifications', fn: "BimiShell.navigate('notifications',{navCtx:'main'})" },
        { ico: '👤', lbl: labels.profile || 'Profile', active: this.currentRoute === 'settings', fn: "BimiShell.navigate('settings',{navCtx:'main'})" }
      ];
    }

    bar.innerHTML = slots.map((s) => `
      <button class="mdn-btn ${s.active ? 'active' : ''} ${s.cls || ''}" onclick="${s.fn}">
        <span class="mdn-ico">${s.ico}</span>
        <span class="mdn-lbl">${escapeHtml(s.lbl)}</span>
        ${s.badge > 0 ? `<span class="mdn-badge">${s.badge > 99 ? '99+' : s.badge}</span>` : ''}
      </button>
    `).join('');
  },

  // ==================== FULL-SCREEN WHATSAPP-STYLE CONTACTS PAGE (A-Z + SYNC + PROFILE) ====================
  async triggerPhoneContactSync() {
    if (!BTalkApp.user) {
      showToast('Please sign in with your Customer / Host account first to load contacts.');
      this.openModule('bitk');
      return;
    }

    const caps = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.detectCapabilities()
      : { hasWebContactPicker: false, hasNativeFullAccess: false };

    // 1. Native Android APK (Capacitor @capacitor-community/contacts with READ_CONTACTS runtime permission)
    if (caps.hasNativeFullAccess) {
      const explain = confirm(
        'Android Phone Contacts Permission:\n\nAllow BMeet & BTalk to load your mobile phone contacts locally so you can search them right here and choose which contacts to message or invite? Nothing is uploaded until you explicitly select & check.'
      );
      if (!explain) return;

      const res = await BMeetContacts.loadNativeAndroidContacts();
      if (!res.ok) {
        showToast(res.message);
        BTalkApp.openSyncContactsModal();
        return;
      }

      // Stage all native Android contacts locally in BOTH the full Contacts page & Select/Match modal!
      BTalkApp.addImportedContacts(res.contacts, false);
      this.mergeLocalUnmatchedContacts(res.contacts);
      showToast(`📱 Loaded ${res.contacts.length} mobile contacts! Search above or tap "Select & Match" to check BMeet & BTalk users.`);
      return;
    }

    // 2. Direct User-Click Web Contact Picker API (Android Chrome/Edge HTTPS — NO confirm() before select())
    if (caps.hasWebContactPicker) {
      const res = await BMeetContacts.pickWithWebApi();
      if (res.ok && res.contacts.length) {
        BTalkApp.addImportedContacts(res.contacts, true);
        this.mergeLocalUnmatchedContacts(res.contacts);
        BTalkApp.openSyncContactsModal();
        showToast(`✅ Selected ${res.contacts.length} contact(s). Review or tap Check Selected.`);
        return;
      }
      if (res.code === 'CANCELLED' || res.code === 'EMPTY') {
        showToast(res.message);
        return;
      }
      showToast(res.message);
      BTalkApp.openSyncContactsModal();
      return;
    }

    // 3. Fallback modal (Desktop / iOS / local HTTP)
    BTalkApp.openSyncContactsModal();
  },

  persistPhoneContacts() {
    try {
      // Persist locally on device only (never silently uploaded to server)
      localStorage.setItem('bmeet_saved_phone_contacts_v1', JSON.stringify(this.syncedPhoneContacts.slice(0, 1500)));
    } catch (_) {}
  },

  mergeLocalUnmatchedContacts(entries) {
    const byKey = new Map(this.syncedPhoneContacts.map((p) => [p.user ? `u:${p.user.id}` : `p:${p.matchKey || p.phone}`, p]));
    for (const c of entries || []) {
      const key = `p:${c.matchKey || c.phone}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          name: c.name,
          phone: c.e164 || c.phone,
          displayPhone: c.displayPhone || c.phone,
          digits: c.digits || '',
          e164: c.e164 || '',
          matchKey: c.matchKey || '',
          registered: false,
          saved: false,
          user: null
        });
      }
    }
    this.syncedPhoneContacts = Array.from(byKey.values());
    this.persistPhoneContacts();
    this.filterFullContactsLocal();
  },

  toggleSavePhoneContact(idx, ev) {
    if (ev) ev.stopPropagation();
    const item = (this._renderedContactsIndex || [])[idx];
    if (!item) return;
    const key = item.user ? `u:${item.user.id}` : `p:${item.matchKey || item.phone}`;
    const existing = this.syncedPhoneContacts.find((p) => (p.user ? `u:${p.user.id}` : `p:${p.matchKey || p.phone}`) === key);
    if (existing) {
      existing.saved = !existing.saved;
      showToast(existing.saved ? `✅ Added "${existing.name}" to your Saved Contacts!` : `Removed "${existing.name}" from Saved.`);
    } else {
      this.syncedPhoneContacts.push({ ...item, saved: true });
      showToast(`✅ Added "${item.name}" to your Saved Contacts!`);
    }
    this.persistPhoneContacts();
    this.filterFullContactsLocal();
  },

  handleFullContactsVcf(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!BTalkApp.user) return showToast('Please sign in first.');
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const entries = typeof BMeetContacts !== 'undefined' ? BMeetContacts.parseVcf(raw) : [];
      if (!entries.length) return showToast('No valid phone numbers found in .vcf file.');
      BTalkApp.addImportedContacts(entries, true);
      BTalkApp.openSyncContactsModal();
      showToast(`📂 Loaded ${entries.length} contact(s) from .vcf. Search & select contacts to check.`);
    };
    reader.readAsText(file);
  },

  mergeMatchedPhoneContacts(onBimi, notOnBimi) {
    const byKey = new Map(this.syncedPhoneContacts.map((p) => [p.user ? `u:${p.user.id}` : `p:${p.matchKey || p.phone}`, p]));
    for (const m of onBimi || []) {
      const norm = typeof BMeetContacts !== 'undefined'
        ? BMeetContacts.normalizePhone(m.matchedPhone || `${m.user.countryCode || ''}${m.user.phone || ''}`)
        : { display: m.matchedPhone || '', digits: '', e164: '', matchKey: '' };
      byKey.set(`u:${m.user.id}`, {
        name: m.user.displayName,
        phoneBookName: m.phoneBookName,
        phone: norm.display || (m.user.phone ? `${m.user.countryCode || ''} ${m.user.phone}` : m.user.btalkId),
        displayPhone: norm.display,
        digits: norm.digits,
        e164: norm.e164,
        matchKey: norm.matchKey,
        registered: true,
        user: m.user
      });
    }
    for (const n of notOnBimi || []) {
      const norm = typeof BMeetContacts !== 'undefined'
        ? BMeetContacts.normalizePhone(n.phone)
        : { display: n.phone, digits: '', e164: '', matchKey: n.phone };
      byKey.set(`p:${norm.matchKey || n.phone}`, {
        name: n.name,
        phone: norm.e164 || n.phone,
        displayPhone: norm.display || n.phone,
        digits: norm.digits,
        e164: norm.e164,
        matchKey: norm.matchKey,
        registered: false,
        user: null
      });
    }
    this.syncedPhoneContacts = Array.from(byKey.values());
    this.persistPhoneContacts();
    this.filterFullContactsLocal();
  },

  clearSyncedPhoneContacts() {
    this.syncedPhoneContacts = [];
    try { localStorage.removeItem('bmeet_saved_phone_contacts_v1'); } catch (_) {}
    if (typeof BTalkApp !== 'undefined') {
      BTalkApp.importedContacts = [];
      BTalkApp.selectedContactIds.clear();
    }
    this.filterFullContactsLocal();
    showToast('🗑️ Cleared imported phone contacts.');
  },

  clearFullContactsSearch() {
    const inp = document.getElementById('waContactSearchInput');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    document.getElementById('waContactSearchClearBtn')?.classList.add('hidden');
    this.filterFullContactsLocal();
  },

  async renderFullContactsPage(skipNetworkFetch = false) {
    const box = document.getElementById('waContactsAlphaList');
    if (!box) return;

    if (!BTalkApp.user) {
      box.innerHTML = `<div class="center-text" style="padding:26px;">
        <p class="small-muted">Sign in once with your <strong>Customer / Host</strong> account to load &amp; search your mobile phone contacts.</p>
        <button class="btn btn-teal btn-sm" onclick="BimiShell.openModule('bitk')">👤 Customer / Host Sign In</button>
      </div>`;
      return;
    }

    // Fetch backend contacts once when opening the page (NEVER on every search keystroke!)
    if (!skipNetworkFetch) {
      await BTalkApp.loadContacts();
    }

    // Update honest capability status banner on Contacts page
    const statusText = document.getElementById('waContactsStatusText');
    const caps = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.detectCapabilities()
      : { hasNativeFullAccess: false, hasWebContactPicker: false, isSecure: false };

    if (statusText) {
      if (caps.hasNativeFullAccess) {
        statusText.innerHTML = '✅ <strong>Android Mobile Contacts Ready:</strong> Tap any contact name below to send your ID, Phone, WhatsApp Invite, or BMeet Join Link!';
      } else if (caps.hasWebContactPicker) {
        statusText.innerHTML = '✅ <strong>Android Contact Picker Ready:</strong> Tap <strong>Load Phone Contacts</strong> to pick contacts from your phone, search locally, and message or invite them.';
      } else if (!caps.isSecure) {
        statusText.innerHTML = 'ℹ️ <strong>Local HTTP detected:</strong> Use the installed Android APK or live <strong>HTTPS</strong> URL for direct phone contacts, or tap <strong>.vcf / Select &amp; Match</strong>.';
      } else {
        statusText.innerHTML = '📱 Tap <strong>Load Phone Contacts</strong> on Android APK/HTTPS, or use <strong>.vcf / Select &amp; Match</strong> on this browser.';
      }
    }

    // On Native Android APK: automatically open Android's READ_CONTACTS permission & load phone contacts on first visit to Contacts tab!
    if (caps.hasNativeFullAccess && this.syncedPhoneContacts.length === 0 && !this._autoContactsPrompted && !skipNetworkFetch) {
      this._autoContactsPrompted = true;
      try {
        const res = await BMeetContacts.loadNativeAndroidContacts();
        if (res.ok && res.contacts.length) {
          BTalkApp.addImportedContacts(res.contacts, false);
          this.mergeLocalUnmatchedContacts(res.contacts);
          showToast(`📱 Loaded ${res.contacts.length} contacts from your phone! Tap any contact to message, copy, or invite.`);
          return;
        }
      } catch (_) {}
    }

    this.filterFullContactsLocal();
  },

  /**
   * PART 3: 100% Local Instant Search on Full Contacts Page (ZERO API calls per keystroke).
   */
  filterFullContactsLocal() {
    const box = document.getElementById('waContactsAlphaList');
    const sub = document.getElementById('waContactsCountSub');
    const clearSearchBtn = document.getElementById('waContactSearchClearBtn');
    const clearSyncedBtn = document.getElementById('waClearSyncedBtn');
    if (!box || !BTalkApp.user) return;

    const q = (document.getElementById('waContactSearchInput')?.value || '').trim();
    if (clearSearchBtn) clearSearchBtn.classList.toggle('hidden', !q);
    if (clearSyncedBtn) clearSyncedBtn.classList.toggle('hidden', this.syncedPhoneContacts.length === 0);

    // Combine accepted contacts + discoverable users + synced phonebook entries (all in memory)
    const byKey = new Map();
    for (const c of BTalkApp.contacts.accepted || []) {
      const rawPhone = c.user.phone ? `${c.user.countryCode || ''}${c.user.phone}` : '';
      const norm = (rawPhone && typeof BMeetContacts !== 'undefined') ? BMeetContacts.normalizePhone(rawPhone) : null;
      byKey.set(`u:${c.user.id}`, {
        name: c.user.displayName,
        phone: norm ? norm.display : (rawPhone || c.user.btalkId),
        displayPhone: norm ? norm.display : (rawPhone || c.user.btalkId),
        digits: norm ? norm.digits : '',
        e164: norm ? norm.e164 : '',
        matchKey: norm ? norm.matchKey : '',
        registered: true,
        accepted: true,
        user: c.user
      });
    }
    for (const s of BTalkApp.suggestions || []) {
      if (!byKey.has(`u:${s.id}`)) {
        const rawPhone = s.phone ? `${s.countryCode || ''}${s.phone}` : '';
        const norm = (rawPhone && typeof BMeetContacts !== 'undefined') ? BMeetContacts.normalizePhone(rawPhone) : null;
        byKey.set(`u:${s.id}`, {
          name: s.displayName,
          phone: norm ? norm.display : (rawPhone || s.btalkId),
          displayPhone: norm ? norm.display : (rawPhone || s.btalkId),
          digits: norm ? norm.digits : '',
          e164: norm ? norm.e164 : '',
          matchKey: norm ? norm.matchKey : '',
          registered: true,
          accepted: false,
          user: s
        });
      }
    }
    for (const p of this.syncedPhoneContacts) {
      const k = p.user ? `u:${p.user.id}` : `p:${p.matchKey || p.phone}`;
      if (!byKey.has(k)) byKey.set(k, p);
    }

    const combined = Array.from(byKey.values());
    const all = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.filterContacts(combined, q)
      : combined;

    all.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (sub) sub.textContent = `${all.length} contact(s) • Alphabetical A–Z`;

    if (!all.length) {
      box.innerHTML = `<div class="small-muted center-text" style="padding:20px;">No contacts matched${q ? ` "<strong>${escapeHtml(q)}</strong>"` : ''}. Tap <strong>Contacts</strong> above to pick phone contacts.</div>`;
      return;
    }

    // Group alphabetically A-Z (Unicode regional names group cleanly under their first char or #)
    const groups = new Map();
    for (const item of all) {
      const ch = (item.name[0] || '#').toUpperCase();
      const letter = /[A-Z]/.test(ch) ? ch : '#';
      if (!groups.has(letter)) groups.set(letter, []);
      groups.get(letter).push(item);
    }

    this._renderedContactsIndex = all;
    let html = '';
    for (const [letter, list] of groups.entries()) {
      html += `<div class="wa-alpha-head">${letter}</div>`;
      html += list.map((item) => {
        const idx = all.indexOf(item);
        const online = item.user?.online;
        return `
          <div class="wa-contact-row" onclick="BimiShell.openContactProfile(${idx})">
            <div class="wa-contact-left">
              <div class="bt-avatar">
                ${escapeHtml(getInitials(item.name))}
                ${online ? '<span class="bt-online-dot"></span>' : ''}
              </div>
              <div style="min-width:0;">
                <div style="font-weight:700;font-size:0.89rem;">${escapeHtml(item.name)} ${item.user?.verified ? '✓' : ''}</div>
                <div style="font-size:0.74rem;color:var(--muted);">
                  ${escapeHtml(item.displayPhone || item.phone || '')}${online ? ' • 🟢 Online' : ''}
                </div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
              ${item.registered
                ? `<span class="wa-status-chip registered">Message</span>`
                : `<button class="btn ${item.saved ? 'btn-teal' : 'btn-outline'} btn-xxs" onclick="BimiShell.toggleSavePhoneContact(${idx}, event)">${item.saved ? '✓ Added' : '+ Add'}</button>
                   <button class="btn btn-orange-soft btn-xxs" onclick="event.stopPropagation();BimiShell.openContactProfile(${idx})">📤 Send</button>`
              }
            </div>
          </div>
        `;
      }).join('');
    }
    box.innerHTML = html;
  },

  openContactProfile(idx) {
    const item = (this._renderedContactsIndex || [])[idx];
    if (!item) return;
    this.selectedContact = item;
    this.navigate('contact-profile');
  },

  renderContactProfilePage() {
    const card = document.getElementById('contactProfileCard');
    const c = this.selectedContact;
    if (!card || !c) return;
    const u = c.user;
    const me = BTalkApp.user;
    const displayPhone = c.displayPhone || c.phone || (u?.phone ? `${u.countryCode || ''} ${u.phone}` : '');
    const contactIdLabel = u ? u.btalkId : displayPhone;
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const defaultMsg = [
      `Hi ${c.name},`,
      `Join me on BMeet & BTalk!`,
      me ? `My Name: ${me.displayName}` : '',
      me ? `My ID: ${me.btalkId}` : '',
      displayPhone ? `Contact Phone: ${displayPhone}` : '',
      `Join Link: ${origin}`
    ].filter(Boolean).join('\n');

    card.innerHTML = `
      <div class="big-avatar" style="margin:0 auto 10px;background:#0A1F44;">${escapeHtml(getInitials(c.name))}</div>
      <h3 style="margin:0 0 4px;">${escapeHtml(c.name)} ${u?.verified ? '✓' : ''}</h3>
      <div class="small-muted" style="margin-bottom:6px;">
        ${displayPhone ? `📞 <strong>${escapeHtml(displayPhone)}</strong>` : ''}
        ${u ? `${displayPhone ? ' • ' : ''}ID: <strong>${escapeHtml(u.btalkId)}</strong> • ${u.online ? '🟢 Online' : 'Offline'}` : ''}
      </div>
      <div style="margin:6px 0 10px;display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
        <span class="wa-status-chip ${c.registered ? 'registered' : 'invite'}">${c.registered ? '✓ Registered on BMeet & BTalk' : '📱 Mobile Phone Contact'}</span>
        <button type="button" class="btn btn-outline btn-xxs" onclick="BimiShell.copySelectedContactCard()">📋 Copy Name &amp; Number</button>
        ${me ? `<button type="button" class="btn btn-outline btn-xxs" onclick="BTalkApp.copyMyId()">🆔 Copy My ID (${escapeHtml(me.btalkId)})</button>` : ''}
      </div>

      ${u ? `
        <div class="contact-profile-actions">
          <button class="btn btn-blue btn-sm" onclick="BimiShell.directContactAction('${u.id}','chat')">💬 BTalk Chat</button>
          <button class="btn btn-teal btn-sm" onclick="BimiShell.directContactAction('${u.id}','voice')">📞 Voice Call</button>
          <button class="btn btn-primary btn-sm" onclick="BimiShell.directContactAction('${u.id}','video')">📹 BMeet Video</button>
          <button class="btn btn-outline btn-sm" onclick="BimiShell.directContactAction('${u.id}','text-voice')">✍️ Text-Voice</button>
        </div>
      ` : ''}

      <!-- WhatsApp-Style Send Name, ID, Phone & Join Link Box -->
      <div class="bt-legal-box" style="text-align:left;margin-top:14px;">
        <div style="font-weight:800;font-size:0.84rem;color:var(--text);margin-bottom:6px;">📤 Send Name, ID &amp; Join Link (WhatsApp-Style)</div>
        <textarea id="contactShareMsgBox" rows="5" style="width:100%;background:var(--bimi-card);color:var(--text);border:1px solid var(--bimi-line);border-radius:10px;padding:8px 10px;font-family:inherit;font-size:0.82rem;resize:vertical;">${escapeHtml(defaultMsg)}</textarea>
        <div class="contact-profile-actions" style="margin-top:8px;">
          <button type="button" class="btn btn-teal btn-sm" onclick="BimiShell.sendSelectedViaWhatsApp()">📲 Send WhatsApp</button>
          <button type="button" class="btn btn-blue btn-sm" onclick="BimiShell.sendSelectedViaSmsOrShare()">💬 SMS / Share</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="BimiShell.copySelectedShareMsg()">📋 Copy Message</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="BimiShell.createAndSendBMeetToSelected()">🎥 Send BMeet Link</button>
        </div>
        <button type="button" class="btn btn-orange-soft btn-xs full-w" style="margin-top:8px;" onclick="BimiShell.forwardSelectedContactToBTalkChat()">👤 Send This Contact to a BTalk Chat</button>
      </div>

      ${u ? `
        <div style="display:flex;gap:8px;justify-content:center;margin-top:12px;">
          <button class="btn btn-outline btn-xs" onclick="BTalkApp.blockUser('${u.id}')">🚫 Block</button>
          <button class="btn btn-danger btn-xs" onclick="BimiShell.reportContactUser('${u.id}')">🛡️ Report</button>
        </div>
      ` : ''}
    `;
  },

  copySelectedContactCard() {
    const c = this.selectedContact;
    if (!c) return;
    const phone = c.displayPhone || c.phone || '';
    const idPart = c.user?.btalkId ? ` | ID: ${c.user.btalkId}` : '';
    const txt = `Name: ${c.name}${phone ? ` | Phone: ${phone}` : ''}${idPart}`;
    if (typeof copyTextFallback === 'function') copyTextFallback(txt);
    showToast(`📋 Copied: ${c.name}`);
  },

  copySelectedShareMsg() {
    const box = document.getElementById('contactShareMsgBox');
    const txt = box ? box.value.trim() : '';
    if (!txt) return;
    if (typeof copyTextFallback === 'function') copyTextFallback(txt);
    showToast('📋 Message, ID & Join Link copied!');
  },

  sendSelectedViaWhatsApp() {
    const c = this.selectedContact;
    const box = document.getElementById('contactShareMsgBox');
    const txt = box ? box.value.trim() : '';
    if (!c || !txt) return;
    const digits = String(c.e164 || c.phone || '').replace(/[^0-9]/g, '');
    const waUrl = digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(txt)}`
      : `https://wa.me/?text=${encodeURIComponent(txt)}`;
    window.open(waUrl, '_blank');
  },

  async sendSelectedViaSmsOrShare() {
    const c = this.selectedContact;
    const box = document.getElementById('contactShareMsgBox');
    const txt = box ? box.value.trim() : '';
    if (!c || !txt) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: `BMeet & BTalk — ${c.name}`, text: txt });
        return;
      } catch (_) {}
    }
    const digits = String(c.e164 || c.phone || '').replace(/[^0-9+]/g, '');
    window.open(`sms:${digits}?body=${encodeURIComponent(txt)}`, '_blank');
  },

  createAndSendBMeetToSelected() {
    const c = this.selectedContact;
    if (!c) return;
    const roomCode = typeof generateRoomCode === 'function' ? generateRoomCode() : ('BCT-' + Math.floor(1000 + Math.random() * 9000));
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const joinUrl = `${origin}/room/${encodeURIComponent(roomCode)}`;
    const me = BTalkApp.user;
    const msg = [
      `Hi ${c.name},`,
      `Please join my live BMeet Video Meeting!`,
      me ? `Host: ${me.displayName} (ID: ${me.btalkId})` : '',
      `Room Code: ${roomCode}`,
      `Join Link: ${joinUrl}`
    ].filter(Boolean).join('\n');

    const box = document.getElementById('contactShareMsgBox');
    if (box) box.value = msg;
    if (typeof copyTextFallback === 'function') copyTextFallback(msg);
    showToast(`🎥 BMeet Link created & copied! Tap Send WhatsApp or Join Room (${roomCode}).`);
  },

  forwardSelectedContactToBTalkChat() {
    const c = this.selectedContact;
    if (!c) return;
    const phone = c.displayPhone || c.phone || '';
    const idPart = c.user?.btalkId ? `\nID: ${c.user.btalkId}` : '';
    const origin = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.getPublicOrigin === 'function')
      ? BMeetAndroid.getPublicOrigin()
      : window.location.origin;
    const text = `👤 Contact Shared\nName: ${c.name}${phone ? `\nPhone: ${phone}` : ''}${idPart}\nJoin BMeet & BTalk: ${origin}`;
    BTalkApp.forwardMsg = { kind: 'text', text, lang: 'en', senderName: BTalkApp.user?.displayName || 'Contact' };
    const prev = document.getElementById('btForwardPreview');
    if (prev) prev.textContent = `Send "${c.name}" (${phone || c.user?.btalkId || ''}) to a BTalk chat:`;
    const list = document.getElementById('btForwardTargetList');
    if (list) {
      if (!BTalkApp.conversations.length) {
        list.innerHTML = '<div class="small-muted">No BTalk chats yet. Start a chat first or use Send WhatsApp / Copy Message!</div>';
      } else {
        list.innerHTML = BTalkApp.conversations.map((conv) => `
          <div class="bt-contact-card">
            <strong>${escapeHtml(conv.title)}</strong>
            <button class="btn btn-blue btn-xxs" onclick="BTalkApp.confirmForward('${conv.id}')">Send →</button>
          </div>
        `).join('');
      }
    }
    document.getElementById('forwardModal')?.classList.remove('hidden');
  },

  async directContactAction(targetUserId, action) {
    const { ok, data } = await BTalkApp.api('/api/btalk/contacts/connect-matched', {
      method: 'POST',
      body: { targetUserId }
    });
    if (!ok) return showToast(data.error || 'Could not connect');
    await Promise.all([BTalkApp.loadContacts(), BTalkApp.loadConversations()]);
    this.navigate('bitk-chats', { navCtx: 'bitk' });
    await BTalkApp.openConversation(data.conversationId);
    if (action !== 'chat') {
      BTalkApp.startChatToMeet(action);
    }
  },

  async reportContactUser(targetUserId) {
    const reason = prompt('Describe why you are reporting this contact:');
    if (!reason) return;
    const { ok, data } = await BTalkApp.api('/api/btalk/reports', {
      method: 'POST',
      body: { category: 'contact-abuse', targetUserId, reason }
    });
    if (ok) showToast(`🛡️ Report submitted (Ref: ${data.report.id})`);
  },

  // ==================== NOTIFICATIONS PAGE ====================
  async loadNotificationsPage() {
    const box = document.getElementById('notificationsListBox');
    if (!box) return;
    if (!BTalkApp.user) {
      box.innerHTML = `<div class="small-muted center-text" style="padding:20px;">Sign in to view your BMeet & BTalk notifications.</div>`;
      return;
    }
    const { ok, data } = await BTalkApp.api('/api/btalk/notifications');
    this.notifications = ok ? (data.notifications || []) : [];

    const incomingReqs = BTalkApp.contacts?.incoming || [];
    let html = '';
    if (incomingReqs.length) {
      html += `<div class="bt-section-label">Pending Contact Requests (${incomingReqs.length})</div>`;
      html += incomingReqs.map((r) => `
        <div class="bt-contact-card">
          <div>
            <strong>${escapeHtml(r.user.displayName)}</strong> wants to connect
            <div style="font-size:0.74rem;color:var(--muted);">${escapeHtml(r.user.btalkId)}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-teal btn-xs" onclick="BTalkApp.respondContact('${r.contactId}','accept').then(()=>BimiShell.loadNotificationsPage())">Accept</button>
            <button class="btn btn-danger btn-xs" onclick="BTalkApp.respondContact('${r.contactId}','reject').then(()=>BimiShell.loadNotificationsPage())">✕</button>
          </div>
        </div>
      `).join('');
    }

    html += `<div class="bt-section-label">System &amp; Module Notifications (${this.notifications.length})</div>`;
    if (!this.notifications.length) {
      html += `<div class="small-muted" style="padding:12px;">You are all caught up! No new notifications.</div>`;
    } else {
      html += this.notifications.map((n) => `
        <div class="bt-contact-card" style="${n.read ? 'opacity:0.75;' : 'border-left:3px solid #F97316;'}">
          <div>
            <strong>${escapeHtml(n.title)}</strong>
            <div style="font-size:0.8rem;color:var(--muted);margin-top:2px;">${escapeHtml(n.message)}</div>
            <div style="font-size:0.7rem;color:var(--muted);margin-top:3px;">${new Date(n.createdAt).toLocaleString()}</div>
          </div>
        </div>
      `).join('');
    }
    box.innerHTML = html;
    this.updateAlertsBadge();
  },

  async markAllNotificationsRead() {
    if (!BTalkApp.user) return;
    await BTalkApp.api('/api/btalk/notifications/read', { method: 'POST' });
    this.notifications.forEach((n) => (n.read = true));
    this.updateAlertsBadge();
    this.loadNotificationsPage();
    showToast('✓ All notifications marked as read');
  },

  updateAlertsBadge() {
    const unread = (this.notifications || []).filter((n) => !n.read).length + (BTalkApp?.contacts?.incoming?.length || 0);
    const el = document.getElementById('navAlertsUnread');
    if (el) {
      el.textContent = String(unread);
      el.classList.toggle('hidden', unread <= 0);
    }
    this.renderMobileBottomNav();
  },

  // ==================== SETTINGS PAGE (TWO SIDE-BY-SIDE DROPDOWNS) ====================
  syncSettingsDropdowns() {
    const lang = localStorage.getItem('bmeet_ui_lang') || 'en';
    const assist = AppState.assistMode || 'standard';
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const rawMod = localStorage.getItem('bmbk_default_mod') || 'b2m';
    const defMod = (rawMod === 'bitk' || rawMod === 'btalk' || rawMod === 'b2b') ? 'b2b' : 'b2m';

    const elLang = document.getElementById('setSiteLangDd');
    const elAssist = document.getElementById('setAssistModeDd');
    const elTheme = document.getElementById('setThemeDd');
    const elMod = document.getElementById('setDefaultModuleDd');
    if (elLang) elLang.value = lang;
    if (elAssist) elAssist.value = assist;
    if (elTheme) elTheme.value = theme;
    if (elMod) elMod.value = defMod;
  },

  setThemeExplicit(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('bmeet_theme', next);
    if (typeof updateThemeIcons === 'function') updateThemeIcons(next);
  },

  // ==================== FULL-PAGE UNIFIED ADMIN CONTROL PANEL (/admin & /admin/login) ====================
  renderAdminAppView(forceLoginView = false) {
    const loginSec = document.getElementById('adminLoginSection');
    const dashSec = document.getElementById('adminDashSection');
    const err = document.getElementById('adminLoginErr');
    const isAdmin = BTalkApp.user && BTalkApp.user.role === 'admin';

    if (forceLoginView || !isAdmin) {
      loginSec?.classList.remove('hidden');
      dashSec?.classList.add('hidden');
      if (err) {
        if (BTalkApp.user && BTalkApp.user.role !== 'admin') {
          err.textContent = 'Your current account does not have Administrator privileges. Sign in with an Admin account below.';
          err.classList.remove('hidden');
        } else {
          err.classList.add('hidden');
          err.textContent = '';
        }
      }
      return;
    }

    if (err) { err.classList.add('hidden'); err.textContent = ''; }
    loginSec?.classList.add('hidden');
    dashSec?.classList.remove('hidden');
    this.loadAdminPanelData();
  },

  async handleAdminLogin(e) {
    e.preventDefault();
    const errEl = document.getElementById('adminLoginErr');
    errEl?.classList.add('hidden');
    const identifier = document.getElementById('adminLoginIdent')?.value.trim();
    const pin = document.getElementById('adminLoginPin')?.value.trim();
    const { ok, data } = await BTalkApp.api('/api/btalk/auth/login', {
      method: 'POST',
      body: { identifier, pin }
    });
    if (!ok) {
      const msg = data.error || 'Admin login failed. Please check Login ID and Password.';
      if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
      showToast('❌ ' + msg);
      return;
    }
    if (data.user.role !== 'admin') {
      const msg = 'Access denied: This account is not an Administrator.';
      if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
      showToast('🔒 ' + msg);
      return;
    }
    await BTalkApp.onAuthSuccess(data.token, data.user);
    this.applyView('admin', 'main', true);
    showToast('✅ Signed into BMeet & BTalk Admin Control Panel');
  },

  async quickAdminDemoLogin() {
    const idEl = document.getElementById('adminLoginIdent');
    const pinEl = document.getElementById('adminLoginPin');
    if (idEl) idEl.value = 'BIMI-1001';
    if (pinEl) pinEl.value = '1234';
    await this.handleAdminLogin({ preventDefault() {} });
  },

  async loadAdminPanelData() {
    const { ok, data } = await BTalkApp.api('/api/btalk/admin/overview');
    if (!ok) {
      this.renderAdminAppView(true);
      return;
    }
    this.adminData = data;
    this.renderAdminTabContent();
  },

  switchAdminTab(tab) {
    this.adminTab = tab;
    document.querySelectorAll('.admin-tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.atab === tab));
    this.renderAdminTabContent();
  },

  renderAdminTabContent() {
    const box = document.getElementById('adminDynamicContent');
    const d = this.adminData;
    if (!box || !d) return;
    const m = d.metrics;
    const cfg = d.appConfig || this.appConfig;

    if (this.adminTab === 'overview') {
      box.innerHTML = `
        <div class="bt-kpi-grid">
          <div class="bt-kpi"><div class="bt-kpi-val">${m.registeredUsers}</div><div class="bt-kpi-lbl">Users (${m.onlineUsers} online)</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">${m.activeBMeetRooms}</div><div class="bt-kpi-lbl">Active BMeet Rooms</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">${m.totalCallSessions}</div><div class="bt-kpi-lbl">Total Calls &amp; B2M</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">${m.totalContactsPairs}</div><div class="bt-kpi-lbl">Connected Contacts</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">${m.totalConversations}</div><div class="bt-kpi-lbl">BTalk Conversations</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">${m.translationCharsTotal.toLocaleString()}</div><div class="bt-kpi-lbl">Translated Chars (~$${m.estimatedTranslationUsd})</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">${m.openReports}</div><div class="bt-kpi-lbl">Open Abuse Reports</div></div>
          <div class="bt-kpi"><div class="bt-kpi-val">v${escapeHtml(cfg?.pwa?.version || '2.1.0')}</div><div class="bt-kpi-lbl">Live App Version</div></div>
        </div>
        <div class="admin-panel-card">
          <strong>Privacy Guarantee:</strong> Private conversation text is never exposed in this Admin Control Panel. All controls operate on module configuration, users, roles, usage meters, and user-submitted reports.
        </div>
      `;
    } else if (this.adminTab === 'bmit') {
      box.innerHTML = `
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">📹 Active BMeet Rooms (${(d.activeRoomsList || []).length})</h4>
          ${!(d.activeRoomsList || []).length ? '<div class="small-muted">No live BMeet rooms currently active.</div>' : (d.activeRoomsList || []).map((r) => `
            <div class="bt-contact-card">
              <div><strong>Room ${escapeHtml(r.id)}</strong> — ${r.participants} participant(s), ${r.waiting} waiting</div>
              <span>${r.locked ? '🔒 Locked' : '🔓 Open'} • ${r.waitingRoomEnabled ? '🛡️ Lobby ON' : 'Direct'}</span>
            </div>
          `).join('')}
        </div>
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">📅 Scheduled BMeets (${(d.scheduledMeetings || []).length})</h4>
          ${!(d.scheduledMeetings || []).length ? '<div class="small-muted">No scheduled meetings.</div>' : (d.scheduledMeetings || []).map((s) => `
            <div class="bt-contact-card">
              <div><strong>${escapeHtml(s.title)}</strong> (${escapeHtml(s.roomCode)})<br><small style="color:var(--muted);">Host: ${escapeHtml(s.hostName)} • ${new Date(s.scheduledFor).toLocaleString()}</small></div>
            </div>
          `).join('')}
        </div>
      `;
    } else if (this.adminTab === 'bitk') {
      box.innerHTML = `
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">💬 BTalk Chat &amp; Contact System Health</h4>
          <p class="small-muted">Active Conversations: <strong>${m.totalConversations}</strong> • Accepted Contact Links: <strong>${m.totalContactsPairs}</strong> • Blocked Pairs: <strong>${m.totalBlocks}</strong> • Message Metadata Count: <strong>${m.totalMessagesMetadataOnly}</strong></p>
          <p class="small-muted">Contact Discovery Policy: Users control phone discovery individually; default for new accounts can be toggled under Security &amp; Logs.</p>
        </div>
      `;
    } else if (this.adminTab === 'modules') {
      box.innerHTML = `
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">🧩 Module Activation &amp; Bottom Navigation Labels</h4>
          <label class="bt-check"><input type="checkbox" id="admModBmit" ${cfg.modules.bmitEnabled ? 'checked' : ''}><span>Enable <strong>BMeet</strong> Module (Video Meetings &amp; Voice AI)</span></label>
          <label class="bt-check"><input type="checkbox" id="admModBitk" ${cfg.modules.bitkEnabled ? 'checked' : ''}><span>Enable <strong>BTalk</strong> Module (Chats &amp; Calling)</span></label>
          <label class="bt-check"><input type="checkbox" id="admModContacts" ${cfg.modules.contactsEnabled ? 'checked' : ''}><span>Enable <strong>WhatsApp-Style Contacts</strong> Module</span></label>
          <label class="bt-check"><input type="checkbox" id="admModTr" ${cfg.modules.liveTranslationEnabled ? 'checked' : ''}><span>Enable <strong>Live Translation Engine</strong></span></label>
          <div class="bt-grid-2" style="margin-top:10px;">
            <div class="bt-form-row"><label>Bottom Nav Slot 1</label><input type="text" id="admNav1" value="${escapeHtml(cfg.bottomNavLabels.bmit)}"></div>
            <div class="bt-form-row"><label>Bottom Nav Slot 2</label><input type="text" id="admNav2" value="${escapeHtml(cfg.bottomNavLabels.bitk)}"></div>
            <div class="bt-form-row"><label>Bottom Nav Slot 3</label><input type="text" id="admNav3" value="${escapeHtml(cfg.bottomNavLabels.contacts)}"></div>
            <div class="bt-form-row"><label>Bottom Nav Slot 4</label><input type="text" id="admNav4" value="${escapeHtml(cfg.bottomNavLabels.notifications)}"></div>
          </div>
          <button class="btn btn-blue btn-sm" onclick="BimiShell.saveAdminModules()">Save Modules &amp; Navigation</button>
        </div>
      `;
    } else if (this.adminTab === 'branding') {
      box.innerHTML = `
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">🎨 Official Branding, PWA Settings &amp; Version Update Manager</h4>
          <div class="bt-grid-2">
            <div class="bt-form-row"><label>Official Application Name</label><input type="text" id="admAppName" value="${escapeHtml(cfg.appName)}"></div>
            <div class="bt-form-row"><label>PWA Short Name</label><input type="text" id="admShortName" value="${escapeHtml(cfg.shortName)}"></div>
          </div>
          <div class="bt-form-row"><label>App Tagline</label><input type="text" id="admTagline" value="${escapeHtml(cfg.tagline)}"></div>
          <div class="bt-grid-2">
            <div class="bt-form-row"><label>Live App / PWA Version (bump to trigger Update Now on clients)</label><input type="text" id="admPwaVer" value="${escapeHtml(cfg.pwa.version)}"></div>
            <div class="bt-form-row" style="display:flex;align-items:flex-end;">
              <label class="bt-check"><input type="checkbox" id="admAutoPrompt" ${cfg.pwa.autoUpdatePrompt ? 'checked' : ''}><span>Show Update Now prompt automatically</span></label>
            </div>
          </div>
          <button class="btn btn-blue btn-sm" onclick="BimiShell.saveAdminBranding()">Save Branding &amp; Publish Version</button>
        </div>
      `;
    } else if (this.adminTab === 'users') {
      box.innerHTML = `
        <div class="admin-panel-card" style="overflow-x:auto;">
          <h4 style="margin-top:0;">👥 Users, Permissions &amp; Roles (${(d.users || []).length})</h4>
          <table class="bt-table">
            <thead><tr><th>User</th><th>ID</th><th>Role</th><th>Plan</th><th>Actions</th></tr></thead>
            <tbody>
              ${(d.users || []).map((u) => `
                <tr>
                  <td><strong>${escapeHtml(u.displayName)}</strong> ${u.verified ? '✓' : ''}<br><small style="color:var(--muted);">@${escapeHtml(u.username)} • ${u.status} • ${u.assistMode}</small></td>
                  <td>${escapeHtml(u.btalkId)}</td>
                  <td>
                    <select onchange="BimiShell.adminUpdateUser('${u.id}',{role:this.value})" style="padding:4px;font-size:0.75rem;">
                      <option value="user" ${u.role === 'user' ? 'selected' : ''}>User</option>
                      <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                    </select>
                  </td>
                  <td>
                    <select onchange="BimiShell.adminUpdateUser('${u.id}',{plan:this.value})" style="padding:4px;font-size:0.75rem;">
                      <option value="free" ${u.plan === 'free' ? 'selected' : ''}>Free</option>
                      <option value="plus" ${u.plan === 'plus' ? 'selected' : ''}>Plus</option>
                      <option value="business" ${u.plan === 'business' ? 'selected' : ''}>Business</option>
                    </select>
                  </td>
                  <td style="display:flex;gap:4px;flex-wrap:wrap;">
                    <button class="btn btn-outline btn-xxs" onclick="BimiShell.adminUpdateUser('${u.id}',{verified:${!u.verified}})">${u.verified ? 'Unverify' : 'Verify'}</button>
                    <button class="btn btn-teal btn-xxs" onclick="BimiShell.adminUpdateUser('${u.id}',{addBonusChars:50000})">+50k Cr</button>
                    <button class="btn btn-danger btn-xxs" onclick="BimiShell.adminUpdateUser('${u.id}',{status:'${u.status === 'suspended' ? 'active' : 'suspended'}'})">${u.status === 'suspended' ? 'Activate' : 'Suspend'}</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (this.adminTab === 'notify') {
      box.innerHTML = `
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">🔔 Broadcast System Notification to All Users</h4>
          <div class="bt-form-row"><label>Title</label><input type="text" id="admNtfTitle" placeholder="e.g. New BMeet & BTalk Update Live"></div>
          <div class="bt-form-row"><label>Message</label><input type="text" id="admNtfMsg" placeholder="Describe the announcement or feature update..."></div>
          <button class="btn btn-blue btn-sm" onclick="BimiShell.sendAdminBroadcast()">Send Notification</button>
        </div>
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">Recent Broadcasts</h4>
          ${!(d.notifications || []).length ? '<div class="small-muted">No broadcasts sent yet.</div>' : (d.notifications || []).map((n) => `
            <div class="bt-contact-card"><div><strong>${escapeHtml(n.title)}</strong><div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(n.message)}</div></div></div>
          `).join('')}
        </div>
      `;
    } else if (this.adminTab === 'security') {
      box.innerHTML = `
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">🛡️ Security Settings &amp; Abuse Reports (${(d.reports || []).length})</h4>
          <label class="bt-check"><input type="checkbox" id="admSecGuest" ${cfg.security.allowGuestMeetings ? 'checked' : ''}><span>Allow Guest Joining on BMeet Links</span></label>
          <label class="bt-check"><input type="checkbox" id="admSecDisc" ${cfg.security.allowContactDiscoveryByDefault ? 'checked' : ''}><span>Allow Contact Discovery by Default for New Users</span></label>
          <button class="btn btn-blue btn-xs" style="margin-bottom:12px;" onclick="BimiShell.saveAdminSecurity()">Save Security Settings</button>
          ${!(d.reports || []).length ? '<div class="small-muted">No open reports.</div>' : (d.reports || []).map((r) => `
            <div class="bt-contact-card">
              <div><strong>${escapeHtml(r.category)}</strong> (${escapeHtml(r.status)}) — ${escapeHtml(r.reporterName)}<div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(r.reason)}</div></div>
              ${r.status !== 'resolved' ? `<button class="btn btn-teal btn-xxs" onclick="BimiShell.resolveAdminReport('${r.id}')">Resolve</button>` : '<span>✓</span>'}
            </div>
          `).join('')}
        </div>
        <div class="admin-panel-card">
          <h4 style="margin-top:0;">📜 Activity &amp; Audit Logs (${(d.auditLogs || []).length})</h4>
          ${(d.auditLogs || []).slice(0, 15).map((l) => `
            <div style="font-size:0.76rem;padding:4px 0;border-bottom:1px solid var(--bimi-line);">
              <strong>${escapeHtml(l.action)}</strong> • ${new Date(l.createdAt).toLocaleString()}
            </div>
          `).join('')}
        </div>
      `;
    }
  },

  async saveAdminModules() {
    const { ok, data } = await BTalkApp.api('/api/btalk/admin/config-update', {
      method: 'POST',
      body: {
        modules: {
          bmitEnabled: Boolean(document.getElementById('admModBmit')?.checked),
          bitkEnabled: Boolean(document.getElementById('admModBitk')?.checked),
          contactsEnabled: Boolean(document.getElementById('admModContacts')?.checked),
          liveTranslationEnabled: Boolean(document.getElementById('admModTr')?.checked)
        },
        bottomNavLabels: {
          bmit: document.getElementById('admNav1')?.value.trim(),
          bitk: document.getElementById('admNav2')?.value.trim(),
          contacts: document.getElementById('admNav3')?.value.trim(),
          notifications: document.getElementById('admNav4')?.value.trim()
        }
      }
    });
    if (ok) {
      this.applyAppConfig(data.config);
      showToast('✅ Modules & Navigation configuration saved!');
      this.loadAdminPanelData();
    }
  },

  async saveAdminBranding() {
    const { ok, data } = await BTalkApp.api('/api/btalk/admin/config-update', {
      method: 'POST',
      body: {
        appName: document.getElementById('admAppName')?.value.trim(),
        shortName: document.getElementById('admShortName')?.value.trim(),
        tagline: document.getElementById('admTagline')?.value.trim(),
        pwa: {
          version: document.getElementById('admPwaVer')?.value.trim(),
          autoUpdatePrompt: Boolean(document.getElementById('admAutoPrompt')?.checked)
        }
      }
    });
    if (ok) {
      this.applyAppConfig(data.config);
      showToast('✅ Branding & PWA version updated!');
      this.loadAdminPanelData();
    }
  },

  async saveAdminSecurity() {
    const { ok, data } = await BTalkApp.api('/api/btalk/admin/config-update', {
      method: 'POST',
      body: {
        security: {
          allowGuestMeetings: Boolean(document.getElementById('admSecGuest')?.checked),
          allowContactDiscoveryByDefault: Boolean(document.getElementById('admSecDisc')?.checked)
        }
      }
    });
    if (ok) {
      this.applyAppConfig(data.config);
      showToast('✅ Security settings saved!');
    }
  },

  async sendAdminBroadcast() {
    const title = document.getElementById('admNtfTitle')?.value.trim();
    const message = document.getElementById('admNtfMsg')?.value.trim();
    const { ok, data } = await BTalkApp.api('/api/btalk/admin/notify-broadcast', {
      method: 'POST',
      body: { title, message }
    });
    if (!ok) return showToast(data.error || 'Could not send notification');
    showToast('🔔 Notification broadcast sent!');
    this.loadAdminPanelData();
  },

  async adminUpdateUser(targetUserId, patch) {
    const { ok } = await BTalkApp.api('/api/btalk/admin/user-update', {
      method: 'POST',
      body: { targetUserId, ...patch }
    });
    if (ok) {
      showToast('✅ User updated');
      this.loadAdminPanelData();
    }
  },

  async resolveAdminReport(reportId) {
    const { ok } = await BTalkApp.api('/api/btalk/admin/report-update', {
      method: 'POST',
      body: { reportId, status: 'resolved' }
    });
    if (ok) {
      showToast('✅ Report resolved');
      this.loadAdminPanelData();
    }
  },

  // ==================== PWA AUTOMATIC UPDATE DETECTION & UPDATE NOW ====================
  setupPwaAutoUpdate() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (!reg) return;
        if (reg.waiting) {
          this.waitingSw = reg.waiting;
          this.showUpdateBanner('🆕 A new version of BMeet & BTalk is ready!');
        }
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              this.waitingSw = nw;
              this.showUpdateBanner('🆕 A new update for BMeet & BTalk is ready!');
            }
          });
        });
      }).catch(() => {});

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (this._reloadingForUpdate) window.location.reload();
      });
    }

    // Periodic version check every 5 minutes
    setInterval(() => this.checkForAppUpdate(false), 5 * 60 * 1000);
  },

  async checkForAppUpdate(manual = false) {
    try {
      const r = await fetch('/api/btalk/version', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (this.knownVersion && d.version && d.version !== this.knownVersion) {
          this.knownVersion = d.version;
          this.showUpdateBanner(`🆕 ${d.appName || 'BMeet & BTalk'} v${d.version} is available!`);
          return;
        }
        if (d.version) this.knownVersion = d.version;
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update();
      }
      if (manual) showToast(`✅ You are on the latest BMeet & BTalk version (v${this.knownVersion || '2.1.0'})`);
    } catch (_) {
      if (manual) showToast('Could not reach update server right now.');
    }
  },

  showUpdateBanner(text) {
    const el = document.getElementById('pwaUpdateBanner');
    const txt = document.getElementById('pwaUpdateText');
    if (txt && text) txt.textContent = text;
    el?.classList.remove('hidden');
  },

  applyPwaUpdate() {
    this._reloadingForUpdate = true;
    if (this.waitingSw) {
      this.waitingSw.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => window.location.reload(), 900);
    } else {
      window.location.reload();
    }
  }
};

window.addEventListener('DOMContentLoaded', () => {
  BimiShell.init();
});
