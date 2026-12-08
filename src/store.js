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
  process.env.NETLIFY_DB_URL ||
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
    this.pgDb = null;
    this.pgHydrated = false;
    this.pgConnected = false;
    this.pgLastSyncedAt = null;
    this.pgLastError = null;
    this._writePromise = null;
    this.load();
  }

  _hydrateFromObject(parsed) {
    if (!parsed || typeof parsed !== 'object') return false;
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
    this.pruneExpiredSessions();
    return migrated;
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (this._hydrateFromObject(parsed)) {
          this.scheduleSave();
        }
      }
    } catch (err) {
      console.error('[BimiStore] Failed to load store, starting clean:', err.message);
      this.db = createEmptyDb();
    }
    this.pruneExpiredSessions();
  }

  async _writeToPostgres(jsonStr, attempt = 0, allowSeedOnly = false) {
    if (!this.pgDb || typeof this.pgDb.sql !== 'function') return false;
    if (!this.pgHydrated && !allowSeedOnly) return false;
    try {
      if (allowSeedOnly) {
        await this.pgDb.sql`
          INSERT INTO btalk_store_snapshots (store_key, payload, updated_at)
          VALUES (${'primary'}, ${jsonStr}::jsonb, NOW())
          ON CONFLICT (store_key) DO NOTHING
        `;
      } else {
        await this.pgDb.sql`
          INSERT INTO btalk_store_snapshots (store_key, payload, updated_at)
          VALUES (${'primary'}, ${jsonStr}::jsonb, NOW())
          ON CONFLICT (store_key)
          DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
        `;
      }
      this.pgConnected = true;
      this.pgLastSyncedAt = new Date().toISOString();
      this.pgLastError = null;
      return true;
    } catch (err) {
      if (attempt === 0) {
        // Retry once in case an idle outbound connection was closed after 60s
        return this._writeToPostgres(jsonStr, 1, allowSeedOnly);
      }
      this.pgLastError = err && err.message ? err.message : String(err);
      console.error('[BimiStore] Postgres save failed:', this.pgLastError);
      return false;
    }
  }

  async attachPostgres(pgDb) {
    if (!pgDb || typeof pgDb.sql !== 'function') return false;
    // CRITICAL: Cancel any pre-hydration local save timers and wait for any in-flight disk write
    // BEFORE attaching pgDb, so an empty boot snapshot can NEVER overwrite production Postgres!
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._pendingWrite = false;
    if (this._writePromise) {
      try { await this._writePromise; } catch (_) {}
    }
    this.pgHydrated = false;
    try {
      const rows = await pgDb.sql`
        SELECT payload, updated_at
        FROM btalk_store_snapshots
        WHERE store_key = ${'primary'}
        LIMIT 1
      `;
      this.pgDb = pgDb;
      if (rows && rows.length > 0 && rows[0].payload) {
        const parsed = typeof rows[0].payload === 'string'
          ? JSON.parse(rows[0].payload)
          : rows[0].payload;
        this._hydrateFromObject(parsed);
        this.pgHydrated = true;
        this.pgConnected = true;
        this.pgLastSyncedAt = new Date().toISOString();
        this.pgLastError = null;
        console.log('[BimiStore] Loaded persistent state from Netlify Postgres:', {
          users: this.db.users.length,
          savedContacts: (this.db.savedContacts || []).length,
          conversations: this.db.conversations.length,
          messages: this.db.messages.length
        });
      } else {
        // First-ever seed ONLY (ON CONFLICT DO NOTHING guarantees it can NEVER wipe existing rows!)
        await this._writeToPostgres(JSON.stringify(this.db), 0, true);
        this.pgHydrated = true;
        console.log('[BimiStore] Seeded initial BTalk state into Netlify Postgres.');
      }
      return this.pgConnected;
    } catch (err) {
      this.pgLastError = err && err.message ? err.message : String(err);
      console.error('[BimiStore] Postgres attach failed:', this.pgLastError);
      return false;
    }
  }

  async flushPostgres() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (!this.pgDb || !this.pgHydrated) return false;
    if (this._writePromise) {
      try { await this._writePromise; } catch (_) {}
    }
    return this._writeToPostgres(JSON.stringify(this.db));
  }

  saveNow() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._scheduleAsyncWrite(true);
    if (this.pgDb && this.pgHydrated && typeof globalThis.__BTALK_WAIT_UNTIL__ === 'function') {
      globalThis.__BTALK_WAIT_UNTIL__(this._writePromise || this.flushPostgres());
    }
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
      const jsonStr = JSON.stringify(this.db);
      if (this.pgDb && this.pgHydrated) {
        await this._writeToPostgres(jsonStr);
      } else if (!process.env.NETLIFY_DB_URL) {
        try {
          const dir = path.dirname(this.filePath);
          await fs.promises.mkdir(dir, { recursive: true });
          const tmp = `${this.filePath}.${process.pid}.tmp`;
          await fs.promises.writeFile(tmp, jsonStr, 'utf8');
          await fs.promises.rename(tmp, this.filePath);
        } catch (err) {
          console.error('[BimiStore] Async file save failed:', err.message);
        }
      }
      this._writing = false;
      if (this._pendingWrite) {
        this._pendingWrite = false;
        this._scheduleAsyncWrite(false);
      }
    };
    if (immediate) {
      this._writePromise = run();
    } else {
      setImmediate(() => {
        this._writePromise = run();
      });
    }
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
