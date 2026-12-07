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

  getFlavor() {
    const f = String(window.__APP_FLAVOR__ || '').toLowerCase();
    return (f === 'bmeet' || f === 'btalk') ? f : 'unified';
  },

  applyAppConfig(cfg) {
    if (!cfg) return;
    const fl = this.getFlavor();
    const appTitle = fl === 'bmeet' ? 'BMeet' : fl === 'btalk' ? 'BTalk' : (cfg.appName || 'BMeet & BTalk');
    const nameEl = document.getElementById('brandAppName');
    if (nameEl) nameEl.textContent = appTitle;
    document.title = fl === 'bmeet'
      ? 'BMeet — HD Video Meetings & Live Voice Translator'
      : fl === 'btalk'
        ? 'BTalk — Private Contacts, Chats, Calls & Live Voice Translation'
        : `${appTitle} — BMeets, BTalk Chat & Voice AI`;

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

    const fl = this.getFlavor();
    if (fl === 'btalk') {
      document.body.classList.add('app-flavor-btalk');
      this.applyView('bitk-chats', 'bitk', false);
      return;
    }
    if (fl === 'bmeet') {
      document.body.classList.add('app-flavor-bmeet');
      this.applyView('bmit-home', 'bmit', false);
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
    // 1. Close any open dropdown menu first
    const openMenu = document.querySelector('.bt-dd-menu:not(.hidden)');
    if (openMenu && typeof BTalkApp !== 'undefined') {
      BTalkApp.closeAllMenus();
      return;
    }

    // 2. Close topmost open modal (except PIN security lock)
    const openModals = Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'))
      .filter((m) => m.id !== 'btPinLockOverlay');
    if (openModals.length) {
      openModals[openModals.length - 1].classList.add('hidden');
      return;
    }

    // 3. If Green Room is open, close it cleanly back to current view
    const gr = document.getElementById('greenRoomView');
    if (gr && !gr.classList.contains('hidden')) {
      if (typeof closeGreenRoom === 'function') closeGreenRoom();
      return;
    }

    // 4. If inside an active mobile BTalk chat or BTalk AI screen, close ONLY the chat back to Chats list
    const ws = document.getElementById('btWorkspace');
    if ((this.currentRoute === 'bitk-chats' || this.currentRoute === 'bitk-calls') && ws && ws.classList.contains('mobile-chat-open')) {
      BTalkApp.closeMobileChat();
      return;
    }

    // 5. Step back ONE page at a time through navigation history stack
    if (this.historyStack.length > 0) {
      const prev = this.historyStack.pop();
      this.applyView(prev.route, prev.navCtx, false);
      try { window.history.replaceState({ route: prev.route, navCtx: prev.navCtx }, '', this.routeToPath(prev.route)); } catch (_) {}
      return;
    }

    // 6. If on any BTalk sub-page (Calls, Alerts, Profile, Contacts, Contact Profile), step back to BTalk Chats
    const fl = this.getFlavor();
    if (this.currentRoute !== 'bitk-chats' && (fl === 'btalk' || this.navCtx === 'bitk')) {
      this.applyView('bitk-chats', 'bitk', false);
      try { window.history.replaceState({ route: 'bitk-chats', navCtx: 'bitk' }, '', '/btalk'); } catch (_) {}
      return;
    }

    // 7. Standalone BTalk stays on BTalk Chats; unified web steps back to main home
    if (fl === 'btalk') {
      showToast('Already on BTalk Home');
      return;
    }
    if (this.navCtx !== 'main') {
      this.applyView('bmit-home', 'main', false);
      try { window.history.replaceState({ route: 'bmit-home', navCtx: 'main' }, '', '/'); } catch (_) {}
      return;
    }

    this.applyView('bmit-home', 'main', false);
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
      'profile': '/profile',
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
      'myProfileView',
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
    } else if (route === 'profile') {
      document.getElementById('myProfileView')?.classList.remove('hidden');
      if (typeof BTalkApp !== 'undefined' && typeof BTalkApp.renderMyProfilePage === 'function') {
        BTalkApp.renderMyProfilePage();
      }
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
    const fl = this.getFlavor();

    const icoChats = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.8-.9L3 21l1.5-5.3A8.5 8.5 0 1 1 21 12z"/><line x1="8" y1="11" x2="16" y2="11"/><line x1="8" y1="14.5" x2="13" y2="14.5"/></svg>';
    const icoCalls = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
    const icoAlerts = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
    const icoProfile = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.8 4.8-5.5 8-5.5s6.5 1.7 8 5.5"/></svg>';
    const icoBack = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>';
    const icoSettings = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

    if (fl === 'bmeet') {
      // Dedicated standalone BMeet App 5-Slot Bottom Navigation
      slots = [
        { ico: '<img src="/icon.svg" alt="BMeet">', lbl: 'BMeet', active: this.currentRoute === 'bmit-home', fn: "BimiShell.navigate('bmit-home',{navCtx:'bmit'})" },
        { ico: '📅', lbl: 'Schedule', active: false, fn: 'BTalkApp.openScheduleModal()' },
        { ico: '🎙️', lbl: 'Voice AI', active: false, fn: 'startFourLanguageDemo()' },
        { ico: icoAlerts, lbl: 'Alerts', badge: unreadAlerts, active: this.currentRoute === 'notifications', fn: "BimiShell.navigate('notifications',{navCtx:'bmit'})" },
        { ico: icoSettings, lbl: 'Settings', active: this.currentRoute === 'settings', fn: "BimiShell.navigate('settings',{navCtx:'bmit'})" }
      ];
    } else if (fl === 'btalk' || this.navCtx === 'bitk') {
      // Full-Width 5-Slot BTalk Bottom Dock: Chats | Calls | Alerts | Profile | Step-by-Step Back (Zero empty right space!)
      slots = [
        { ico: icoChats, lbl: 'Chats', badge: unreadChat, active: this.currentRoute === 'bitk-chats', fn: "BimiShell.navigate('bitk-chats',{navCtx:'bitk',subTab:'chats'})" },
        { ico: icoCalls, lbl: 'Calls', active: this.currentRoute === 'bitk-calls', fn: "BimiShell.navigate('bitk-calls',{navCtx:'bitk'})" },
        { ico: icoAlerts, lbl: 'Alerts', badge: unreadAlerts, active: this.currentRoute === 'notifications', fn: "BimiShell.navigate('notifications',{navCtx:'bitk'})" },
        { ico: icoProfile, lbl: 'Profile', active: this.currentRoute === 'profile', fn: "BimiShell.navigate('profile',{navCtx:'bitk'})" },
        { ico: icoBack, lbl: 'Back', cls: 'back-slot', fn: 'BimiShell.goBack()' }
      ];
    } else if (this.navCtx === 'bmit') {
      slots = [
        { ico: '<img src="/icon.svg" alt="BMeet">', lbl: 'BMeet', active: this.currentRoute === 'bmit-home', fn: "BimiShell.navigate('bmit-home',{navCtx:'bmit'})" },
        { ico: '📅', lbl: 'Schedule', active: false, fn: 'BTalkApp.openScheduleModal()' },
        { ico: icoCalls, lbl: 'Calls', active: this.currentRoute === 'bitk-calls', fn: "BimiShell.navigate('bitk-calls',{navCtx:'bmit'})" },
        { ico: icoSettings, lbl: 'Settings', active: this.currentRoute === 'settings', fn: "BimiShell.navigate('settings',{navCtx:'bmit'})" },
        { ico: icoBack, lbl: 'Back', cls: 'back-slot', fn: 'BimiShell.goBack()' }
      ];
    } else {
      slots = [
        { ico: '<img src="/icon.svg" alt="BMeet">', lbl: labels.bmit || 'BMeet', active: this.currentRoute === 'bmit-home', fn: "BimiShell.openModule('bmit')" },
        { ico: icoChats, lbl: labels.bitk || 'BTalk', badge: unreadChat, active: this.currentRoute === 'bitk-chats', fn: "BimiShell.openModule('bitk')" },
        { ico: icoAlerts, lbl: labels.notifications || 'Alerts', badge: unreadAlerts, active: this.currentRoute === 'notifications', fn: "BimiShell.navigate('notifications',{navCtx:'main'})" },
        { ico: icoSettings, lbl: labels.profile || 'Settings', active: this.currentRoute === 'settings', fn: "BimiShell.navigate('settings',{navCtx:'main'})" },
        { ico: icoBack, lbl: 'Back', cls: 'back-slot', fn: 'BimiShell.goBack()' }
      ];
    }

    bar.style.setProperty('--nav-cols', String(slots.length));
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
      showToast('Please sign in with your Customer / Host account first to sync contacts.');
      this.openModule('bitk');
      return;
    }

    const caps = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.detectCapabilities()
      : { hasWebContactPicker: false, hasNativeFullAccess: false };

    // Explicit Permission & Consent Dialog BEFORE accessing or syncing phone contacts
    if (caps.hasNativeFullAccess) {
      const explain = confirm(
        'Phone Contact Sync Permission:\n\nAllow BMeet & BTalk to access your phone contacts? Only the contacts you explicitly choose to sync will be matched or saved to your private BTalk contact book. Your contact list is NEVER exposed to other users, and you can disable sync or delete synced data anytime.'
      );
      if (!explain) return;

      await BTalkApp.api('/api/btalk/contacts/sync-toggle', { method: 'POST', body: { enabled: true } });
      if (BTalkApp.user) BTalkApp.user.contactSyncEnabled = true;

      const res = await BMeetContacts.loadNativeAndroidContacts();
      if (!res.ok) {
        showToast(res.message);
        BTalkApp.openSyncContactsModal();
        return;
      }

      BTalkApp.addImportedContacts(res.contacts, false);
      this.mergeLocalUnmatchedContacts(res.contacts);
      this.updateContactSyncControlsUi();
      showToast(`📱 Loaded ${res.contacts.length} phone contacts! Tap "+ Save" on any contact or "Select & Match" to sync.`);
      return;
    }

    if (caps.hasWebContactPicker) {
      const res = await BMeetContacts.pickWithWebApi();
      if (res.ok && res.contacts.length) {
        await BTalkApp.api('/api/btalk/contacts/sync-toggle', { method: 'POST', body: { enabled: true } });
        if (BTalkApp.user) BTalkApp.user.contactSyncEnabled = true;
        BTalkApp.addImportedContacts(res.contacts, true);
        this.mergeLocalUnmatchedContacts(res.contacts);
        BTalkApp.openSyncContactsModal();
        this.updateContactSyncControlsUi();
        showToast(`✅ Selected ${res.contacts.length} contact(s). Review or tap Sync & Check Selected.`);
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

    BTalkApp.openSyncContactsModal();
  },

  openManualAddContactModal() {
    if (!BTalkApp.user) {
      showToast('Please sign in first to save contacts.');
      this.openModule('bitk');
      return;
    }
    ['manualAddName', 'manualAddPhone', 'manualAddEmail', 'manualAddNotes'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const cc = document.getElementById('manualAddCc');
    if (cc) cc.value = '+91';
    document.getElementById('manualAddContactModal')?.classList.remove('hidden');
    document.getElementById('manualAddName')?.focus();
  },

  async submitManualAddContact(e) {
    if (e) e.preventDefault();
    const name = document.getElementById('manualAddName')?.value.trim();
    const countryCode = document.getElementById('manualAddCc')?.value.trim() || '+91';
    const phone = document.getElementById('manualAddPhone')?.value.trim();
    const email = document.getElementById('manualAddEmail')?.value.trim() || '';
    const notes = document.getElementById('manualAddNotes')?.value.trim() || '';
    const { ok, data } = await BTalkApp.api('/api/btalk/saved-contacts', {
      method: 'POST',
      body: { name, countryCode, phone, email, notes, source: 'manual' }
    });
    if (!ok) return showToast(data.error || 'Could not save contact');
    BTalkApp.closeModal('manualAddContactModal');
    await BTalkApp.loadContacts();
    this.filterFullContactsLocal();
    showToast(`💾 "${data.contact.name}" saved! Opening chat...`);
    // WhatsApp-style flow: after saving a contact, go directly to their Chat Box (not Profile!)
    await BTalkApp.openChatForSavedContact(data.contact.id, data.contact.linkedUserId || data.contact.user?.id || null);
  },

  async toggleContactSyncPref() {
    if (!BTalkApp.user) return;
    const next = !Boolean(BTalkApp.user.contactSyncEnabled);
    if (next) {
      const okConsent = confirm('Enable Contact Synchronization?\n\nYou control which contacts are synced and can disable sync or delete synced data anytime.');
      if (!okConsent) return;
    }
    const { ok, data } = await BTalkApp.api('/api/btalk/contacts/sync-toggle', {
      method: 'POST',
      body: { enabled: next }
    });
    if (!ok) return showToast(data.error || 'Could not update sync setting');
    BTalkApp.user.contactSyncEnabled = data.contactSyncEnabled;
    BTalkApp.user.contactSyncConsentAt = data.contactSyncConsentAt;
    this.updateContactSyncControlsUi();
    showToast(next ? '✅ Contact synchronization enabled' : '🔒 Contact synchronization disabled');
  },

  async revokeAndDeleteSyncedContacts() {
    if (!BTalkApp.user) return;
    if (!confirm('Revoke contact sync permission and permanently delete ALL synced phone contact data from BTalk? (Manually added contacts will remain safe.)')) {
      return;
    }
    const { ok, data } = await BTalkApp.api('/api/btalk/contacts/sync-data', { method: 'DELETE' });
    if (!ok) return showToast(data.error || 'Could not revoke sync');
    BTalkApp.user.contactSyncEnabled = false;
    BTalkApp.user.contactSyncConsentAt = null;
    this.syncedPhoneContacts = [];
    try { localStorage.removeItem('bmeet_saved_phone_contacts_v1'); } catch (_) {}
    BTalkApp.importedContacts = [];
    BTalkApp.selectedContactIds.clear();
    await BTalkApp.loadContacts();
    this.updateContactSyncControlsUi();
    this.filterFullContactsLocal();
    showToast(`🗑️ Permission revoked & ${data.deletedCount || 0} synced contact(s) deleted.`);
  },

  updateContactSyncControlsUi() {
    const syncBtn = document.getElementById('waToggleSyncBtn');
    const revokeBtn = document.getElementById('waRevokeSyncBtn');
    const enabled = Boolean(BTalkApp.user?.contactSyncEnabled);
    const hasSynced = Boolean(
      (BTalkApp.syncStatus?.syncedCount || 0) > 0 ||
      this.syncedPhoneContacts.length > 0 ||
      enabled
    );
    if (syncBtn) {
      syncBtn.textContent = enabled ? '🔄 Sync: ON' : '🔒 Sync: OFF';
      syncBtn.classList.toggle('btn-teal-soft', enabled);
    }
    if (revokeBtn) {
      revokeBtn.classList.toggle('hidden', !hasSynced);
    }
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

  async toggleSavePhoneContact(idx, ev) {
    if (ev) ev.stopPropagation();
    const item = (this._renderedContactsIndex || [])[idx];
    if (!item || !BTalkApp.user) return;
    if (item.savedContactId) {
      const { ok } = await BTalkApp.api(`/api/btalk/saved-contacts/${encodeURIComponent(item.savedContactId)}`, { method: 'DELETE' });
      if (ok) {
        showToast(`Removed "${item.name}" from Saved Contacts.`);
        await BTalkApp.loadContacts();
        this.filterFullContactsLocal();
      }
      return;
    }
    const { ok, data } = await BTalkApp.api('/api/btalk/saved-contacts', {
      method: 'POST',
      body: {
        name: item.name,
        phone: item.e164 || item.phone || '',
        source: 'manual',
        linkedUserId: item.user?.id || null
      }
    });
    if (!ok) return showToast(data.error || 'Could not save contact');
    showToast(`💾 "${data.contact.name}" saved! Opening chat...`);
    await BTalkApp.loadContacts();
    this.filterFullContactsLocal();
    await BTalkApp.openChatForSavedContact(data.contact.id, data.contact.linkedUserId || data.contact.user?.id || null);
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

  startVoiceContactSearch() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      return showToast('🎙️ Voice search works on Android Chrome / Edge / BTalk app.');
    }
    const langKey = document.getElementById('waContactSearchLang')?.value || BTalkApp.user?.speakLang || 'bn';
    const bcp = (typeof VOICE_LANGS !== 'undefined' && VOICE_LANGS[langKey]?.bcp47) || 'bn-IN';
    const btn = document.getElementById('waVoiceSearchBtn');
    const rec = new SR();
    rec.lang = bcp;
    rec.interimResults = false;
    btn?.classList.add('btn-danger');
    rec.onresult = (ev) => {
      const spoken = (ev.results?.[0]?.[0]?.transcript || '').trim();
      const inp = document.getElementById('waContactSearchInput');
      if (spoken && inp) {
        inp.value = spoken;
        this.filterFullContactsLocal();
        showToast(`🎙️ Searching for "${spoken}"`);
      }
    };
    rec.onerror = () => showToast('Could not hear voice clearly. Please try again.');
    rec.onend = () => btn?.classList.remove('btn-danger');
    try {
      rec.start();
      showToast(`🎙️ Listening (${bcp})... Say a contact name or phone number`);
    } catch (_) {
      btn?.classList.remove('btn-danger');
    }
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
      const syncEnabled = Boolean(BTalkApp.user?.contactSyncEnabled);
      if (caps.hasNativeFullAccess) {
        statusText.innerHTML = `🔒 <strong>Privacy-First Contacts:</strong> Phone contacts are only accessed when you tap <strong>Sync Phone Contacts</strong>. Sync is <strong>${syncEnabled ? 'ON' : 'OFF'}</strong>. You can also add contacts manually anytime.`;
      } else if (caps.hasWebContactPicker) {
        statusText.innerHTML = `🔒 <strong>Android Contact Picker Ready:</strong> Phone contacts are never uploaded without permission. Sync is <strong>${syncEnabled ? 'ON' : 'OFF'}</strong>.`;
      } else {
        statusText.innerHTML = `🔒 <strong>Private BTalk Contact Book:</strong> Add contacts manually without phone permission, or tap <strong>Sync Phone Contacts / .vcf</strong> with explicit consent. Your contacts are private to you only.`;
      }
    }
    this.updateContactSyncControlsUi();
    this.filterFullContactsLocal();
  },

  /**
   * 100% Local Instant Search on Full Contacts Page (ZERO API calls per keystroke).
   * Merges Accepted BTalk contacts + Private Backend Saved Contacts + Local Device Contacts.
   */
  filterFullContactsLocal() {
    const box = document.getElementById('waContactsAlphaList');
    const sub = document.getElementById('waContactsCountSub');
    const clearSearchBtn = document.getElementById('waContactSearchClearBtn');
    if (!box || !BTalkApp.user) return;

    const q = (document.getElementById('waContactSearchInput')?.value || '').trim();
    if (clearSearchBtn) clearSearchBtn.classList.toggle('hidden', !q);
    this.updateContactSyncControlsUi();

    const byKey = new Map();
    // 1. Accepted BTalk Contacts
    for (const c of BTalkApp.contacts.accepted || []) {
      const rawPhone = c.user.phone ? `${c.user.countryCode || ''}${c.user.phone}` : '';
      const norm = (rawPhone && typeof BMeetContacts !== 'undefined') ? BMeetContacts.normalizePhone(rawPhone) : null;
      byKey.set(`u:${c.user.id}`, {
        savedContactId: c.user.savedContactId || null,
        name: c.user.displayName,
        officialName: c.user.officialName || c.user.displayName,
        phone: norm ? norm.display : (rawPhone || c.user.btalkId),
        displayPhone: norm ? norm.display : (rawPhone || c.user.btalkId),
        digits: norm ? norm.digits : '',
        e164: norm ? norm.e164 : '',
        matchKey: norm ? norm.matchKey : '',
        source: 'btalk',
        registered: true,
        accepted: true,
        saved: true,
        user: c.user
      });
    }
    // 2. Private Backend Saved Contacts (manual + explicitly synced phone contacts)
    for (const sc of BTalkApp.savedContacts || []) {
      const k = sc.user ? `u:${sc.user.id}` : `sc:${sc.id}`;
      const rawPhone = sc.phone || (sc.user?.phone ? `${sc.user.countryCode || ''}${sc.user.phone}` : '');
      const norm = (rawPhone && typeof BMeetContacts !== 'undefined') ? BMeetContacts.normalizePhone(rawPhone) : null;
      const existing = byKey.get(k);
      byKey.set(k, {
        ...(existing || {}),
        savedContactId: sc.id,
        name: sc.name || existing?.name || 'Contact',
        officialName: sc.user?.officialName || existing?.officialName || null,
        phone: norm ? norm.display : (rawPhone || sc.user?.btalkId || ''),
        displayPhone: norm ? norm.display : (rawPhone || sc.user?.btalkId || ''),
        digits: norm ? norm.digits : '',
        e164: norm ? norm.e164 : '',
        matchKey: norm ? norm.matchKey : '',
        email: sc.email || '',
        notes: sc.notes || '',
        source: sc.source || 'manual',
        registered: Boolean(sc.user || existing?.registered),
        accepted: Boolean(existing?.accepted || sc.relationStatus === 'accepted'),
        saved: true,
        blockedByMe: Boolean(sc.blockedByMe),
        user: sc.user || existing?.user || null
      });
    }
    // 3. Discoverable Suggestions
    for (const s of BTalkApp.suggestions || []) {
      if (!byKey.has(`u:${s.id}`)) {
        const rawPhone = s.phone ? `${s.countryCode || ''}${s.phone}` : '';
        const norm = (rawPhone && typeof BMeetContacts !== 'undefined') ? BMeetContacts.normalizePhone(rawPhone) : null;
        byKey.set(`u:${s.id}`, {
          savedContactId: s.savedContactId || null,
          name: s.displayName,
          officialName: s.officialName || s.displayName,
          phone: norm ? norm.display : (rawPhone || s.btalkId),
          displayPhone: norm ? norm.display : (rawPhone || s.btalkId),
          digits: norm ? norm.digits : '',
          e164: norm ? norm.e164 : '',
          matchKey: norm ? norm.matchKey : '',
          source: 'btalk',
          registered: true,
          accepted: false,
          saved: Boolean(s.savedContactId),
          user: s
        });
      }
    }
    // 4. Local Unsaved Phone Contacts (only if user explicitly picked/loaded them)
    for (const p of this.syncedPhoneContacts) {
      const k = p.user ? `u:${p.user.id}` : `p:${p.matchKey || p.phone}`;
      const alreadySavedByPhone = Array.from(byKey.values()).some(
        (v) => p.matchKey && v.matchKey && v.matchKey === p.matchKey
      );
      if (!byKey.has(k) && !alreadySavedByPhone) byKey.set(k, p);
    }

    const combined = Array.from(byKey.values());
    const all = typeof BMeetContacts !== 'undefined'
      ? BMeetContacts.filterContacts(combined, q)
      : combined;

    all.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (sub) sub.textContent = `${all.length} contact(s) • Alphabetical A–Z`;

    if (!all.length) {
      box.innerHTML = `<div class="small-muted center-text" style="padding:20px;">No contacts matched${q ? ` "<strong>${escapeHtml(q)}</strong>"` : ''}. Tap <strong>+ Add Contact</strong> to save manually or <strong>📱 Sync Phone</strong> with permission.</div>`;
      return;
    }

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
        const avatarInner = item.user?.avatarDataUrl
          ? `<img src="${escapeHtml(item.user.avatarDataUrl)}" alt="">`
          : escapeHtml(getInitials(item.name));
        const subTag = item.source === 'manual' ? ' • Saved' : item.source === 'phone-sync' ? ' • Synced' : '';
        return `
          <div class="wa-contact-row" onclick="BimiShell.openChatFromContactRow(${idx})">
            <div class="wa-contact-left">
              <div class="bt-avatar">
                ${avatarInner}
                ${online ? '<span class="bt-online-dot"></span>' : ''}
              </div>
              <div style="min-width:0;">
                <div style="font-weight:700;font-size:0.89rem;">${escapeHtml(item.name)} ${item.user?.verified ? '✓' : ''}</div>
                <div style="font-size:0.74rem;color:var(--muted);">
                  ${escapeHtml(item.displayPhone || item.phone || '')}${subTag}${online ? ' • 🟢 Online' : ''}
                </div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
              ${!item.registered && !item.savedContactId
                ? `<button class="btn btn-teal btn-xxs" onclick="BimiShell.toggleSavePhoneContact(${idx}, event)">+ Save</button>`
                : ''
              }
            </div>
          </div>
        `;
      }).join('');
    }
    box.innerHTML = html;
  },

  async openChatFromContactRow(idx) {
    const item = (this._renderedContactsIndex || [])[idx];
    if (!item || !BTalkApp.user) return;
    if (item.user?.id) {
      await BTalkApp.openChatForSavedContact(item.savedContactId || null, item.user.id);
      return;
    }
    if (item.savedContactId) {
      await BTalkApp.openChatForSavedContact(item.savedContactId, null);
      return;
    }
    // Unsaved phone contact tapped: save privately first, then open directly into Chat Box
    const { ok, data } = await BTalkApp.api('/api/btalk/saved-contacts', {
      method: 'POST',
      body: { name: item.name, phone: item.e164 || item.phone || '', source: 'manual' }
    });
    if (!ok) return showToast(data?.error || 'Could not open chat');
    await BTalkApp.loadContacts();
    await BTalkApp.openChatForSavedContact(data.contact.id, data.contact.linkedUserId || data.contact.user?.id || null);
  },

  async openContactProfile(idx) {
    const item = (this._renderedContactsIndex || [])[idx];
    if (!item) return;
    const targetId = item.savedContactId || item.user?.id || null;
    await this.openContactProfileById(targetId, item);
  },

  async openContactProfileById(targetId, fallbackItem = null) {
    this._editingContactProfile = false;
    this.selectedContact = fallbackItem ? { ...fallbackItem } : null;
    if (targetId && BTalkApp.token) {
      const { ok, data } = await BTalkApp.api(`/api/btalk/contacts/profile/${encodeURIComponent(targetId)}`);
      if (ok && data.profile) {
        this.selectedContact = {
          ...(fallbackItem || {}),
          ...data.profile,
          displayPhone: data.profile.phone || fallbackItem?.displayPhone || fallbackItem?.phone || ''
        };
      }
    }
    if (!this.selectedContact) return showToast('Contact profile unavailable.');
    this.navigate('contact-profile');
  },

  toggleEditContactName() {
    this._editingContactProfile = !this._editingContactProfile;
    this.renderContactProfilePage();
  },

  async saveEditedContactName(e) {
    if (e) e.preventDefault();
    const c = this.selectedContact;
    if (!c || !BTalkApp.user) return;
    const newName = document.getElementById('editContactNameInput')?.value.trim();
    const newPhone = document.getElementById('editContactPhoneInput')?.value.trim();
    const newEmail = document.getElementById('editContactEmailInput')?.value.trim();
    const newNotes = document.getElementById('editContactNotesInput')?.value.trim();
    if (!newName) return showToast('Please enter a contact name.');

    let res;
    if (c.savedContactId) {
      res = await BTalkApp.api(`/api/btalk/saved-contacts/${encodeURIComponent(c.savedContactId)}`, {
        method: 'PATCH',
        body: {
          name: newName,
          ...(typeof newPhone === 'string' && !c.user ? { phone: newPhone } : {}),
          ...(typeof newEmail === 'string' ? { email: newEmail } : {}),
          ...(typeof newNotes === 'string' ? { notes: newNotes } : {})
        }
      });
    } else if (c.user?.id) {
      res = await BTalkApp.api('/api/btalk/contacts/alias', {
        method: 'POST',
        body: { targetUserId: c.user.id, savedName: newName, notes: newNotes || '' }
      });
    } else {
      res = await BTalkApp.api('/api/btalk/saved-contacts', {
        method: 'POST',
        body: {
          name: newName,
          phone: newPhone || c.e164 || c.phone || '',
          email: newEmail || '',
          notes: newNotes || '',
          source: 'manual'
        }
      });
    }
    if (!res.ok) return showToast(res.data?.error || 'Could not update contact name');
    this._editingContactProfile = false;
    c.name = newName;
    if (res.data?.contact?.id) c.savedContactId = res.data.contact.id;
    if (typeof newEmail === 'string') c.email = newEmail;
    if (typeof newNotes === 'string') c.notes = newNotes;
    if (!c.user && newPhone) {
      c.phone = newPhone;
      c.displayPhone = newPhone;
    }
    await Promise.all([BTalkApp.loadContacts(), BTalkApp.loadConversations()]);
    const refreshId = c.savedContactId || c.user?.id;
    if (refreshId) {
      const pRes = await BTalkApp.api(`/api/btalk/contacts/profile/${encodeURIComponent(refreshId)}`);
      if (pRes.ok && pRes.data?.profile) {
        this.selectedContact = { ...c, ...pRes.data.profile, displayPhone: pRes.data.profile.phone || c.displayPhone };
      }
    }
    this.renderContactProfilePage();
    showToast(`✅ Contact name saved as "${newName}"!`);
  },

  async removeSelectedContact() {
    const c = this.selectedContact;
    if (!c || !BTalkApp.user) return;
    if (!confirm(`Remove "${c.name}" from your BTalk contacts?`)) return;
    if (c.user?.id || c.savedContactId) {
      const { ok, data } = await BTalkApp.api('/api/btalk/contacts/remove', {
        method: 'POST',
        body: { targetUserId: c.user?.id || '', savedContactId: c.savedContactId || '' }
      });
      if (!ok) return showToast(data.error || 'Could not remove contact');
    } else {
      this.syncedPhoneContacts = this.syncedPhoneContacts.filter((p) => p.phone !== c.phone);
      this.persistPhoneContacts();
    }
    await Promise.all([BTalkApp.loadContacts(), BTalkApp.loadConversations()]);
    showToast(`🗑️ Removed "${c.name}" from contacts.`);
    this.goBack();
  },

  async toggleBlockSelectedContact() {
    const c = this.selectedContact;
    if (!c?.user?.id) return;
    if (c.blockedByMe) {
      await BTalkApp.unblockUser(c.user.id);
      c.blockedByMe = false;
    } else {
      if (!confirm(`Block "${c.name}"? They will no longer be able to message, call, or view your status.`)) return;
      await BTalkApp.api('/api/btalk/contacts/block', { method: 'POST', body: { targetUserId: c.user.id } });
      c.blockedByMe = true;
      showToast(`🚫 Blocked "${c.name}"`);
    }
    await Promise.all([BTalkApp.loadContacts(), BTalkApp.loadConversations()]);
    this.renderContactProfilePage();
  },

  renderContactProfilePage() {
    const card = document.getElementById('contactProfileCard');
    const c = this.selectedContact;
    if (!card || !c) return;
    const u = c.user;
    const me = BTalkApp.user;
    const displayPhone = c.displayPhone || c.phone || (u?.phone ? `${u.countryCode || ''} ${u.phone}`.trim() : '');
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

    const avatarHtml = u?.avatarDataUrl
      ? `<img src="${escapeHtml(u.avatarDataUrl)}" alt="${escapeHtml(c.name)}">`
      : escapeHtml(getInitials(c.name));
    const speakLbl = (typeof VOICE_LANGS !== 'undefined' && u?.speakLang && VOICE_LANGS[u.speakLang]?.name) || u?.speakLang || '';
    const listenLbl = (typeof VOICE_LANGS !== 'undefined' && u?.listenLang && VOICE_LANGS[u.listenLang]?.name) || u?.listenLang || '';
    const sourceBadge = c.source === 'manual'
      ? '💾 Saved Manually'
      : c.source === 'phone-sync'
        ? '📱 Synced Phone Contact'
        : c.registered
          ? '✓ Registered on BMeet & BTalk'
          : '📱 Phone Contact';

    card.innerHTML = `
      <div class="big-avatar" style="margin:0 auto 10px;background:#0A1F44;overflow:hidden;">${avatarHtml}</div>
      <div style="display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
        <h3 style="margin:0;">${escapeHtml(c.name)} ${u?.verified ? '✓' : ''}</h3>
        <button type="button" class="btn btn-outline btn-xxs" id="editContactNameBtn" onclick="BimiShell.toggleEditContactName()">✏️ Edit Name</button>
      </div>
      ${c.officialName && c.officialName !== c.name ? `<div class="small-muted" style="margin-bottom:4px;">BTalk Profile Name: <strong>${escapeHtml(c.officialName)}</strong></div>` : ''}
      <div class="small-muted" style="margin-bottom:6px;">
        ${displayPhone ? `📞 <strong>${escapeHtml(displayPhone)}</strong>` : '🔒 Phone number private'}
        ${u ? ` • ID: <strong>${escapeHtml(u.btalkId)}</strong> • ${u.online ? '🟢 Online' : 'Offline'}` : ''}
      </div>
      <div style="margin:6px 0 10px;display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
        <span class="wa-status-chip ${c.registered ? 'registered' : 'invite'}">${sourceBadge}</span>
        ${c.blockedByMe ? '<span class="wa-status-chip" style="background:rgba(239,68,68,0.16);color:#FCA5A5;">🚫 Blocked</span>' : ''}
        <button type="button" class="btn btn-outline btn-xxs" onclick="BimiShell.copySelectedContactCard()">📋 Copy Details</button>
      </div>

      ${this._editingContactProfile ? `
        <form class="contact-edit-card" onsubmit="BimiShell.saveEditedContactName(event)">
          <div style="font-weight:800;font-size:0.84rem;margin-bottom:8px;">✏️ Edit Saved Contact Name &amp; Details</div>
          <div class="bt-form-row">
            <label for="editContactNameInput">Saved Contact Name *</label>
            <input type="text" id="editContactNameInput" value="${escapeHtml(c.name)}" required>
          </div>
          ${!u ? `
            <div class="bt-form-row">
              <label for="editContactPhoneInput">Phone Number</label>
              <input type="tel" id="editContactPhoneInput" value="${escapeHtml(displayPhone)}">
            </div>
          ` : ''}
          <div class="bt-form-row">
            <label for="editContactEmailInput">Email (Optional)</label>
            <input type="email" id="editContactEmailInput" value="${escapeHtml(c.email || '')}">
          </div>
          <div class="bt-form-row">
            <label for="editContactNotesInput">Private Notes (Visible only to you)</label>
            <input type="text" id="editContactNotesInput" value="${escapeHtml(c.notes || '')}" placeholder="e.g. Office, Client, Family...">
          </div>
          <div style="display:flex;gap:8px;">
            <button type="submit" class="btn btn-teal btn-sm" style="flex:1;">💾 Save Changes</button>
            <button type="button" class="btn btn-outline btn-sm" onclick="BimiShell.toggleEditContactName()">Cancel</button>
          </div>
        </form>
      ` : ''}

      ${u && !c.blockedByMe ? `
        <div class="contact-profile-actions">
          <button class="btn btn-blue btn-sm" onclick="BimiShell.directContactAction('${u.id}','chat')">💬 Chat</button>
          <button class="btn btn-teal btn-sm" onclick="BimiShell.directContactAction('${u.id}','voice')">📞 Audio Call</button>
          <button class="btn btn-primary btn-sm" onclick="BimiShell.directContactAction('${u.id}','video')">📹 Video Call</button>
          <button class="btn btn-orange-soft btn-sm" onclick="BTalkApp.openGroupCallModal(['${u.id}'])">👥 Group Call</button>
        </div>
      ` : ''}

      <!-- Complete Contact Details Card -->
      <div class="contact-detail-list">
        <div class="contact-detail-row"><span class="contact-detail-lbl">Saved Name</span><span class="contact-detail-val">${escapeHtml(c.name)}</span></div>
        ${displayPhone ? `<div class="contact-detail-row"><span class="contact-detail-lbl">Phone Number</span><span class="contact-detail-val">${escapeHtml(displayPhone)}</span></div>` : `<div class="contact-detail-row"><span class="contact-detail-lbl">Phone Number</span><span class="contact-detail-val">Hidden by privacy settings</span></div>`}
        ${u ? `<div class="contact-detail-row"><span class="contact-detail-lbl">BTalk ID</span><span class="contact-detail-val">${escapeHtml(u.btalkId)} (@${escapeHtml(u.username)})</span></div>` : ''}
        ${u?.bio ? `<div class="contact-detail-row"><span class="contact-detail-lbl">About / Bio</span><span class="contact-detail-val">${escapeHtml(u.bio)}</span></div>` : ''}
        ${u ? `<div class="contact-detail-row"><span class="contact-detail-lbl">Languages</span><span class="contact-detail-val">🎙 ${escapeHtml(speakLbl)} → 🔊 ${escapeHtml(listenLbl)}</span></div>` : ''}
        ${c.email ? `<div class="contact-detail-row"><span class="contact-detail-lbl">Email</span><span class="contact-detail-val">${escapeHtml(c.email)}</span></div>` : ''}
        ${c.notes ? `<div class="contact-detail-row"><span class="contact-detail-lbl">Private Notes</span><span class="contact-detail-val">${escapeHtml(c.notes)}</span></div>` : ''}
        ${(c.commonGroups && c.commonGroups.length) ? `
          <div class="contact-detail-row">
            <span class="contact-detail-lbl">Groups in Common</span>
            <span class="contact-detail-val">${c.commonGroups.map((g) => `<a href="#" onclick="event.preventDefault();BimiShell.navigate('bitk-chats',{navCtx:'bitk'});BTalkApp.openConversation('${escapeHtml(g.id)}')">${escapeHtml(g.title)}</a>`).join(', ')}</span>
          </div>
        ` : ''}
      </div>

      <!-- WhatsApp-Style Send Name, ID, Phone & Join Link Box -->
      <div class="bt-legal-box" style="text-align:left;margin-top:12px;">
        <div style="font-weight:800;font-size:0.84rem;color:var(--text);margin-bottom:6px;">📤 Share Contact &amp; Invite Link</div>
        <textarea id="contactShareMsgBox" rows="4" style="width:100%;background:var(--bimi-card);color:var(--text);border:1px solid var(--bimi-line);border-radius:10px;padding:8px 10px;font-family:inherit;font-size:0.82rem;resize:vertical;">${escapeHtml(defaultMsg)}</textarea>
        <div class="contact-profile-actions" style="margin-top:8px;">
          <button type="button" class="btn btn-teal btn-sm" onclick="BimiShell.sendSelectedViaWhatsApp()">📲 WhatsApp</button>
          <button type="button" class="btn btn-blue btn-sm" onclick="BimiShell.sendSelectedViaSmsOrShare()">💬 SMS / Share</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="BimiShell.copySelectedShareMsg()">📋 Copy</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="BimiShell.createAndSendBMeetToSelected()">🎥 BMeet Link</button>
        </div>
        <button type="button" class="btn btn-orange-soft btn-xs full-w" style="margin-top:8px;" onclick="BimiShell.forwardSelectedContactToBTalkChat()">👤 Send This Contact to a BTalk Chat</button>
      </div>

      <!-- Privacy & Safety Actions: Block / Unblock, Remove & Report -->
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px;">
        ${u ? `<button class="btn btn-outline btn-xs" onclick="BimiShell.toggleBlockSelectedContact()">${c.blockedByMe ? '✅ Unblock Contact' : '🚫 Block Contact'}</button>` : ''}
        <button class="btn btn-outline btn-xs" onclick="BimiShell.removeSelectedContact()">🗑️ Remove Contact</button>
        ${u ? `<button class="btn btn-danger btn-xs" onclick="BimiShell.reportContactUser('${u.id}')">🛡️ Report</button>` : ''}
      </div>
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
