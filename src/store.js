/**
 * Bimi Connect Persistent Unified Data Store (Zero-Dependency JSON Store)
 * Bright Career Technology Private Limited (BCT)
 *
 * Designed with clean table collections that map 1:1 to PostgreSQL tables
 * when scaling beyond single-node deployment.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const IS_READONLY_CLOUD = Boolean(
  process.env.NETLIFY ||
  process.env.NETLIFY_SERVER ||
  process.env.AWS_LAMBDA_FUNCTION_NAME
);

const DEFAULT_DATA_PATH = process.env.BIMI_DATA_FILE
  ? path.resolve(process.env.BIMI_DATA_FILE)
  : (IS_READONLY_CLOUD
      ? path.join(os.tmpdir(), 'bimi-connect.json')
      : path.join(__dirname, '..', 'data', 'bimi-connect.json'));

const PLAN_QUOTAS = {
  free: { label: 'Bimi Free', monthlyPriceInr: 0, monthlyTranslationChars: 25000 },
  plus: { label: 'Bimi Plus', monthlyPriceInr: 99, monthlyTranslationChars: 250000 },
  business: { label: 'Bimi Business', monthlyPriceInr: 299, monthlyTranslationChars: 1200000 }
};

function createDefaultAppConfig() {
  return {
    appName: 'BMeet & BTalk',
    shortName: 'BMeet',
    tagline: 'One Unified App — HD Video Meetings, Business Chat, Contacts & Live Voice Translation',
    bmitLogo: '/icon.svg',
    bitkLogo: '/btalk-logo.png',
    modules: {
      bmitEnabled: true,
      bitkEnabled: true,
      contactsEnabled: true,
      liveTranslationEnabled: true
    },
    bottomNavLabels: {
      bmit: 'BMeet',
      bitk: 'BTalk',
      contacts: 'Contacts',
      notifications: 'Alerts',
      profile: 'Profile'
    },
    pwa: {
      version: '2.1.0',
      themeColor: '#0A1F44',
      autoUpdatePrompt: true
    },
    security: {
      requireDpdpConsent: true,
      allowGuestMeetings: true,
      allowContactDiscoveryByDefault: true
    },
    updatedAt: new Date().toISOString()
  };
}

function createEmptyDb() {
  return {
    version: 3,
    appConfig: createDefaultAppConfig(),
    users: [],
    sessions: [],
    otpCodes: [],
    contacts: [],
    savedContacts: [],
    blocks: [],
    invitations: [],
    conversations: [],
    messages: [],
    aiChats: [],
    callSessions: [],
    scheduledMeetings: [],
    translationUsage: [],
    notifications: [],
    reports: [],
    auditLogs: []
  };
}

class UnifiedStore {
  constructor(filePath = DEFAULT_DATA_PATH) {
    this.filePath = filePath;
    this.db = createEmptyDb();
    this._saveTimer = null;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const def = createEmptyDb();
        this.db = {
          ...def,
          ...parsed,
          appConfig: {
            ...def.appConfig,
            ...(parsed.appConfig || {}),
            modules: { ...def.appConfig.modules, ...(parsed.appConfig?.modules || {}) },
            bottomNavLabels: { ...def.appConfig.bottomNavLabels, ...(parsed.appConfig?.bottomNavLabels || {}) },
            pwa: { ...def.appConfig.pwa, ...(parsed.appConfig?.pwa || {}) },
            security: { ...def.appConfig.security, ...(parsed.appConfig?.security || {}) }
          }
        };
        // Auto-migrate legacy B-MIT / BITK / B2B B2M labels cleanly to BMeet & BTalk
        let migrated = false;
        if (['B-MIT BITK', 'B2B B2M'].includes(this.db.appConfig.appName)) {
          this.db.appConfig.appName = 'BMeet & BTalk';
          migrated = true;
        }
        if (['B-MIT BITK', 'B2B B2M'].includes(this.db.appConfig.shortName)) {
          this.db.appConfig.shortName = 'BMeet';
          migrated = true;
        }
        if (['B-MIT', 'B2M'].includes(this.db.appConfig.bottomNavLabels?.bmit)) {
          this.db.appConfig.bottomNavLabels.bmit = 'BMeet';
          migrated = true;
        }
        if (['BITK', 'B2B'].includes(this.db.appConfig.bottomNavLabels?.bitk)) {
          this.db.appConfig.bottomNavLabels.bitk = 'BTalk';
          migrated = true;
        }
        if (migrated) this.scheduleSave();
      }
    } catch (err) {
      console.error('[BimiStore] Failed to load store, starting clean:', err.message);
      this.db = createEmptyDb();
    }
    this.pruneExpiredSessions();
  }

  saveNow() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._scheduleAsyncWrite(true);
  }

  flushSync() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.db), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[BimiStore] Sync save failed:', err.message);
    }
  }

  _scheduleAsyncWrite(immediate = false) {
    if (this._writing) {
      this._pendingWrite = true;
      return;
    }
    const run = async () => {
      this._writing = true;
      this._pendingWrite = false;
      try {
        const dir = path.dirname(this.filePath);
        await fs.promises.mkdir(dir, { recursive: true });
        const tmp = `${this.filePath}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(this.db), 'utf8');
        await fs.promises.rename(tmp, this.filePath);
      } catch (err) {
        console.error('[BimiStore] Async save failed:', err.message);
      } finally {
        this._writing = false;
        if (this._pendingWrite) {
          this._pendingWrite = false;
          this._scheduleAsyncWrite(false);
        }
      }
    };
    if (immediate) run();
    else setImmediate(run);
  }

  scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._scheduleAsyncWrite(false);
    }, 180);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  pruneExpiredSessions() {
    const now = Date.now();
    const before = this.db.sessions.length;
    this.db.sessions = this.db.sessions.filter((s) => s.expiresAt > now);
    if (this.db.sessions.length !== before) this.scheduleSave();
  }

  hashSecret(secret, salt = null) {
    const useSalt = salt || crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(String(secret), useSalt, 32).toString('hex');
    return { salt: useSalt, hash };
  }

  verifySecret(secret, salt, expectedHash) {
    try {
      const derived = crypto.scryptSync(String(secret), salt, 32);
      const expected = Buffer.from(expectedHash, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch (_) {
      return false;
    }
  }

  generateId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  }

  generateBTalkId() {
    for (let i = 0; i < 20; i++) {
      const num = crypto.randomInt(100000, 999999);
      const candidate = `BT-${num}`;
      if (!this.db.users.some((u) => u.btalkId === candidate)) return candidate;
    }
    return `BT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }

  logAudit(actorUserId, action, meta = {}) {
    this.db.auditLogs.push({
      id: this.generateId('aud'),
      actorUserId: actorUserId || null,
      action: String(action),
      meta,
      createdAt: new Date().toISOString()
    });
    if (this.db.auditLogs.length > 1000) {
      this.db.auditLogs.splice(0, this.db.auditLogs.length - 1000);
    }
    this.scheduleSave();
  }
}

module.exports = {
  UnifiedStore,
  PLAN_QUOTAS,
  createDefaultAppConfig
};
