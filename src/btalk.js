/**
 * Bimi Connect — BTalk + Unified Identity + Chat-to-Meet + Smart Notes + Compliance Backend
 * Bright Career Technology Private Limited (BCT)
 *
 * Modular backend attached to server.js with zero external npm dependencies.
 * Preserves 100% of existing BMeet WebRTC room functionality.
 */

const crypto = require('crypto');
const { UnifiedStore, PLAN_QUOTAS } = require('./store');
const { getSmtpConfig, sendOtpEmail } = require('./mailer');

const SUPPORTED_LANGS = ['bn', 'en', 'hi', 'te', 'ta', 'mr', 'gu', 'kn', 'ml', 'pa', 'ur', 'es', 'fr', 'ar'];
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // ~10 MB base64 cap (~7.5 MB raw photos/videos/audio/docs)

function normalizePhone(countryCode, phone) {
  const cc = '+' + String(countryCode || '+91').replace(/[^0-9]/g, '').slice(0, 4);
  const digits = String(phone || '').replace(/[^0-9]/g, '').slice(0, 15);
  return { countryCode: cc === '+' ? '+91' : cc, phone: digits };
}

function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 28);
}

function createBTalkModule(deps) {
  const {
    readJsonBody,
    sendJson,
    getSecurityHeaders,
    translateTextServer,
    synthesizeSarvamTTS,
    rooms
  } = deps;

  const store = new UnifiedStore();
  // Active SSE connections per userId: Map<userId, Set<http.ServerResponse>>
  const userStreams = new Map();

  // Seed 2 ready-to-use Demo Test Accounts (Shyam & Ram) if database is fresh (skipped in isolated automated test DBs)
  function ensureDemoTestAccounts() {
    if (process.env.NODE_ENV === 'test') return;
    const ensureOne = (cfg) => {
      const exists = store.db.users.find((u) => u.status !== 'deleted' && (u.btalkId === cfg.btalkId || u.phone === cfg.phone));
      if (exists) {
        // Ensure seeded demo accounts remain active, have expected role, and valid demo PIN
        let changed = false;
        if (exists.status !== 'active') { exists.status = 'active'; changed = true; }
        if (cfg.role === 'admin' && exists.role !== 'admin') { exists.role = 'admin'; changed = true; }
        if (!store.verifySecret(cfg.pin, exists.pinSalt, exists.pinHash)) {
          const { salt, hash } = store.hashSecret(cfg.pin);
          exists.pinSalt = salt;
          exists.pinHash = hash;
          changed = true;
        }
        if (changed) store.scheduleSave();
        return exists;
      }
      const { salt, hash } = store.hashSecret(cfg.pin);
      const nowIso = new Date().toISOString();
      const u = {
        id: store.generateId('usr'),
        btalkId: cfg.btalkId,
        username: cfg.username,
        displayName: cfg.displayName,
        countryCode: '+91',
        phone: cfg.phone,
        phoneVisible: true,
        contactDiscoveryEnabled: true,
        email: '',
        bio: cfg.bio,
        speakLang: cfg.speakLang,
        listenLang: cfg.listenLang,
        pinSalt: salt,
        pinHash: hash,
        verified: true,
        role: cfg.role,
        plan: 'plus',
        translationUsedChars: 0,
        translationBonusChars: 100000,
        translationConsent: true,
        smartNotesConsent: true,
        accessibilityMode: false,
        assistMode: 'standard',
        dpdpConsentAt: nowIso,
        status: 'active',
        createdAt: nowIso,
        lastSeenAt: nowIso
      };
      store.db.users.push(u);
      return u;
    };

    const u1 = ensureOne({
      btalkId: 'BIMI-1001',
      username: 'demo1',
      displayName: 'B2B/B2M Demo 1 (Admin)',
      phone: '9000000001',
      pin: '1234',
      speakLang: 'bn',
      listenLang: 'en',
      role: 'admin',
      bio: 'Primary B2B & B2M Demo Account (Admin / Host)'
    });
    const u2 = ensureOne({
      btalkId: 'BIMI-1002',
      username: 'demo2',
      displayName: 'B2B Chat Demo 2',
      phone: '9000000002',
      pin: '1234',
      speakLang: 'en',
      listenLang: 'bn',
      role: 'user',
      bio: 'Secondary B2B Chat Demo Account (Mobile / User)'
    });

    // Ensure both demo accounts are already connected so the user can test Chat & Calling immediately!
    const rel = getContactRelation(u1.id, u2.id);
    if (!rel) {
      store.db.contacts.push({
        id: store.generateId('cnt'),
        userA: u1.id,
        userB: u2.id,
        status: 'accepted',
        requestedBy: u1.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }
    getOrCreateDirectConversation(u1.id, u2.id);
    if (!process.env.NETLIFY_DB_URL) {
      store.saveNow();
    }
  }
  if (!process.env.NETLIFY_DB_URL) {
    ensureDemoTestAccounts();
  }

  function isUserOnline(userId) {
    const set = userStreams.get(userId);
    return Boolean(set && set.size > 0);
  }

  function pushToUser(userId, event, data) {
    const set = userStreams.get(userId);
    if (!set) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      try { res.write(payload); } catch (_) {}
    }
  }

  function pushToUsers(userIds, event, data, excludeUserId = null) {
    for (const uid of new Set(userIds)) {
      if (excludeUserId && uid === excludeUserId) continue;
      pushToUser(uid, event, data);
    }
  }

  const PERMANENT_TOKEN_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000; // 10-year WhatsApp-style permanent login
  const TOKEN_HMAC_SECRET = process.env.BTALK_TOKEN_SECRET ||
    crypto.createHash('sha256')
      .update(`bctpl-btalk-permanent-auth-v1:${process.env.SMTP_USER || 'support@bctpl.org'}`)
      .digest('hex');

  function hashTokenForRevocation(token) {
    return crypto.createHash('sha256').update(String(token || '')).digest('hex').slice(0, 32);
  }

  function isTokenRevoked(token) {
    if (!Array.isArray(store.db.revokedTokens) || !token) return false;
    return store.db.revokedTokens.includes(hashTokenForRevocation(token));
  }

  function createPermanentToken(user) {
    const now = Date.now();
    const payload = {
      uid: user.id,
      btalkId: user.btalkId || '',
      email: user.email || '',
      phone: user.phone || '',
      cc: user.countryCode || '+91',
      name: user.displayName || 'BTalk User',
      iat: now,
      exp: now + PERMANENT_TOKEN_TTL_MS
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', TOKEN_HMAC_SECRET).update(encoded).digest('base64url');
    return `bt1.${encoded}.${sig}`;
  }

  function verifyPermanentToken(token) {
    if (!token || typeof token !== 'string' || !token.startsWith('bt1.')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, encoded, sig] = parts;
    const expected = crypto.createHmac('sha256', TOKEN_HMAC_SECRET).update(encoded).digest('base64url');
    try {
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (!payload || !payload.uid) return null;
      if (payload.exp && Date.now() > payload.exp) return null;
      return payload;
    } catch (_) {
      return null;
    }
  }

  function getBearerToken(req, parsed) {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    const qsToken = parsed.searchParams.get('token');
    return qsToken ? String(qsToken).trim() : '';
  }

  function getAuthUser(req, parsed) {
    const token = getBearerToken(req, parsed);
    if (!token) return null;
    if (isTokenRevoked(token)) return null;
    const now = Date.now();
    let session = store.db.sessions.find((s) => s.token === token && s.expiresAt > now);
    if (session) {
      const user = store.db.users.find((u) => u.id === session.userId && u.status !== 'deleted');
      if (user && user.status !== 'suspended') return { user, session };
    }

    // Fallback: Self-verifying 10-year signed token (survives server restarts, cold starts & deploys!)
    const verified = verifyPermanentToken(token);
    if (!verified) return null;

    let user = store.db.users.find((u) => u.status !== 'deleted' && u.id === verified.uid);
    if (!user && verified.email) {
      const em = String(verified.email).trim().toLowerCase();
      user = store.db.users.find((u) => u.status !== 'deleted' && String(u.email || '').trim().toLowerCase() === em);
    }
    if (!user && verified.phone) {
      user = store.db.users.find((u) => u.status !== 'deleted' && u.phone === verified.phone);
    }
    if (user && user.status === 'suspended') return null;

    // If a fresh cold instance hasn't synced yet, restore verified user cleanly from signed token
    if (!user) {
      const nowIso = new Date().toISOString();
      const { salt, hash } = store.hashSecret(crypto.randomBytes(16).toString('hex'));
      user = {
        id: verified.uid,
        btalkId: verified.btalkId || store.generateBTalkId(),
        username: `bt_${String(verified.uid).slice(-6)}`,
        displayName: verified.name || 'BTalk User',
        fullName: verified.name || 'BTalk User',
        countryCode: verified.cc || '+91',
        phone: verified.phone || '',
        phoneVisible: false,
        phoneVisibility: 'contacts',
        profilePhotoVisibility: 'everyone',
        onlineVisibility: 'everyone',
        bioVisibility: 'everyone',
        avatarDataUrl: '',
        contactDiscoveryEnabled: true,
        contactSyncEnabled: false,
        contactSyncConsentAt: null,
        email: verified.email || '',
        bio: 'Available on BTalk',
        speakLang: 'bn',
        listenLang: 'bn',
        pinSalt: salt,
        pinHash: hash,
        verified: false,
        role: 'user',
        plan: 'free',
        translationUsedChars: 0,
        translationBonusChars: 0,
        translationConsent: true,
        smartNotesConsent: false,
        accessibilityMode: false,
        assistMode: 'standard',
        dpdpConsentAt: nowIso,
        status: 'active',
        createdAt: nowIso,
        lastSeenAt: nowIso
      };
      store.db.users.push(user);
    }

    session = {
      token,
      userId: user.id,
      createdAt: verified.iat || now,
      expiresAt: verified.exp || (now + PERMANENT_TOKEN_TTL_MS)
    };
    if (!store.db.sessions.some((s) => s.token === token)) {
      store.db.sessions.push(session);
      store.scheduleSave();
    }
    return { user, session };
  }

  function ensureSavedContactsArray() {
    if (!Array.isArray(store.db.savedContacts)) store.db.savedContacts = [];
    return store.db.savedContacts;
  }

  function normalizePhoneKeys(raw, defaultCc = '+91') {
    const cleaned = String(raw || '').replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '').trim();
    let digits = cleaned.replace(/[^0-9]/g, '');
    if (digits.startsWith('00') && digits.length > 10) digits = digits.slice(2);
    if (digits.length < 7) return { keys: [], primaryKey: '', normalizedDisplay: cleaned };

    const keys = new Set();
    keys.add(digits);
    if (digits.length === 10) {
      keys.add(`91${digits}`);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      const ten = digits.slice(1);
      keys.add(ten);
      keys.add(`91${ten}`);
    } else if (digits.length === 12 && digits.startsWith('91')) {
      keys.add(digits.slice(2));
    } else if (digits.length > 10) {
      keys.add(digits.slice(-10));
    }
    const ccDigits = String(defaultCc || '').replace(/[^0-9]/g, '');
    if (ccDigits && digits.length === 10) {
      keys.add(`${ccDigits}${digits}`);
    }
    const list = Array.from(keys);
    return { keys: list, primaryKey: digits.length >= 10 ? digits.slice(-10) : digits, normalizedDisplay: cleaned };
  }

  function normalizePhoneKey(raw, defaultCc = '+91') {
    return normalizePhoneKeys(raw, defaultCc).primaryKey;
  }

  function isBlocked(userA, userB) {
    return isBlockedBetween(userA, userB);
  }

  function findActiveUserForSavedContact(sc, viewerId) {
    if (!sc) return null;
    if (sc.linkedUserId) {
      const linked = store.db.users.find((u) => u.id === sc.linkedUserId && u.status === 'active' && u.id !== viewerId);
      if (linked) return linked;
    }
    const scKey = sc.normalizedPhone || sc.phoneKey || normalizePhoneKey(sc.phone || '', sc.countryCode || '+91');
    const scEmail = String(sc.email || '').trim().toLowerCase();
    for (const u of store.db.users) {
      if (u.status !== 'active' || u.id === viewerId) continue;
      if (scKey) {
        const uKey = normalizePhoneKey(`${u.countryCode || ''}${u.phone || ''}`, u.countryCode || '+91');
        if (uKey && uKey === scKey) {
          sc.linkedUserId = u.id;
          sc.normalizedPhone = scKey;
          return u;
        }
      }
      if (scEmail && u.email && String(u.email).trim().toLowerCase() === scEmail) {
        sc.linkedUserId = u.id;
        return u;
      }
    }
    return null;
  }

  function ensureDirectConversationLinked(conv, viewerId) {
    if (!conv || conv.type !== 'direct') return conv;
    if (conv.memberIds.length >= 2) return conv;
    if (!conv.savedContactId) return conv;
    const sc = ensureSavedContactsArray().find((x) => x.id === conv.savedContactId && x.ownerUserId === viewerId);
    if (!sc) return conv;
    const matched = findActiveUserForSavedContact(sc, viewerId);
    if (!matched || isBlockedBetween(viewerId, matched.id)) return conv;

    // Upgrade 1-member saved-contact conversation into a real 2-member conversation!
    const existingTwoWay = store.db.conversations.find(
      (c) => c.type === 'direct' && c.id !== conv.id && c.memberIds.length === 2 &&
        c.memberIds.includes(viewerId) && c.memberIds.includes(matched.id)
    );
    if (existingTwoWay) {
      // Move any prior messages into the 2-way conversation so nothing is ever lost
      for (const m of store.db.messages) {
        if (m.conversationId === conv.id) m.conversationId = existingTwoWay.id;
      }
      store.db.conversations = store.db.conversations.filter((c) => c.id !== conv.id);
      store.scheduleSave();
      return existingTwoWay;
    }
    conv.memberIds = [viewerId, matched.id];
    const rel = getContactRelation(viewerId, matched.id);
    if (!rel) {
      store.db.contacts.push({
        id: store.generateId('cnt'),
        userA: viewerId,
        userB: matched.id,
        requestedBy: viewerId,
        status: 'accepted',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    } else if (rel.status !== 'accepted') {
      rel.status = 'accepted';
      rel.updatedAt = new Date().toISOString();
    }
    store.scheduleSave();
    return conv;
  }

  function linkIncomingContactsForUser(newUser) {
    if (!newUser || newUser.status !== 'active') return;
    const uKey = normalizePhoneKey(`${newUser.countryCode || ''}${newUser.phone || ''}`, newUser.countryCode || '+91');
    const uEmail = String(newUser.email || '').trim().toLowerCase();
    let changed = false;
    for (const sc of ensureSavedContactsArray()) {
      if (sc.ownerUserId === newUser.id || sc.linkedUserId === newUser.id) continue;
      const scKey = sc.normalizedPhone || sc.phoneKey || normalizePhoneKey(sc.phone || '', sc.countryCode || '+91');
      const scEmail = String(sc.email || '').trim().toLowerCase();
      if ((uKey && scKey && uKey === scKey) || (uEmail && scEmail && uEmail === scEmail)) {
        sc.linkedUserId = newUser.id;
        if (scKey) sc.normalizedPhone = scKey;
        changed = true;
        // Also upgrade any 1-member saved conversation for this owner
        const soloConv = store.db.conversations.find(
          (c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.length === 1 && c.memberIds[0] === sc.ownerUserId
        );
        if (soloConv) ensureDirectConversationLinked(soloConv, sc.ownerUserId);
      }
    }
    if (changed) store.scheduleSave();
  }

  function findDiscoverableUserByPhone(rawPhone, viewerId) {
    const { keys } = normalizePhoneKeys(rawPhone);
    if (!keys.length) return null;
    const keySet = new Set(keys);
    for (const u of store.db.users) {
      if (u.id === viewerId || u.status !== 'active') continue;
      if (u.contactDiscoveryEnabled === false) continue;
      if (isBlockedBetween(viewerId, u.id)) continue;
      const uKeys = normalizePhoneKeys(`${u.countryCode || ''}${u.phone || ''}`, u.countryCode || '+91').keys;
      if (uKeys.some((k) => keySet.has(k))) return u;
    }
    return null;
  }

  function getViewerSavedEntryForUser(viewerId, targetUserId) {
    if (!viewerId || !targetUserId) return null;
    return ensureSavedContactsArray().find(
      (sc) => sc.ownerUserId === viewerId && sc.linkedUserId === targetUserId
    ) || null;
  }

  function canSeeField(visibility, isSelf, isContact, isBlocked) {
    if (isSelf) return true;
    if (isBlocked) return false;
    const v = visibility || 'everyone';
    if (v === 'everyone') return true;
    if (v === 'contacts') return Boolean(isContact);
    return false;
  }

  function sanitizePublicUser(u, viewerId = null) {
    if (!u) return null;
    const isSelf = Boolean(viewerId && u.id === viewerId);
    const isBlocked = Boolean(viewerId && !isSelf && isBlockedBetween(viewerId, u.id));
    const rel = (viewerId && !isSelf) ? getContactRelation(viewerId, u.id) : null;
    const isContact = Boolean(rel && rel.status === 'accepted');

    const phoneVis = u.phoneVisibility || (u.phoneVisible ? 'everyone' : 'nobody');
    const photoVis = u.profilePhotoVisibility || 'everyone';
    const onlineVis = u.onlineVisibility || 'everyone';
    const bioVis = u.bioVisibility || 'everyone';

    const showPhone = canSeeField(phoneVis, isSelf, isContact, isBlocked);
    const showPhoto = canSeeField(photoVis, isSelf, isContact, isBlocked);
    const showOnline = canSeeField(onlineVis, isSelf, isContact, isBlocked);
    const showBio = canSeeField(bioVis, isSelf, isContact, isBlocked);

    const savedEntry = (!isSelf && viewerId) ? getViewerSavedEntryForUser(viewerId, u.id) : null;
    const savedName = savedEntry?.name ? savedEntry.name : null;

    return {
      id: u.id,
      btalkId: u.btalkId,
      username: u.username,
      displayName: savedName || u.displayName,
      officialName: u.displayName,
      savedName,
      savedContactId: savedEntry?.id || null,
      avatarDataUrl: showPhoto ? (u.avatarDataUrl || '') : '',
      countryCode: showPhone ? u.countryCode : null,
      phone: showPhone ? u.phone : null,
      phoneVisible: phoneVis === 'everyone',
      contactDiscoveryEnabled: u.contactDiscoveryEnabled !== false,
      email: isSelf ? (u.email || '') : null,
      bio: showBio ? (u.bio || '') : '',
      speakLang: u.speakLang || 'bn',
      listenLang: u.listenLang || 'en',
      verified: Boolean(u.verified),
      role: u.role || 'user',
      plan: u.plan || 'free',
      online: showOnline ? isUserOnline(u.id) : false,
      lastSeenAt: showOnline ? u.lastSeenAt : null,
      ...(isSelf ? {
        fullName: u.fullName || u.displayName,
        appLockEnabled: Boolean(u.appLockEnabled),
        phoneVisibility: phoneVis,
        profilePhotoVisibility: photoVis,
        onlineVisibility: onlineVis,
        bioVisibility: bioVis,
        contactSyncEnabled: Boolean(u.contactSyncEnabled),
        contactSyncConsentAt: u.contactSyncConsentAt || null,
        translationConsent: Boolean(u.translationConsent),
        smartNotesConsent: Boolean(u.smartNotesConsent),
        dpdpConsentAt: u.dpdpConsentAt || null,
        accessibilityMode: Boolean(u.accessibilityMode),
        assistMode: u.assistMode || 'standard',
        translationUsedChars: u.translationUsedChars || 0,
        translationBonusChars: u.translationBonusChars || 0,
        translationQuotaChars: (PLAN_QUOTAS[u.plan || 'free']?.monthlyTranslationChars || 25000) + (u.translationBonusChars || 0),
        createdAt: u.createdAt
      } : {})
    };
  }

  function serializeSavedContact(sc, viewerId) {
    let linkedUser = null;
    if (sc.linkedUserId) {
      const found = store.db.users.find((u) => u.id === sc.linkedUserId && u.status === 'active');
      if (found) linkedUser = found;
    } else if (sc.phone) {
      const matched = findDiscoverableUserByPhone(sc.phone, viewerId);
      if (matched) linkedUser = matched;
    }
    const blockedByMe = linkedUser
      ? store.db.blocks.some((b) => b.blockerId === viewerId && b.blockedId === linkedUser.id)
      : false;
    const rel = linkedUser ? getContactRelation(viewerId, linkedUser.id) : null;
    return {
      id: sc.id,
      name: sc.name,
      phone: sc.phone || '',
      countryCode: sc.countryCode || '+91',
      email: sc.email || '',
      notes: sc.notes || '',
      source: sc.source || 'manual',
      favorite: Boolean(sc.favorite),
      linkedUserId: linkedUser ? linkedUser.id : (sc.linkedUserId || null),
      relationStatus: rel ? rel.status : 'none',
      blockedByMe,
      user: linkedUser ? sanitizePublicUser(linkedUser, viewerId) : null,
      createdAt: sc.createdAt,
      updatedAt: sc.updatedAt
    };
  }

  function isBlockedBetween(userA, userB) {
    return store.db.blocks.some(
      (b) => (b.blockerId === userA && b.blockedId === userB) || (b.blockerId === userB && b.blockedId === userA)
    );
  }

  function getContactRelation(userA, userB) {
    return store.db.contacts.find(
      (c) => (c.userA === userA && c.userB === userB) || (c.userA === userB && c.userB === userA)
    );
  }

  function getOrCreateDirectConversation(userA, userB) {
    let conv = store.db.conversations.find(
      (c) => c.type === 'direct' && c.memberIds.length === 2 && c.memberIds.includes(userA) && c.memberIds.includes(userB)
    );
    if (!conv) {
      conv = {
        id: store.generateId('conv'),
        type: 'direct',
        title: '',
        memberIds: [userA, userB],
        adminIds: [userA, userB],
        createdBy: userA,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      store.db.conversations.push(conv);
      store.scheduleSave();
    }
    return conv;
  }

  function serializeConversation(conv, viewerId) {
    const members = conv.memberIds
      .map((uid) => store.db.users.find((u) => u.id === uid))
      .filter(Boolean)
      .map((u) => sanitizePublicUser(u, viewerId));

    const isSavedPhoneChat = Boolean(conv.type === 'direct' && conv.savedContactId && conv.memberIds.length === 1);
    const savedSc = isSavedPhoneChat
      ? (store.db.savedContacts || []).find((x) => x.id === conv.savedContactId && x.ownerUserId === viewerId)
      : null;
    const other = (conv.type === 'direct' && !isSavedPhoneChat)
      ? (members.find((m) => m.id !== viewerId) || members[0])
      : null;
    const nowMs = Date.now();
    const msgs = store.db.messages.filter(
      (m) => m.conversationId === conv.id &&
        !(m.hiddenFor || []).includes(viewerId) &&
        (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs)
    );
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    const pinnedRaw = conv.pinnedMessageId ? msgs.find((m) => m.id === conv.pinnedMessageId && !m.deletedAt) : null;
    const unreadCount = msgs.filter(
      (m) => m.senderId !== viewerId && !m.deletedAt && !(m.readBy || []).includes(viewerId)
    ).length;

    return {
      id: conv.id,
      type: conv.type,
      isSavedPhoneChat,
      savedContactId: isSavedPhoneChat ? (savedSc?.id || conv.savedContactId) : (other?.savedContactId || null),
      savedPhone: isSavedPhoneChat ? (savedSc?.phone || conv.phone || '') : '',
      title: conv.type === 'group'
        ? conv.title
        : isSavedPhoneChat
          ? (savedSc?.name || conv.title || 'Saved Contact')
          : (other?.displayName || 'BTalk Chat'),
      subtitle: conv.type === 'group'
        ? `${members.length} members`
        : isSavedPhoneChat
          ? (savedSc?.phone || conv.phone || 'Saved Contact')
          : (other ? `${other.online ? 'Online' : (other.phone ? `${other.countryCode || ''} ${other.phone}`.trim() : other.btalkId)}` : ''),
      otherUser: other,
      members,
      disappearSec: Number(conv.disappearSec || 0),
      pinnedMessage: pinnedRaw ? { id: pinnedRaw.id, text: (pinnedRaw.text || `[${pinnedRaw.kind}]`).slice(0, 120), senderId: pinnedRaw.senderId } : null,
      unreadCount,
      lastMessage: last ? {
        id: last.id,
        senderId: last.senderId,
        kind: last.kind,
        text: last.deletedAt ? 'Message deleted' : last.text,
        createdAt: last.createdAt
      } : null,
      updatedAt: conv.updatedAt
    };
  }

  function serializeMessage(m) {
    const sender = store.db.users.find((u) => u.id === m.senderId);
    let replyPreview = null;
    if (m.replyToId) {
      const orig = store.db.messages.find((x) => x.id === m.replyToId);
      if (orig) {
        const origSender = store.db.users.find((u) => u.id === orig.senderId);
        replyPreview = {
          id: orig.id,
          senderName: origSender?.displayName || 'User',
          text: orig.deletedAt ? 'Message deleted' : (orig.text || `[${orig.kind}]`).slice(0, 90)
        };
      }
    }
    return {
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      senderName: sender?.displayName || 'Bimi User',
      senderLang: sender?.speakLang || m.lang || 'bn',
      kind: m.kind,
      text: m.deletedAt ? 'This message was deleted' : m.text,
      originalText: m.deletedAt ? null : (m.originalText || null),
      translatedText: m.deletedAt ? null : (m.translatedText || null),
      translatedLang: m.deletedAt ? null : (m.translatedLang || null),
      lang: m.lang || 'bn',
      attachment: m.deletedAt ? null : (m.attachment || null),
      meetMeta: m.deletedAt ? null : (m.meetMeta || null),
      replyToId: m.replyToId || null,
      replyPreview,
      forwardedFrom: m.forwardedFrom || null,
      editedAt: m.editedAt || null,
      deletedAt: m.deletedAt || null,
      expiresAt: m.expiresAt || null,
      scamWarning: m.deletedAt ? null : (m.scamWarning || null),
      readBy: m.readBy || [],
      createdAt: m.createdAt
    };
  }

  function detectScamSignals(text) {
    const raw = String(text || '');
    if (!raw || raw.length < 8) return null;
    const rules = [
      { re: /\b(share|send|give)\s+(your\s+)?(otp|upi\s*pin|cvv|atm\s*pin|password)\b/i, level: 'high', reason: 'Possible OTP / UPI PIN scam — never share your OTP, PIN, or CVV.' },
      { re: /\b(kyc\s*(expired|blocked|suspended|update\s*immediately)|bank\s*account\s*(will\s*be\s*)?(blocked|suspended))\b/i, level: 'high', reason: 'Possible fake KYC / bank-block phishing message.' },
      { re: /\b(won\s+(a\s+)?(lottery|prize|jackpot|crore|lakh)|claim\s+your\s+prize|free\s+iphone)\b/i, level: 'high', reason: 'Possible lottery / prize scam alert.' },
      { re: /(https?:\/\/)?(bit\.ly|tinyurl\.com|rb\.gy|t\.ly|cutt\.ly)\/\S+/i, level: 'medium', reason: 'Shortened link detected — verify sender before tapping.' }
    ];
    for (const r of rules) {
      if (r.re.test(raw)) return { flagged: true, level: r.level, reason: r.reason };
    }
    return null;
  }

  function broadcastPresence(userId, online) {
    const relatedUserIds = new Set();
    for (const c of store.db.contacts) {
      if (c.status === 'accepted') {
        if (c.userA === userId) relatedUserIds.add(c.userB);
        if (c.userB === userId) relatedUserIds.add(c.userA);
      }
    }
    for (const conv of store.db.conversations) {
      if (conv.memberIds.includes(userId)) {
        conv.memberIds.forEach((id) => {
          if (id !== userId) relatedUserIds.add(id);
        });
      }
    }
    pushToUsers(Array.from(relatedUserIds), 'presence', {
      userId,
      online,
      lastSeenAt: new Date().toISOString()
    });
  }

  async function generateSmartNotes(lines, targetLang, roomCode) {
    const cleanLines = (Array.isArray(lines) ? lines : [])
      .map((l) => ({
        time: String(l.time || '').slice(0, 20),
        speaker: String(l.speaker || 'Participant').slice(0, 60),
        text: String(l.text || l.originalText || '').trim().slice(0, 500)
      }))
      .filter((l) => l.text);

    const tgt = SUPPORTED_LANGS.includes(targetLang) ? targetLang : 'en';
    const speakers = Array.from(new Set(cleanLines.map((l) => l.speaker)));

    const decisionPattern = /\b(agree|agreed|decided|decision|finalize|approved|confirm|confirmed|launch|সিদ্ধান্ত|একমত|চূড়ান্ত|তয়|सहमत|निर्णय)\b/i;
    const actionPattern = /\b(will|todo|action|follow up|send|prepare|share|export|schedule|review|complete|করব|করবেন|পাঠাব|তৈরি|करेंगे|भेजें)\b/i;

    const rawDecisions = cleanLines.filter((l) => decisionPattern.test(l.text)).slice(0, 8);
    const rawActions = cleanLines.filter((l) => actionPattern.test(l.text)).slice(0, 8);

    const translateLine = async (txt) => {
      if (!txt) return '';
      const tr = await translateTextServer(txt, 'auto', tgt);
      return tr?.translated || txt;
    };

    const summaryBase = cleanLines.length
      ? `Meeting ${roomCode || 'BMeet'} had ${cleanLines.length} recorded contributions across ${speakers.length} participant(s): ${speakers.join(', ')}. Key discussion points covered: ${cleanLines.slice(0, 4).map((l) => l.text).join(' | ')}`
      : `No spoken transcript or note items were captured yet for room ${roomCode || 'BMeet'}.`;

    const summaryTranslated = tgt === 'en' ? summaryBase : await translateLine(summaryBase);

    const decisions = await Promise.all(
      (rawDecisions.length ? rawDecisions : cleanLines.slice(-2)).map(async (l) => ({
        speaker: l.speaker,
        time: l.time,
        original: l.text,
        translated: await translateLine(l.text)
      }))
    );

    const actionItems = await Promise.all(
      (rawActions.length ? rawActions : cleanLines.slice(0, 2)).map(async (l) => ({
        owner: l.speaker,
        time: l.time,
        original: l.text,
        translated: await translateLine(l.text)
      }))
    );

    return {
      roomCode: roomCode || 'BMeet',
      targetLang: tgt,
      generatedAt: new Date().toISOString(),
      participantCount: speakers.length,
      participants: speakers,
      entryCount: cleanLines.length,
      summary: summaryTranslated,
      decisions,
      actionItems
    };
  }

  async function handleRequest(req, res, parsed) {
    const pathname = parsed.pathname;
    if (!pathname.startsWith('/api/btalk/')) return false;

    // ==================== 1. AUTHENTICATION & UNIFIED PROFILE ====================
    if (pathname === '/api/btalk/auth/register' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const displayName = String(body.displayName || '').trim().slice(0, 60);
        const { countryCode, phone } = normalizePhone(body.countryCode, body.phone);
        const pin = String(body.pin || '').trim();
        const username = normalizeUsername(body.username || '');
        const email = String(body.email || '').trim().slice(0, 100);
        const speakLang = SUPPORTED_LANGS.includes(body.speakLang) ? body.speakLang : 'bn';
        const listenLang = SUPPORTED_LANGS.includes(body.listenLang) ? body.listenLang : 'en';

        if (!displayName || displayName.length < 2) {
          return sendJson(res, 400, { error: 'Please enter a valid display name (at least 2 characters).' });
        }
        if (phone.length < 7) {
          return sendJson(res, 400, { error: 'Please enter a valid phone number with country code.' });
        }
        if (pin.length < 4 || pin.length > 32) {
          return sendJson(res, 400, { error: 'PIN / Password must be between 4 and 32 characters.' });
        }
        if (!body.dpdpConsent) {
          return sendJson(res, 400, { error: 'Please accept the Privacy Policy & DPDP data consent to create your Bimi Connect account.' });
        }

        const phoneKey = `${countryCode}${phone}`;
        if (store.db.users.some((u) => u.status !== 'deleted' && `${u.countryCode}${u.phone}` === phoneKey)) {
          return sendJson(res, 409, { error: 'This phone number is already registered on Bimi Connect. Please sign in.' });
        }
        if (username && store.db.users.some((u) => u.status !== 'deleted' && u.username === username)) {
          return sendJson(res, 409, { error: 'That @username is already taken. Please choose another.' });
        }

        const isFirstUser = store.db.users.filter((u) => u.status !== 'deleted').length === 0;
        const { salt, hash } = store.hashSecret(pin);
        const nowIso = new Date().toISOString();
        const user = {
          id: store.generateId('usr'),
          btalkId: store.generateBTalkId(),
          username: username || `bimi_${phone.slice(-4)}_${crypto.randomBytes(2).toString('hex')}`,
          displayName,
          countryCode,
          phone,
          phoneVisible: Boolean(body.phoneVisible),
          phoneVisibility: body.phoneVisible ? 'everyone' : 'nobody',
          profilePhotoVisibility: 'everyone',
          onlineVisibility: 'everyone',
          bioVisibility: 'everyone',
          avatarDataUrl: '',
          contactDiscoveryEnabled: body.contactDiscoveryEnabled !== false,
          contactSyncEnabled: false,
          contactSyncConsentAt: null,
          email: email || '',
          bio: '',
          speakLang,
          listenLang,
          pinSalt: salt,
          pinHash: hash,
          verified: isFirstUser,
          role: isFirstUser ? 'admin' : 'user',
          plan: 'free',
          translationUsedChars: 0,
          translationBonusChars: 0,
          translationConsent: Boolean(body.translationConsent),
          smartNotesConsent: Boolean(body.smartNotesConsent),
          accessibilityMode: false,
          assistMode: ['standard', 'text-assist', 'voice-assist'].includes(body.assistMode) ? body.assistMode : 'standard',
          dpdpConsentAt: nowIso,
          status: 'active',
          createdAt: nowIso,
          lastSeenAt: nowIso
        };

        store.db.users.push(user);
        linkIncomingContactsForUser(user);
        const token = crypto.randomBytes(32).toString('hex');
        store.db.sessions.push({
          token,
          userId: user.id,
          createdAt: Date.now(),
          expiresAt: Date.now() + 180 * 24 * 60 * 60 * 1000
        });
        store.logAudit(user.id, 'user.register', { role: user.role, countryCode });
        store.saveNow();

        return sendJson(res, 201, {
          ok: true,
          token,
          user: sanitizePublicUser(user, user.id)
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message || 'Invalid registration payload' });
      }
    }

    if (pathname === '/api/btalk/auth/login' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const identifier = String(body.identifier || '').trim();
        const pin = String(body.pin || body.password || '').trim();
        if (!identifier || !pin) {
          return sendJson(res, 400, { error: 'Please enter your Login ID and Password.' });
        }

        const cleanUser = normalizeUsername(identifier);
        const cleanDigits = identifier.replace(/[^0-9]/g, '');
        const upperId = identifier.toUpperCase();
        const lowerEmail = identifier.toLowerCase();

        const user = store.db.users.find((u) => {
          if (u.status === 'deleted') return false;
          if (u.btalkId && u.btalkId.toUpperCase() === upperId) return true;
          if (u.username && u.username.toLowerCase() === cleanUser) return true;
          if (u.email && u.email.toLowerCase() === lowerEmail) return true;
          if (cleanDigits.length >= 7 && (u.phone === cleanDigits || `${String(u.countryCode || '').replace('+', '')}${u.phone}` === cleanDigits)) return true;
          return false;
        });

        if (!user) {
          return sendJson(res, 401, {
            code: 'USER_NOT_FOUND',
            error: 'Wrong Login ID / Username not found. Please check your Login ID and try again.'
          });
        }
        if (!store.verifySecret(pin, user.pinSalt, user.pinHash)) {
          return sendJson(res, 401, {
            code: 'WRONG_PASSWORD',
            error: 'Wrong Password! Please check your password and try again.'
          });
        }
        if (user.status === 'suspended') {
          return sendJson(res, 403, { error: 'This account is suspended. Contact Bright Career Technology support.' });
        }

        user.lastSeenAt = new Date().toISOString();
        const token = crypto.randomBytes(32).toString('hex');
        store.db.sessions.push({
          token,
          userId: user.id,
          createdAt: Date.now(),
          expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
        });
        store.logAudit(user.id, 'user.login', {});
        store.saveNow();

        return sendJson(res, 200, {
          ok: true,
          token,
          user: sanitizePublicUser(user, user.id)
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 1b. PASSWORDLESS EMAIL & PHONE OTP AUTH (BTalk Flow) ====================
    if (pathname === '/api/btalk/auth/otp-request' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const rawEmail = String(body.email || '').trim().toLowerCase();
        const isEmailMode = Boolean(rawEmail) || body.mode === 'email';

        if (!Array.isArray(store.db.otpCodes)) store.db.otpCodes = [];
        const now = Date.now();
        store.db.otpCodes = store.db.otpCodes.filter((o) => o.expiresAt > now);

        const code = String(crypto.randomInt(100000, 999999));
        const { salt, hash } = store.hashSecret(code);

        if (isEmailMode) {
          if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
            return sendJson(res, 400, { error: 'Please enter a valid Email ID (e.g. name@gmail.com).' });
          }
          // Dedupe rapid double/triple taps within 10 seconds so only ONE OTP email is sent!
          const recentDup = store.db.otpCodes.find(
            (o) => o.mode === 'email' && o.email === rawEmail && (now - new Date(o.createdAt).getTime()) < 10000
          );
          const smtpCfg = getSmtpConfig();
          const existingUser = store.db.users.find(
            (u) => u.status !== 'deleted' && String(u.email || '').trim().toLowerCase() === rawEmail
          );
          if (recentDup && smtpCfg.configured) {
            return sendJson(res, 200, {
              ok: true,
              mode: 'email',
              otpId: recentDup.id,
              email: rawEmail,
              existingUser: Boolean(existingUser),
              expiresInSec: 300,
              emailSent: true,
              senderEmail: smtpCfg.from || 'support@bctpl.org',
              supportEmails: ['support@bctpl.org', 'contact@bctpl.org'],
              deliveryMode: 'email-smtp'
            });
          }

          const otpRecord = {
            id: store.generateId('otp'),
            mode: 'email',
            email: rawEmail,
            countryCode: '+91',
            phone: '',
            codeSalt: salt,
            codeHash: hash,
            attempts: 0,
            verifiedToken: null,
            expiresAt: now + 5 * 60 * 1000,
            createdAt: new Date(now).toISOString()
          };
          store.db.otpCodes.push(otpRecord);
          store.saveNow();

          if (smtpCfg.configured) {
            // Send SMTP in background via Netlify waitUntil so OTP screen opens INSTANTLY (<100ms)!
            const mailPromise = sendOtpEmail(rawEmail, code).then((r) => {
              if (!r.sent) console.error('[BTalkMail] Background OTP send failed:', r.reason);
              return r;
            }).catch((err) => console.error('[BTalkMail] Background OTP error:', err?.message || err));
            if (typeof globalThis.__BTALK_WAIT_UNTIL__ === 'function') {
              globalThis.__BTALK_WAIT_UNTIL__(mailPromise);
            }
            return sendJson(res, 200, {
              ok: true,
              mode: 'email',
              otpId: otpRecord.id,
              email: rawEmail,
              existingUser: Boolean(existingUser),
              expiresInSec: 300,
              emailSent: true,
              senderEmail: smtpCfg.from || 'support@bctpl.org',
              supportEmails: ['support@bctpl.org', 'contact@bctpl.org'],
              deliveryMode: 'email-smtp'
            });
          }

          const mailResult = await sendOtpEmail(rawEmail, code);
          return sendJson(res, 200, {
            ok: true,
            mode: 'email',
            otpId: otpRecord.id,
            email: rawEmail,
            existingUser: Boolean(existingUser),
            expiresInSec: 300,
            emailSent: Boolean(mailResult.sent),
            senderEmail: mailResult.from || 'support@bctpl.org',
            supportEmails: ['support@bctpl.org', 'contact@bctpl.org'],
            deliveryMode: mailResult.sent ? 'email-smtp' : 'demo-email',
            ...(mailResult.sent ? {} : { demoOtp: code })
          });
        }

        const { countryCode, phone } = normalizePhone(body.countryCode || '+91', body.phone || '');
        if (!phone || phone.length < 7) {
          return sendJson(res, 400, { error: 'Please enter a valid mobile phone number.' });
        }
        const otpRecord = {
          id: store.generateId('otp'),
          mode: 'phone',
          email: '',
          countryCode,
          phone,
          codeSalt: salt,
          codeHash: hash,
          attempts: 0,
          verifiedToken: null,
          expiresAt: now + 5 * 60 * 1000,
          createdAt: new Date(now).toISOString()
        };
        store.db.otpCodes.push(otpRecord);
        store.saveNow();

        const existingUser = store.db.users.find(
          (u) => u.status !== 'deleted' && u.phone === phone && (u.countryCode === countryCode || !u.countryCode)
        );
        return sendJson(res, 200, {
          ok: true,
          mode: 'phone',
          otpId: otpRecord.id,
          countryCode,
          phone,
          existingUser: Boolean(existingUser),
          expiresInSec: 300,
          deliveryMode: process.env.SMS_API_KEY ? 'sms' : 'demo-sms',
          ...(process.env.SMS_API_KEY ? {} : { demoOtp: code })
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message || 'Could not request OTP.' });
      }
    }

    if (pathname === '/api/btalk/auth/otp-verify' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const otpId = String(body.otpId || '').trim();
        const otp = String(body.otp || '').replace(/[^0-9]/g, '').trim();
        const rawEmail = String(body.email || '').trim().toLowerCase();
        const { countryCode, phone } = normalizePhone(body.countryCode || '+91', body.phone || '');
        if (!otp || otp.length < 4) {
          return sendJson(res, 400, { error: 'Please enter the 6-digit OTP.' });
        }
        if (!Array.isArray(store.db.otpCodes)) store.db.otpCodes = [];
        const rec = store.db.otpCodes.find((o) => {
          if (otpId) return o.id === otpId;
          if (rawEmail && o.email === rawEmail) return true;
          return o.phone === phone && o.countryCode === countryCode;
        });
        if (!rec || Date.now() > rec.expiresAt) {
          return sendJson(res, 410, { error: 'OTP expired. Please request a new OTP.' });
        }
        if (rec.attempts >= 5) {
          return sendJson(res, 429, { error: 'Too many wrong OTP attempts. Please request a new OTP.' });
        }
        if (!store.verifySecret(otp, rec.codeSalt, rec.codeHash)) {
          rec.attempts += 1;
          store.scheduleSave();
          return sendJson(res, 401, { error: 'Invalid OTP code. Please check and try again.' });
        }

        const existing = rec.mode === 'email' && rec.email
          ? store.db.users.find((u) => u.status !== 'deleted' && String(u.email || '').trim().toLowerCase() === rec.email)
          : store.db.users.find((u) => u.status !== 'deleted' && u.phone === rec.phone && (u.countryCode === rec.countryCode || !u.countryCode));

        if (existing) {
          if (existing.status === 'suspended') {
            return sendJson(res, 403, { error: 'This account is suspended. Contact Bright Career Technology support.' });
          }
          existing.lastSeenAt = new Date().toISOString();
          linkIncomingContactsForUser(existing);
          const token = createPermanentToken(existing);
          store.db.sessions.push({
            token,
            userId: existing.id,
            createdAt: Date.now(),
            expiresAt: Date.now() + PERMANENT_TOKEN_TTL_MS
          });
          store.db.otpCodes = store.db.otpCodes.filter((o) => o.id !== rec.id);
          store.logAudit(existing.id, rec.mode === 'email' ? 'user.email_otp_login' : 'user.otp_login', {});
          store.saveNow();
          if (typeof store.flushPostgres === 'function' && store.pgDb) {
            await store.flushPostgres().catch(() => {});
          }
          return sendJson(res, 200, {
            ok: true,
            isNewUser: false,
            token,
            user: sanitizePublicUser(existing, existing.id)
          });
        }

        rec.verifiedToken = crypto.randomBytes(24).toString('hex');
        rec.expiresAt = Date.now() + 15 * 60 * 1000;
        store.saveNow();
        return sendJson(res, 200, {
          ok: true,
          isNewUser: true,
          mode: rec.mode || 'phone',
          verificationToken: rec.verifiedToken,
          email: rec.email || '',
          countryCode: rec.countryCode || '+91',
          phone: rec.phone || ''
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message || 'OTP verification failed.' });
      }
    }

    if (pathname === '/api/btalk/auth/otp-complete' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const verificationToken = String(body.verificationToken || '').trim();
        const displayName = String(body.displayName || '').trim().slice(0, 60);
        const fullName = String(body.fullName || displayName).trim().slice(0, 80);
        const optionalEmail = String(body.email || '').trim().toLowerCase().slice(0, 100);
        const optionalCountryCode = String(body.countryCode || '+91').trim().slice(0, 6);
        const rawPhoneProvided = String(body.phone || '').trim();
        const optionalPhoneRaw = rawPhoneProvided.replace(/[^0-9]/g, '').slice(0, 15);
        if (rawPhoneProvided && (optionalPhoneRaw.length < 7 || optionalPhoneRaw.length > 15)) {
          return sendJson(res, 400, { error: 'Please enter a valid mobile number (7–15 digits) or leave it blank to skip.' });
        }
        const speakLang = SUPPORTED_LANGS.includes(body.speakLang) ? body.speakLang : 'bn';
        const listenLang = SUPPORTED_LANGS.includes(body.listenLang) ? body.listenLang : 'hi';
        const avatarDataUrl = typeof body.avatarDataUrl === 'string' && body.avatarDataUrl.startsWith('data:image/') && body.avatarDataUrl.length <= 450000
          ? body.avatarDataUrl
          : '';

        if (!verificationToken) return sendJson(res, 401, { error: 'Verification required first.' });
        if (!displayName || displayName.length < 2) {
          return sendJson(res, 400, { error: 'Please enter your BTalk Display Name (min 2 chars).' });
        }
        if (!Array.isArray(store.db.otpCodes)) store.db.otpCodes = [];
        const rec = store.db.otpCodes.find((o) => o.verifiedToken === verificationToken && Date.now() <= o.expiresAt);
        if (!rec) {
          return sendJson(res, 410, { error: 'Verification session expired. Please verify your Email or Phone again.' });
        }

        const finalEmail = rec.email || optionalEmail || '';
        const finalPhone = rec.phone || optionalPhoneRaw || '';
        const existing = finalEmail
          ? store.db.users.find((u) => u.status !== 'deleted' && String(u.email || '').trim().toLowerCase() === finalEmail)
          : (finalPhone ? store.db.users.find((u) => u.status !== 'deleted' && u.phone === finalPhone) : null);

        if (existing) {
          existing.displayName = displayName;
          existing.fullName = fullName;
          if (finalEmail) existing.email = finalEmail;
          if (finalPhone && !existing.phone) existing.phone = finalPhone;
          if (avatarDataUrl) existing.avatarDataUrl = avatarDataUrl;
          existing.speakLang = speakLang;
          existing.listenLang = listenLang;
          linkIncomingContactsForUser(existing);
          const token = createPermanentToken(existing);
          store.db.sessions.push({
            token,
            userId: existing.id,
            createdAt: Date.now(),
            expiresAt: Date.now() + PERMANENT_TOKEN_TTL_MS
          });
          store.db.otpCodes = store.db.otpCodes.filter((o) => o.id !== rec.id);
          store.saveNow();
          if (typeof store.flushPostgres === 'function' && store.pgDb) {
            await store.flushPostgres().catch(() => {});
          }
          return sendJson(res, 200, { ok: true, token, user: sanitizePublicUser(existing, existing.id) });
        }

        const isFirstUser = store.db.users.filter((u) => u.status !== 'deleted').length === 0;
        const { salt, hash } = store.hashSecret(crypto.randomBytes(16).toString('hex'));
        const nowIso = new Date().toISOString();
        const unameBase = finalPhone
          ? finalPhone.slice(-4)
          : (finalEmail ? finalEmail.split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 8) : 'user');
        const user = {
          id: store.generateId('usr'),
          btalkId: store.generateBTalkId(),
          username: `bt_${unameBase || 'usr'}_${crypto.randomBytes(2).toString('hex')}`,
          displayName,
          fullName,
          countryCode: optionalCountryCode || rec.countryCode || '+91',
          phone: finalPhone,
          phoneVerified: false,
          phoneVisible: false,
          phoneVisibility: 'contacts',
          profilePhotoVisibility: 'everyone',
          onlineVisibility: 'everyone',
          bioVisibility: 'everyone',
          avatarDataUrl,
          contactDiscoveryEnabled: true,
          contactSyncEnabled: false,
          contactSyncConsentAt: null,
          email: finalEmail,
          bio: 'Available on BTalk',
          speakLang,
          listenLang,
          pinSalt: salt,
          pinHash: hash,
          verified: isFirstUser,
          role: isFirstUser ? 'admin' : 'user',
          plan: 'free',
          translationUsedChars: 0,
          translationBonusChars: 0,
          translationConsent: body.translationConsent !== false,
          smartNotesConsent: false,
          accessibilityMode: false,
          assistMode: 'standard',
          dpdpConsentAt: nowIso,
          status: 'active',
          createdAt: nowIso,
          lastSeenAt: nowIso
        };
        store.db.users.push(user);
        linkIncomingContactsForUser(user);
        const token = createPermanentToken(user);
        store.db.sessions.push({
          token,
          userId: user.id,
          createdAt: Date.now(),
          expiresAt: Date.now() + PERMANENT_TOKEN_TTL_MS
        });
        store.db.otpCodes = store.db.otpCodes.filter((o) => o.id !== rec.id);
        store.logAudit(user.id, 'user.otp_register', { countryCode: rec.countryCode });
        store.saveNow();
        if (typeof store.flushPostgres === 'function' && store.pgDb) {
          await store.flushPostgres().catch(() => {});
        }

        return sendJson(res, 201, {
          ok: true,
          token,
          user: sanitizePublicUser(user, user.id)
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message || 'Could not complete BTalk profile setup.' });
      }
    }

    // Public App Config & PWA Version (drives official B2B B2M branding, module toggles & automatic update checks)
    if (pathname === '/api/btalk/app-config' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, config: store.db.appConfig });
    }

    if (pathname === '/api/btalk/version' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        appName: store.db.appConfig?.appName || 'BMeet & BTalk',
        version: store.db.appConfig?.pwa?.version || '2.1.0',
        swCache: 'bmeet-btalk-v9',
        updatedAt: store.db.appConfig?.updatedAt || new Date().toISOString()
      });
    }

    // Public invite resolution (allows Guest Meeting joining or Invite preview before login)
    if (pathname === '/api/btalk/invites/resolve' && req.method === 'GET') {
      const token = String(parsed.searchParams.get('token') || '').trim();
      const inv = store.db.invitations.find((i) => i.token === token);
      if (!inv) return sendJson(res, 404, { error: 'Invitation link not found.' });
      if (inv.expiresAt && Date.now() > inv.expiresAt) {
        return sendJson(res, 410, { error: 'This invitation link has expired.' });
      }
      if (inv.maxUses && inv.uses >= inv.maxUses) {
        return sendJson(res, 410, { error: 'This invitation link has reached its maximum uses.' });
      }
      const creator = store.db.users.find((u) => u.id === inv.creatorId && u.status !== 'deleted');
      return sendJson(res, 200, {
        ok: true,
        invite: {
          token: inv.token,
          type: inv.type,
          roomCode: inv.roomCode || null,
          expiresAt: inv.expiresAt,
          creator: creator ? {
            id: creator.id,
            displayName: creator.displayName,
            btalkId: creator.btalkId,
            username: creator.username
          } : null
        }
      });
    }

    // Public Smart Notes generator (also usable by Guest BMeet hosts with explicit consent)
    if (pathname === '/api/btalk/smart-notes/generate' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!body.consentConfirmed) {
          return sendJson(res, 403, {
            error: 'Participant notice & consent is required before generating Bimi Smart Notes.',
            consentRequired: true
          });
        }
        const notes = await generateSmartNotes(body.lines || [], body.targetLang || 'en', body.roomCode || 'BMeet');
        const auth = getAuthUser(req, parsed);
        if (auth) {
          store.logAudit(auth.user.id, 'smart-notes.generate', { roomCode: notes.roomCode, targetLang: notes.targetLang });
        }
        return sendJson(res, 200, { ok: true, smartNotes: notes });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== AUTH-REQUIRED ROUTES BELOW ====================
    const auth = getAuthUser(req, parsed);
    if (!auth) {
      return sendJson(res, 401, { error: 'Please sign in to your Bimi Connect account.' });
    }
    const { user, session } = auth;

    if (pathname === '/api/btalk/auth/logout' && req.method === 'POST') {
      store.db.sessions = store.db.sessions.filter((s) => s.token !== session.token);
      if (!Array.isArray(store.db.revokedTokens)) store.db.revokedTokens = [];
      store.db.revokedTokens.push(hashTokenForRevocation(session.token));
      if (store.db.revokedTokens.length > 1000) store.db.revokedTokens.splice(0, store.db.revokedTokens.length - 1000);
      store.logAudit(user.id, 'user.logout', {});
      store.saveNow();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/btalk/me' && req.method === 'GET') {
      const permanentToken = session.token && session.token.startsWith('bt1.')
        ? session.token
        : createPermanentToken(user);
      return sendJson(res, 200, {
        ok: true,
        user: sanitizePublicUser(user, user.id),
        permanentToken,
        plans: PLAN_QUOTAS
      });
    }

    if (pathname === '/api/btalk/me/update' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (typeof body.displayName === 'string' && body.displayName.trim().length >= 2) {
          user.displayName = body.displayName.trim().slice(0, 60);
        }
        if (typeof body.fullName === 'string' && body.fullName.trim().length >= 2) {
          user.fullName = body.fullName.trim().slice(0, 80);
        }
        if (typeof body.username === 'string') {
          const nextU = normalizeUsername(body.username);
          if (nextU && nextU !== user.username) {
            if (store.db.users.some((u) => u.id !== user.id && u.status !== 'deleted' && u.username === nextU)) {
              return sendJson(res, 409, { error: 'That @username is already taken.' });
            }
            user.username = nextU;
          }
        }
        if (typeof body.bio === 'string') user.bio = body.bio.trim().slice(0, 180);
        let linkedContactInfoChanged = false;
        if (typeof body.email === 'string') {
          const nextEmail = body.email.trim().toLowerCase().slice(0, 100);
          if (nextEmail !== user.email) linkedContactInfoChanged = true;
          user.email = nextEmail;
        }
        if (typeof body.phone === 'string' && body.phone.trim()) {
          const normP = normalizePhone(body.countryCode || user.countryCode || '+91', body.phone);
          if (normP.phone.length >= 7) {
            const clash = store.db.users.find((u) => u.id !== user.id && u.status !== 'deleted' && u.phone === normP.phone);
            if (clash) return sendJson(res, 409, { error: 'That phone number is already used by another account.' });
            user.countryCode = normP.countryCode;
            user.phone = normP.phone;
            linkedContactInfoChanged = true;
          }
        }
        if (linkedContactInfoChanged) {
          try { linkIncomingContactsForUser(user); } catch (_) {}
        }
        if (typeof body.avatarDataUrl === 'string') {
          if (body.avatarDataUrl === '') {
            user.avatarDataUrl = '';
          } else if (body.avatarDataUrl.startsWith('data:image/') && body.avatarDataUrl.length <= 450000) {
            user.avatarDataUrl = body.avatarDataUrl;
          } else {
            return sendJson(res, 400, { error: 'Profile photo must be an image under 350 KB.' });
          }
        }
        const VIS_OPTS = ['everyone', 'contacts', 'nobody'];
        if (VIS_OPTS.includes(body.phoneVisibility)) {
          user.phoneVisibility = body.phoneVisibility;
          user.phoneVisible = body.phoneVisibility === 'everyone';
        } else if (typeof body.phoneVisible === 'boolean') {
          user.phoneVisible = body.phoneVisible;
          user.phoneVisibility = body.phoneVisible ? 'everyone' : 'nobody';
        }
        if (VIS_OPTS.includes(body.profilePhotoVisibility)) user.profilePhotoVisibility = body.profilePhotoVisibility;
        if (VIS_OPTS.includes(body.onlineVisibility)) user.onlineVisibility = body.onlineVisibility;
        if (VIS_OPTS.includes(body.bioVisibility)) user.bioVisibility = body.bioVisibility;
        if (typeof body.contactDiscoveryEnabled === 'boolean') user.contactDiscoveryEnabled = body.contactDiscoveryEnabled;
        if (typeof body.contactSyncEnabled === 'boolean') {
          user.contactSyncEnabled = body.contactSyncEnabled;
          if (body.contactSyncEnabled && !user.contactSyncConsentAt) {
            user.contactSyncConsentAt = new Date().toISOString();
          }
        }
        if (SUPPORTED_LANGS.includes(body.speakLang)) user.speakLang = body.speakLang;
        if (SUPPORTED_LANGS.includes(body.listenLang)) user.listenLang = body.listenLang;
        if (typeof body.translationConsent === 'boolean') user.translationConsent = body.translationConsent;
        if (typeof body.smartNotesConsent === 'boolean') user.smartNotesConsent = body.smartNotesConsent;
        if (typeof body.accessibilityMode === 'boolean') user.accessibilityMode = body.accessibilityMode;
        if (['standard', 'text-assist', 'voice-assist'].includes(body.assistMode)) {
          user.assistMode = body.assistMode;
          user.accessibilityMode = body.assistMode !== 'standard';
        }
        user.lastSeenAt = new Date().toISOString();
        store.logAudit(user.id, 'user.profile_update', {
          translationConsent: user.translationConsent,
          phoneVisibility: user.phoneVisibility,
          contactSyncEnabled: Boolean(user.contactSyncEnabled)
        });
        store.saveNow();
        return sendJson(res, 200, { ok: true, user: sanitizePublicUser(user, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Security App Lock PIN Set / Disable & Verify
    if (pathname === '/api/btalk/me/pin-set' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (body.enabled === false) {
          user.appLockEnabled = false;
          user.appLockPinSalt = '';
          user.appLockPinHash = '';
          store.logAudit(user.id, 'security.pin_disabled', {});
          store.saveNow();
          return sendJson(res, 200, { ok: true, appLockEnabled: false });
        }
        const pin = String(body.pin || '').replace(/[^0-9]/g, '').trim();
        if (pin.length < 4 || pin.length > 6) {
          return sendJson(res, 400, { error: 'Security PIN must be 4 to 6 digits.' });
        }
        const { salt, hash } = store.hashSecret(pin);
        user.appLockEnabled = true;
        user.appLockPinSalt = salt;
        user.appLockPinHash = hash;
        store.logAudit(user.id, 'security.pin_enabled', {});
        store.saveNow();
        return sendJson(res, 200, { ok: true, appLockEnabled: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/me/pin-verify' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!user.appLockEnabled || !user.appLockPinHash) {
          return sendJson(res, 200, { ok: true, verified: true });
        }
        const pin = String(body.pin || '').replace(/[^0-9]/g, '').trim();
        const valid = store.verifySecret(pin, user.appLockPinSalt, user.appLockPinHash);
        if (!valid) return sendJson(res, 401, { error: 'Incorrect Security PIN. Please try again.' });
        return sendJson(res, 200, { ok: true, verified: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/me/export' && req.method === 'GET') {
      const exportPayload = {
        exportedAt: new Date().toISOString(),
        platform: 'Bimi Connect (Bright Career Technology Private Limited)',
        profile: sanitizePublicUser(user, user.id),
        contacts: store.db.contacts.filter((c) => c.userA === user.id || c.userB === user.id),
        savedContacts: ensureSavedContactsArray().filter((sc) => sc.ownerUserId === user.id),
        translationUsage: store.db.translationUsage.filter((t) => t.userId === user.id),
        callSessions: store.db.callSessions.filter((c) => c.callerId === user.id || c.calleeIds.includes(user.id)),
        messagesSent: store.db.messages
          .filter((m) => m.senderId === user.id && !m.deletedAt)
          .map((m) => ({ id: m.id, conversationId: m.conversationId, kind: m.kind, text: m.text, createdAt: m.createdAt }))
      };
      store.logAudit(user.id, 'dpdp.data_export', {});
      res.writeHead(200, getSecurityHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="Bimi_Connect_Data_${user.btalkId}.json"`
      }));
      return res.end(JSON.stringify(exportPayload, null, 2));
    }

    if (pathname === '/api/btalk/me/delete' && req.method === 'POST') {
      user.status = 'deleted';
      user.displayName = 'Deleted Bimi User';
      user.phone = '';
      user.email = '';
      user.bio = '';
      user.username = '';
      user.avatarDataUrl = '';
      user.contactSyncEnabled = false;
      user.contactSyncConsentAt = null;
      store.db.savedContacts = ensureSavedContactsArray().filter((sc) => sc.ownerUserId !== user.id);
      store.db.sessions = store.db.sessions.filter((s) => s.userId !== user.id);
      store.db.invitations = store.db.invitations.filter((i) => i.creatorId !== user.id);
      store.logAudit(user.id, 'dpdp.account_deleted', {});
      store.saveNow();
      return sendJson(res, 200, { ok: true, message: 'Your account and personal identifiers have been deleted.' });
    }

    // ==================== 2. REAL-TIME PERSONAL SSE STREAM ====================
    if (pathname === '/api/btalk/stream' && req.method === 'GET') {
      res.writeHead(200, getSecurityHeaders({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      }));
      if (typeof res.flushHeaders === 'function') res.flushHeaders();

      if (!userStreams.has(user.id)) userStreams.set(user.id, new Set());
      const streamSet = userStreams.get(user.id);
      // Cap active streams per user to prevent stale mobile connections exhausting server slots
      if (streamSet.size >= 3) {
        const oldest = streamSet.values().next().value;
        if (oldest) {
          streamSet.delete(oldest);
          try { oldest.end(); } catch (_) {}
        }
      }
      const wasOffline = streamSet.size === 0;
      streamSet.add(res);
      user.lastSeenAt = new Date().toISOString();

      try {
        res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id, btalkId: user.btalkId, time: Date.now() })}\n\n`);
      } catch (_) {}

      if (wasOffline) broadcastPresence(user.id, true);

      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch (_) {}
      }, 10000);

      req.on('close', () => {
        clearInterval(keepAlive);
        const set = userStreams.get(user.id);
        if (set) {
          set.delete(res);
          if (set.size === 0) {
            userStreams.delete(user.id);
            user.lastSeenAt = new Date().toISOString();
            store.scheduleSave();
            broadcastPresence(user.id, false);
          }
        }
      });
      return true;
    }

    // ==================== 2b. ULTRA-FAST REAL-TIME SYNC FALLBACK (4G/5G RESILIENCE) ====================
    if (pathname === '/api/btalk/sync' && req.method === 'GET') {
      linkIncomingContactsForUser(user);
      const convId = String(parsed.searchParams.get('convId') || '').trim();
      const sinceMs = Number(parsed.searchParams.get('since') || 0);
      const nowMs = Date.now();
      const conversations = store.db.conversations
        .filter((c) => c.memberIds.includes(user.id))
        .map((c) => serializeConversation(c, user.id))
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

      let activeMessages = null;
      if (convId) {
        const conv = store.db.conversations.find((c) => c.id === convId && c.memberIds.includes(user.id));
        if (conv) {
          activeMessages = store.db.messages
            .filter((m) => m.conversationId === conv.id && (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs) && (!sinceMs || new Date(m.createdAt).getTime() >= sinceMs - 2000))
            .slice(-100)
            .map(serializeMessage);
        }
      }

      const incomingCalls = (store.db.callSessions || [])
        .filter((c) => c.status === 'ringing' && c.calleeIds.includes(user.id) && (nowMs - new Date(c.startedAt).getTime()) < 60000)
        .map((c) => {
          const caller = store.db.users.find((u) => u.id === c.callerId);
          return {
            call: serializeCallForViewer(c, user.id),
            conversationTitle: c.title || caller?.displayName || 'BTalk Contact',
            caller: caller ? sanitizePublicUser(caller, user.id) : { id: c.callerId, displayName: c.callerName || 'BTalk Contact' }
          };
        });

      const activeCallIds = incomingCalls.map((ic) => ic.call.id);

      const userConvIds = new Set(conversations.map((c) => c.id));
      const unreadMessages = (store.db.messages || [])
        .filter((m) =>
          userConvIds.has(m.conversationId) &&
          m.senderId !== user.id &&
          !m.deletedAt &&
          m.kind !== 'meet-invite' &&
          (!Array.isArray(m.readBy) || !m.readBy.includes(user.id)) &&
          (nowMs - new Date(m.createdAt).getTime()) < 10 * 60 * 1000
        )
        .slice(-10)
        .map((m) => {
          const sender = store.db.users.find((u) => u.id === m.senderId);
          return {
            id: m.id,
            conversationId: m.conversationId,
            senderName: sender?.displayName || 'BTalk Contact',
            kind: m.kind,
            preview: m.kind === 'text' ? String(m.text || '').slice(0, 100) : `[${m.kind}]`,
            createdAt: m.createdAt
          };
        });

      const missedCalls = (store.db.callSessions || [])
        .filter((c) =>
          c.calleeIds.includes(user.id) &&
          c.status === 'missed' &&
          (nowMs - new Date(c.startedAt).getTime()) < 10 * 60 * 1000
        )
        .slice(-5)
        .map((c) => {
          const caller = store.db.users.find((u) => u.id === c.callerId);
          return {
            id: c.id,
            conversationId: c.conversationId || '',
            callerName: caller?.displayName || c.callerName || 'BTalk Contact',
            mode: c.mode || 'voice',
            startedAt: c.startedAt
          };
        });

      return sendJson(res, 200, {
        ok: true,
        serverTime: nowMs,
        conversations,
        activeMessages,
        incomingCalls,
        activeCallIds,
        unreadMessages,
        missedCalls,
        appUpdate: {
          version: '5.3',
          versionCode: 39,
          downloadUrl: 'https://btalk-bctpl.netlify.app/download/btalk.apk'
        }
      });
    }

    // Authenticated Device Push Token & Notification Privacy Registration
    if (pathname === '/api/btalk/push-token' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const deviceToken = String(body.deviceToken || '').trim().slice(0, 240);
        if (!deviceToken) return sendJson(res, 400, { error: 'deviceToken is required.' });
        if (!Array.isArray(store.db.pushTokens)) store.db.pushTokens = [];
        const existingIdx = store.db.pushTokens.findIndex((p) => p.userId === user.id && p.deviceToken === deviceToken);
        const rec = {
          userId: user.id,
          deviceToken,
          platform: ['android', 'ios', 'web'].includes(body.platform) ? body.platform : 'web',
          lockScreenPrivacy: body.lockScreenPrivacy !== false,
          notificationsEnabled: Boolean(body.notificationsEnabled),
          updatedAt: new Date().toISOString()
        };
        if (existingIdx >= 0) store.db.pushTokens[existingIdx] = rec;
        else store.db.pushTokens.push(rec);
        if (store.db.pushTokens.length > 500) {
          store.db.pushTokens.splice(0, store.db.pushTokens.length - 500);
        }
        store.scheduleSave();
        return sendJson(res, 200, { ok: true, registered: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 3. CONTACTS, SEARCH, BLOCK & INVITATIONS ====================
    if (pathname === '/api/btalk/users/search' && req.method === 'GET') {
      const q = String(parsed.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { ok: true, results: [] });

      const qLower = q.toLowerCase().replace(/^@/, '');
      const qUpper = q.toUpperCase();
      const qDigits = q.replace(/[^0-9]/g, '');
      const qPhoneKey = qDigits.length >= 7 ? normalizePhoneKey(qDigits) : '';

      const matches = store.db.users
        .filter((u) => {
          if (u.id === user.id || u.status !== 'active') return false;
          if (isBlockedBetween(user.id, u.id)) return false;
          if (u.btalkId === qUpper || u.btalkId.includes(qUpper)) return true;
          if (u.username && u.username.toLowerCase().includes(qLower)) return true;
          if (u.displayName && u.displayName.toLowerCase().includes(qLower)) return true;
          if (u.fullName && u.fullName.toLowerCase().includes(qLower)) return true;
          if (u.email && u.email.toLowerCase().includes(qLower)) return true;
          if (qDigits.length >= 6 && u.phone && u.contactDiscoveryEnabled !== false) {
            const uKey = normalizePhoneKey(u.phone);
            if (u.phone.includes(qDigits) || (qPhoneKey && uKey && (uKey === qPhoneKey || uKey.endsWith(qPhoneKey) || qPhoneKey.endsWith(uKey)))) {
              return true;
            }
          }
          return false;
        })
        .slice(0, 20)
        .map((u) => {
          const rel = getContactRelation(user.id, u.id);
          return {
            ...sanitizePublicUser(u, user.id),
            relationStatus: rel ? rel.status : 'none',
            requestedByMe: rel ? rel.requestedBy === user.id : false
          };
        });

      return sendJson(res, 200, { ok: true, results: matches });
    }

    if (pathname === '/api/btalk/contacts' && req.method === 'GET') {
      const accepted = [];
      const incoming = [];
      const outgoing = [];

      for (const c of store.db.contacts) {
        if (c.userA !== user.id && c.userB !== user.id) continue;
        const otherId = c.userA === user.id ? c.userB : c.userA;
        if (isBlockedBetween(user.id, otherId)) continue;
        const other = store.db.users.find((u) => u.id === otherId && u.status === 'active');
        if (!other) continue;
        const item = {
          contactId: c.id,
          status: c.status,
          requestedBy: c.requestedBy,
          createdAt: c.createdAt,
          user: sanitizePublicUser(other, user.id)
        };
        if (c.status === 'accepted') accepted.push(item);
        else if (c.status === 'pending' && c.requestedBy !== user.id) incoming.push(item);
        else if (c.status === 'pending' && c.requestedBy === user.id) outgoing.push(item);
      }

      const blocked = store.db.blocks
        .filter((b) => b.blockerId === user.id)
        .map((b) => {
          const u = store.db.users.find((x) => x.id === b.blockedId);
          return u ? { id: u.id, displayName: u.displayName, btalkId: u.btalkId, createdAt: b.createdAt } : null;
        })
        .filter(Boolean);

      const savedContacts = ensureSavedContactsArray()
        .filter((sc) => sc.ownerUserId === user.id)
        .map((sc) => serializeSavedContact(sc, user.id));
      const syncedCount = savedContacts.filter((sc) => sc.source === 'phone-sync').length;

      return sendJson(res, 200, {
        ok: true,
        accepted,
        incoming,
        outgoing,
        blocked,
        savedContacts,
        syncStatus: {
          enabled: Boolean(user.contactSyncEnabled),
          consentAt: user.contactSyncConsentAt || null,
          syncedCount
        }
      });
    }

    // ==================== 3b. PRIVATE SAVED CONTACT BOOK, EDIT NAME, REMOVE & PROFILE ====================
    // Strictly private per-user contact list — NEVER exposed to any other user!
    if (pathname === '/api/btalk/saved-contacts' && req.method === 'GET') {
      const list = ensureSavedContactsArray()
        .filter((sc) => sc.ownerUserId === user.id)
        .map((sc) => serializeSavedContact(sc, user.id))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      return sendJson(res, 200, {
        ok: true,
        contacts: list,
        syncStatus: {
          enabled: Boolean(user.contactSyncEnabled),
          consentAt: user.contactSyncConsentAt || null,
          syncedCount: list.filter((c) => c.source === 'phone-sync').length
        }
      });
    }

    // Manual Add Contact (Works WITHOUT granting phone contact permission!)
    if (pathname === '/api/btalk/saved-contacts' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim().slice(0, 80);
        const rawPhone = String(body.phone || '').trim().slice(0, 32);
        const countryCode = '+' + String(body.countryCode || '+91').replace(/[^0-9]/g, '').slice(0, 4);
        const email = String(body.email || '').trim().slice(0, 100);
        const notes = String(body.notes || '').trim().slice(0, 240);
        const source = ['manual', 'btalk', 'phone-sync'].includes(body.source) ? body.source : 'manual';

        if (!name || name.length < 1) {
          return sendJson(res, 400, { error: 'Please enter a contact name.' });
        }
        if (source === 'phone-sync' && !body.permissionGranted) {
          return sendJson(res, 403, { error: 'Explicit user permission is required to save synced phone contacts.' });
        }

        const { primaryKey } = normalizePhoneKeys(rawPhone, countryCode === '+' ? '+91' : countryCode);
        if (!primaryKey && !body.linkedUserId) {
          return sendJson(res, 400, { error: 'Please enter a valid mobile number (at least 7 digits).' });
        }

        const list = ensureSavedContactsArray();
        let linkedUserId = body.linkedUserId || null;
        if (!linkedUserId && rawPhone) {
          const matched = findDiscoverableUserByPhone(rawPhone, user.id);
          if (matched) linkedUserId = matched.id;
        }
        if (linkedUserId === user.id) linkedUserId = null;

        // Deduplicate per owner by linkedUserId or normalized phone
        let existing = list.find(
          (sc) => sc.ownerUserId === user.id &&
            ((linkedUserId && sc.linkedUserId === linkedUserId) || (primaryKey && sc.normalizedPhone === primaryKey))
        );
        const nowIso = new Date().toISOString();
        if (existing) {
          existing.name = name;
          if (rawPhone) existing.phone = rawPhone;
          if (primaryKey) existing.normalizedPhone = primaryKey;
          if (email) existing.email = email;
          if (typeof body.notes === 'string') existing.notes = notes;
          if (linkedUserId) existing.linkedUserId = linkedUserId;
          existing.updatedAt = nowIso;
          store.saveNow();
          return sendJson(res, 200, { ok: true, updated: true, contact: serializeSavedContact(existing, user.id) });
        }

        const entry = {
          id: store.generateId('sc'),
          ownerUserId: user.id,
          name,
          phone: rawPhone,
          countryCode: countryCode === '+' ? '+91' : countryCode,
          normalizedPhone: primaryKey,
          email,
          notes,
          source,
          favorite: Boolean(body.favorite),
          linkedUserId,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        list.push(entry);
        store.logAudit(user.id, 'contacts.saved_add', { source });
        store.saveNow();
        return sendJson(res, 201, { ok: true, contact: serializeSavedContact(entry, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Edit Saved Contact Name / Details (PATCH /api/btalk/saved-contacts/:id or POST /api/btalk/saved-contacts/update)
    const savedContactPatchMatch = pathname.match(/^\/api\/btalk\/saved-contacts\/([a-zA-Z0-9_-]+)$/);
    if (
      (savedContactPatchMatch && (req.method === 'PATCH' || req.method === 'PUT')) ||
      (pathname === '/api/btalk/saved-contacts/update' && req.method === 'POST')
    ) {
      try {
        const body = await readJsonBody(req);
        const scId = savedContactPatchMatch ? savedContactPatchMatch[1] : String(body.contactId || body.id || '');
        const sc = ensureSavedContactsArray().find((x) => x.id === scId);
        if (!sc) return sendJson(res, 404, { error: 'Saved contact not found.' });
        if (sc.ownerUserId !== user.id) {
          return sendJson(res, 403, { error: 'Access denied: you can only edit your own contacts.' });
        }
        if (typeof body.name === 'string' && body.name.trim().length >= 1) {
          sc.name = body.name.trim().slice(0, 80);
        }
        if (typeof body.phone === 'string') {
          const cleanPhone = body.phone.trim().slice(0, 32);
          sc.phone = cleanPhone;
          sc.normalizedPhone = normalizePhoneKeys(cleanPhone, sc.countryCode || '+91').primaryKey;
        }
        if (typeof body.email === 'string') sc.email = body.email.trim().slice(0, 100);
        if (typeof body.notes === 'string') sc.notes = body.notes.trim().slice(0, 240);
        if (typeof body.favorite === 'boolean') sc.favorite = body.favorite;
        sc.updatedAt = new Date().toISOString();
        store.logAudit(user.id, 'contacts.saved_edit', { savedContactId: sc.id });
        store.saveNow();
        return sendJson(res, 200, { ok: true, contact: serializeSavedContact(sc, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Delete Saved Contact (DELETE /api/btalk/saved-contacts/:id or POST /api/btalk/saved-contacts/delete)
    if (
      (savedContactPatchMatch && req.method === 'DELETE') ||
      (pathname === '/api/btalk/saved-contacts/delete' && req.method === 'POST')
    ) {
      try {
        const body = req.method === 'POST' ? await readJsonBody(req) : {};
        const scId = savedContactPatchMatch ? savedContactPatchMatch[1] : String(body.contactId || body.id || '');
        const list = ensureSavedContactsArray();
        const sc = list.find((x) => x.id === scId);
        if (!sc) return sendJson(res, 404, { error: 'Saved contact not found.' });
        if (sc.ownerUserId !== user.id) {
          return sendJson(res, 403, { error: 'Access denied: you can only delete your own contacts.' });
        }
        store.db.savedContacts = list.filter((x) => x.id !== scId);
        store.logAudit(user.id, 'contacts.saved_delete', { savedContactId: scId });
        store.saveNow();
        return sendJson(res, 200, { ok: true, deletedId: scId });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Edit Custom Saved Contact Name (Alias) for ANY Registered BTalk Contact (Private to Owner Only)
    if (pathname === '/api/btalk/contacts/alias' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const targetUserId = String(body.targetUserId || '');
        const savedName = String(body.savedName || body.name || '').trim().slice(0, 80);
        const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 240) : undefined;
        if (!targetUserId || targetUserId === user.id) {
          return sendJson(res, 400, { error: 'Invalid target contact.' });
        }
        const target = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
        if (!target) return sendJson(res, 404, { error: 'Contact user not found.' });
        if (!savedName) return sendJson(res, 400, { error: 'Saved contact name cannot be empty.' });

        const list = ensureSavedContactsArray();
        let entry = list.find((sc) => sc.ownerUserId === user.id && sc.linkedUserId === targetUserId);
        const nowIso = new Date().toISOString();
        if (entry) {
          entry.name = savedName;
          if (notes !== undefined) entry.notes = notes;
          entry.updatedAt = nowIso;
        } else {
          const visPhone = canSeeField(
            target.phoneVisibility || (target.phoneVisible ? 'everyone' : 'nobody'),
            false,
            Boolean(getContactRelation(user.id, target.id)?.status === 'accepted'),
            isBlockedBetween(user.id, target.id)
          ) ? `${target.countryCode || '+91'} ${target.phone || ''}`.trim() : '';
          entry = {
            id: store.generateId('sc'),
            ownerUserId: user.id,
            name: savedName,
            phone: visPhone,
            countryCode: target.countryCode || '+91',
            normalizedPhone: normalizePhoneKeys(visPhone, target.countryCode || '+91').primaryKey,
            email: '',
            notes: notes || '',
            source: 'btalk',
            favorite: false,
            linkedUserId: target.id,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          list.push(entry);
        }
        store.logAudit(user.id, 'contacts.alias_updated', { targetUserId });
        store.saveNow();
        return sendJson(res, 200, {
          ok: true,
          contact: serializeSavedContact(entry, user.id),
          user: sanitizePublicUser(target, user.id)
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Remove Contact (Removes accepted/pending BTalk relation and optional private saved entry)
    if (pathname === '/api/btalk/contacts/remove' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const targetUserId = String(body.targetUserId || '');
        const savedContactId = String(body.savedContactId || '');
        let removedRelation = false;
        let removedSaved = false;

        if (targetUserId) {
          const before = store.db.contacts.length;
          store.db.contacts = store.db.contacts.filter(
            (c) => !((c.userA === user.id && c.userB === targetUserId) || (c.userA === targetUserId && c.userB === user.id))
          );
          removedRelation = store.db.contacts.length !== before;
          const beforeSc = ensureSavedContactsArray().length;
          store.db.savedContacts = store.db.savedContacts.filter(
            (sc) => !(sc.ownerUserId === user.id && sc.linkedUserId === targetUserId)
          );
          if (store.db.savedContacts.length !== beforeSc) removedSaved = true;
        }
        if (savedContactId) {
          const list = ensureSavedContactsArray();
          const sc = list.find((x) => x.id === savedContactId && x.ownerUserId === user.id);
          if (sc) {
            store.db.savedContacts = list.filter((x) => x.id !== savedContactId);
            removedSaved = true;
          }
        }
        if (!removedRelation && !removedSaved) {
          return sendJson(res, 404, { error: 'Contact not found.' });
        }
        store.logAudit(user.id, 'contacts.removed', { removedRelation, removedSaved });
        store.saveNow();
        if (targetUserId && removedRelation) {
          pushToUser(targetUserId, 'contact-updated', { action: 'removed', byUserId: user.id });
        }
        return sendJson(res, 200, { ok: true, removedRelation, removedSaved });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Complete Contact Profile API (Registered User OR Private Saved Contact)
    const profileMatch = pathname.match(/^\/api\/btalk\/contacts\/profile\/([a-zA-Z0-9_-]+)$/);
    if (profileMatch && req.method === 'GET') {
      const targetId = profileMatch[1];
      const savedEntry = ensureSavedContactsArray().find(
        (sc) => sc.ownerUserId === user.id && (sc.id === targetId || sc.linkedUserId === targetId)
      );
      const targetUserId = savedEntry?.linkedUserId || targetId;
      const targetUser = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');

      if (!savedEntry && !targetUser) {
        return sendJson(res, 404, { error: 'Contact profile not found.' });
      }

      const rel = targetUser ? getContactRelation(user.id, targetUser.id) : null;
      const blockedByMe = targetUser
        ? store.db.blocks.some((b) => b.blockerId === user.id && b.blockedId === targetUser.id)
        : false;
      const commonGroups = targetUser
        ? store.db.conversations
            .filter((c) => c.type === 'group' && c.memberIds.includes(user.id) && c.memberIds.includes(targetUser.id))
            .map((c) => ({ id: c.id, title: c.title, memberCount: c.memberIds.length }))
        : [];

      const sanitizedUser = targetUser ? sanitizePublicUser(targetUser, user.id) : null;
      return sendJson(res, 200, {
        ok: true,
        profile: {
          savedContactId: savedEntry?.id || null,
          name: savedEntry?.name || sanitizedUser?.displayName || 'Contact',
          officialName: sanitizedUser?.officialName || null,
          phone: savedEntry?.phone || (sanitizedUser?.phone ? `${sanitizedUser.countryCode || ''} ${sanitizedUser.phone}`.trim() : ''),
          email: savedEntry?.email || '',
          notes: savedEntry?.notes || '',
          source: savedEntry?.source || (targetUser ? 'btalk' : 'manual'),
          favorite: Boolean(savedEntry?.favorite),
          registered: Boolean(targetUser),
          relationStatus: rel ? rel.status : 'none',
          blockedByMe,
          commonGroups,
          user: sanitizedUser
        }
      });
    }

    // Enable / Disable Contact Synchronization Anytime
    if (pathname === '/api/btalk/contacts/sync-toggle' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const enabled = Boolean(body.enabled);
        user.contactSyncEnabled = enabled;
        if (enabled) user.contactSyncConsentAt = new Date().toISOString();
        store.logAudit(user.id, 'contacts.sync_toggle', { enabled });
        store.saveNow();
        return sendJson(res, 200, {
          ok: true,
          contactSyncEnabled: user.contactSyncEnabled,
          contactSyncConsentAt: user.contactSyncConsentAt
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Revoke Contact Sync Permissions & Permanently Delete ALL Synced Contact Data for This User
    if (
      (pathname === '/api/btalk/contacts/sync-data' && req.method === 'DELETE') ||
      (pathname === '/api/btalk/contacts/revoke-sync' && req.method === 'POST')
    ) {
      const list = ensureSavedContactsArray();
      const before = list.length;
      store.db.savedContacts = list.filter((sc) => !(sc.ownerUserId === user.id && sc.source === 'phone-sync'));
      const deletedCount = before - store.db.savedContacts.length;
      user.contactSyncEnabled = false;
      user.contactSyncConsentAt = null;
      store.logAudit(user.id, 'contacts.sync_revoked_and_deleted', { deletedCount });
      store.saveNow();
      return sendJson(res, 200, {
        ok: true,
        contactSyncEnabled: false,
        deletedCount,
        message: 'Contact sync permission revoked and synced contact data permanently deleted.'
      });
    }

    if (pathname === '/api/btalk/contacts/request' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        let target = null;
        if (body.targetUserId) {
          target = store.db.users.find((u) => u.id === body.targetUserId && u.status === 'active');
        } else if (body.identifier) {
          const ident = String(body.identifier).trim();
          const uName = normalizeUsername(ident);
          const uUp = ident.toUpperCase();
          const digits = ident.replace(/[^0-9]/g, '');
          target = store.db.users.find(
            (u) =>
              u.status === 'active' &&
              (u.btalkId === uUp ||
                u.username === uName ||
                (u.phoneVisible && digits.length >= 7 && u.phone === digits))
          );
        }

        if (!target) return sendJson(res, 404, { error: 'User not found by BTalk ID, @username, or visible phone.' });
        if (target.id === user.id) return sendJson(res, 400, { error: 'You cannot add yourself as a contact.' });
        if (isBlockedBetween(user.id, target.id)) return sendJson(res, 403, { error: 'Cannot send contact request to this user.' });

        let rel = getContactRelation(user.id, target.id);
        if (rel) {
          if (rel.status === 'accepted') {
            const conv = getOrCreateDirectConversation(user.id, target.id);
            return sendJson(res, 200, { ok: true, status: 'accepted', conversationId: conv.id });
          }
          if (rel.status === 'pending' && rel.requestedBy !== user.id) {
            rel.status = 'accepted';
            rel.updatedAt = new Date().toISOString();
            const conv = getOrCreateDirectConversation(user.id, target.id);
            store.saveNow();
            pushToUser(target.id, 'contact-updated', { action: 'accepted', by: sanitizePublicUser(user, target.id) });
            return sendJson(res, 200, { ok: true, status: 'accepted', conversationId: conv.id });
          }
          rel.status = 'pending';
          rel.requestedBy = user.id;
          rel.updatedAt = new Date().toISOString();
        } else {
          rel = {
            id: store.generateId('cnt'),
            userA: user.id,
            userB: target.id,
            status: 'pending',
            requestedBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.contacts.push(rel);
        }

        store.saveNow();
        pushToUser(target.id, 'contact-request', {
          contactId: rel.id,
          from: sanitizePublicUser(user, target.id)
        });
        return sendJson(res, 200, { ok: true, status: rel.status, contactId: rel.id });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/contacts/respond' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const rel = store.db.contacts.find(
          (c) => c.id === body.contactId && (c.userA === user.id || c.userB === user.id)
        );
        if (!rel) return sendJson(res, 404, { error: 'Contact request not found.' });
        const action = body.action === 'accept' ? 'accepted' : 'rejected';
        rel.status = action;
        rel.updatedAt = new Date().toISOString();

        const otherId = rel.userA === user.id ? rel.userB : rel.userA;
        let conversationId = null;
        if (action === 'accepted') {
          const conv = getOrCreateDirectConversation(user.id, otherId);
          conversationId = conv.id;
        }
        store.saveNow();
        pushToUser(otherId, 'contact-updated', {
          action,
          conversationId,
          by: sanitizePublicUser(user, otherId)
        });
        return sendJson(res, 200, { ok: true, status: action, conversationId });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/contacts/block' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const targetId = String(body.targetUserId || '');
        if (!targetId || targetId === user.id) return sendJson(res, 400, { error: 'Invalid target user.' });
        if (!store.db.blocks.some((b) => b.blockerId === user.id && b.blockedId === targetId)) {
          store.db.blocks.push({ blockerId: user.id, blockedId: targetId, createdAt: new Date().toISOString() });
          store.logAudit(user.id, 'user.block', { targetId });
          store.saveNow();
        }
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Open or create a direct chat for ANY saved contact (registered BTalk user OR phone-only saved contact)
    if (pathname === '/api/btalk/conversations/saved-direct' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const scId = String(body.savedContactId || '').trim();
        let targetUserId = String(body.targetUserId || '').trim();
        let sc = null;
        if (scId) {
          sc = ensureSavedContactsArray().find((x) => x.id === scId && x.ownerUserId === user.id);
          if (sc) {
            if (!targetUserId && sc.linkedUserId) targetUserId = sc.linkedUserId;
            if (!targetUserId) {
              const matched = findActiveUserForSavedContact(sc, user.id);
              if (matched) targetUserId = matched.id;
            }
          }
        }
        if (targetUserId && targetUserId !== user.id) {
          const target = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
          if (target) {
            if (isBlocked(user.id, target.id)) {
              return sendJson(res, 403, { error: 'Cannot message this user due to block settings.' });
            }
            const existingRel = getContactRelation(user.id, target.id);
            if (!existingRel) {
              store.db.contacts.push({
                id: store.generateId('cnt'),
                userA: user.id,
                userB: target.id,
                requestedBy: user.id,
                status: 'accepted',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              });
            } else if (existingRel.status !== 'accepted') {
              existingRel.status = 'accepted';
              existingRel.updatedAt = new Date().toISOString();
            }
            const conv = getOrCreateDirectConversation(user.id, target.id);
            store.saveNow();
            return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
          }
        }
        if (!sc) {
          return sendJson(res, 404, { error: 'Contact not found.' });
        }
        let conv = store.db.conversations.find(
          (c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.length === 1 && c.memberIds[0] === user.id
        );
        if (!conv) {
          conv = {
            id: store.generateId('conv'),
            type: 'direct',
            savedContactId: sc.id,
            title: sc.name,
            phone: sc.phone || '',
            memberIds: [user.id],
            adminIds: [user.id],
            createdBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.conversations.push(conv);
          store.saveNow();
        }
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Disappearing / Self-Destructing Messages Timer per Chat (Off / 30s / 5m / 24h)
    if (pathname === '/api/btalk/conversations/timer' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const sec = [0, 30, 300, 86400].includes(Number(body.disappearSec)) ? Number(body.disappearSec) : 0;
        conv.disappearSec = sec;
        conv.updatedAt = new Date().toISOString();
        store.logAudit(user.id, 'chat.disappear_timer', { conversationId: conv.id, disappearSec: sec });
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, disappearSec: sec });
        return sendJson(res, 200, { ok: true, disappearSec: sec, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Pin / Unpin Important Message in Chat
    if (pathname === '/api/btalk/messages/pin' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        if (!body.messageId || conv.pinnedMessageId === body.messageId) {
          conv.pinnedMessageId = null;
        } else {
          const msg = store.db.messages.find((m) => m.id === body.messageId && m.conversationId === conv.id && !m.deletedAt);
          if (!msg) return sendJson(res, 404, { error: 'Message not found.' });
          conv.pinnedMessageId = msg.id;
        }
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, pinnedMessageId: conv.pinnedMessageId });
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // 1-Tap AI Chat Summary in User's Chosen Language
    if (pathname === '/api/btalk/conversations/summarize' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const nowMs = Date.now();
        const lines = store.db.messages
          .filter((m) => m.conversationId === conv.id && !m.deletedAt && m.text && (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs))
          .slice(-40)
          .map((m) => {
            const s = store.db.users.find((u) => u.id === m.senderId);
            return {
              time: new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              speaker: s?.displayName || 'Participant',
              text: m.text
            };
          });
        const targetLang = SUPPORTED_LANGS.includes(body.targetLang) ? body.targetLang : (user.listenLang || 'en');
        const notes = await generateSmartNotes(lines, targetLang, conv.title || 'BTalk Chat');
        store.logAudit(user.id, 'chat.ai_summary', { conversationId: conv.id, targetLang });
        return sendJson(res, 200, { ok: true, summary: notes });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/contacts/unblock' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const targetId = String(body.targetUserId || '');
        store.db.blocks = store.db.blocks.filter((b) => !(b.blockerId === user.id && b.blockedId === targetId));
        store.saveNow();
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Open or create a direct chat for ANY saved contact (registered BTalk user OR phone-only saved contact)
    if (pathname === '/api/btalk/conversations/saved-direct' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const scId = String(body.savedContactId || '').trim();
        let targetUserId = String(body.targetUserId || '').trim();
        let sc = null;
        if (scId) {
          sc = ensureSavedContactsArray().find((x) => x.id === scId && x.ownerUserId === user.id);
          if (sc) {
            if (!targetUserId && sc.linkedUserId) targetUserId = sc.linkedUserId;
            if (!targetUserId) {
              const matched = findActiveUserForSavedContact(sc, user.id);
              if (matched) targetUserId = matched.id;
            }
          }
        }
        if (targetUserId && targetUserId !== user.id) {
          const target = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
          if (target) {
            if (isBlocked(user.id, target.id)) {
              return sendJson(res, 403, { error: 'Cannot message this user due to block settings.' });
            }
            const existingRel = getContactRelation(user.id, target.id);
            if (!existingRel) {
              store.db.contacts.push({
                id: store.generateId('cnt'),
                userA: user.id,
                userB: target.id,
                requestedBy: user.id,
                status: 'accepted',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              });
            } else if (existingRel.status !== 'accepted') {
              existingRel.status = 'accepted';
              existingRel.updatedAt = new Date().toISOString();
            }
            const conv = getOrCreateDirectConversation(user.id, target.id);
            store.saveNow();
            return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
          }
        }
        if (!sc) {
          return sendJson(res, 404, { error: 'Contact not found.' });
        }
        let conv = store.db.conversations.find(
          (c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.length === 1 && c.memberIds[0] === user.id
        );
        if (!conv) {
          conv = {
            id: store.generateId('conv'),
            type: 'direct',
            savedContactId: sc.id,
            title: sc.name,
            phone: sc.phone || '',
            memberIds: [user.id],
            adminIds: [user.id],
            createdBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.conversations.push(conv);
          store.saveNow();
        }
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Disappearing / Self-Destructing Messages Timer per Chat (Off / 30s / 5m / 24h)
    if (pathname === '/api/btalk/conversations/timer' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const sec = [0, 30, 300, 86400].includes(Number(body.disappearSec)) ? Number(body.disappearSec) : 0;
        conv.disappearSec = sec;
        conv.updatedAt = new Date().toISOString();
        store.logAudit(user.id, 'chat.disappear_timer', { conversationId: conv.id, disappearSec: sec });
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, disappearSec: sec });
        return sendJson(res, 200, { ok: true, disappearSec: sec, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Pin / Unpin Important Message in Chat
    if (pathname === '/api/btalk/messages/pin' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        if (!body.messageId || conv.pinnedMessageId === body.messageId) {
          conv.pinnedMessageId = null;
        } else {
          const msg = store.db.messages.find((m) => m.id === body.messageId && m.conversationId === conv.id && !m.deletedAt);
          if (!msg) return sendJson(res, 404, { error: 'Message not found.' });
          conv.pinnedMessageId = msg.id;
        }
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, pinnedMessageId: conv.pinnedMessageId });
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // 1-Tap AI Chat Summary in User's Chosen Language
    if (pathname === '/api/btalk/conversations/summarize' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const nowMs = Date.now();
        const lines = store.db.messages
          .filter((m) => m.conversationId === conv.id && !m.deletedAt && m.text && (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs))
          .slice(-40)
          .map((m) => {
            const s = store.db.users.find((u) => u.id === m.senderId);
            return {
              time: new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              speaker: s?.displayName || 'Participant',
              text: m.text
            };
          });
        const targetLang = SUPPORTED_LANGS.includes(body.targetLang) ? body.targetLang : (user.listenLang || 'en');
        const notes = await generateSmartNotes(lines, targetLang, conv.title || 'BTalk Chat');
        store.logAudit(user.id, 'chat.ai_summary', { conversationId: conv.id, targetLang });
        return sendJson(res, 200, { ok: true, summary: notes });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Privacy-Safe Phone Contact Matching & Optional Permission-Gated Sync Storage (Zero Phone Logging)
    if (pathname === '/api/btalk/contacts/sync' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!body.permissionGranted) {
          return sendJson(res, 403, { error: 'Explicit user contact permission is required before matching.' });
        }
        if (body.enableSync === true) {
          user.contactSyncEnabled = true;
          user.contactSyncConsentAt = new Date().toISOString();
        } else if (body.saveSynced === true && user.contactSyncEnabled === false) {
          return sendJson(res, 403, { error: 'Contact synchronization is disabled in your privacy settings.' });
        }
        const rawEntries = Array.isArray(body.contacts) ? body.contacts.slice(0, 300) : [];

        // Build transient in-memory lookup of active discoverable users (never exposes full database)
        const discoverableByKey = new Map();
        for (const u of store.db.users) {
          if (u.id === user.id || u.status !== 'active') continue;
          if (u.contactDiscoveryEnabled === false) continue;
          if (isBlockedBetween(user.id, u.id)) continue;
          const uFull = `${u.countryCode || ''}${u.phone || ''}`;
          const { keys } = normalizePhoneKeys(uFull || u.phone, u.countryCode || '+91');
          for (const k of keys) discoverableByKey.set(k, u);
        }

        const matchedMap = new Map();
        const notOnBimi = [];
        const seenMissing = new Set();
        const savedList = ensureSavedContactsArray();
        let savedSyncedCount = 0;
        const nowIso = new Date().toISOString();

        for (const item of rawEntries) {
          const label = String(item?.name || '').normalize('NFC').trim().slice(0, 80) || 'Phone Contact';
          const rawPhone = String(item?.phone || '').trim().slice(0, 32);
          const { keys, primaryKey } = normalizePhoneKeys(rawPhone);
          if (!keys.length) continue;

          let hit = null;
          for (const k of keys) {
            if (discoverableByKey.has(k)) {
              hit = discoverableByKey.get(k);
              break;
            }
          }

          // Persist to user's private savedContacts ONLY when user explicitly opted in (saveSynced: true)
          if (body.saveSynced === true) {
            const existingSc = savedList.find(
              (sc) => sc.ownerUserId === user.id &&
                ((hit && sc.linkedUserId === hit.id) || (primaryKey && sc.normalizedPhone === primaryKey))
            );
            if (!existingSc) {
              savedList.push({
                id: store.generateId('sc'),
                ownerUserId: user.id,
                name: label,
                phone: rawPhone,
                countryCode: '+91',
                normalizedPhone: primaryKey,
                email: String(item?.email || '').trim().slice(0, 100),
                notes: '',
                source: 'phone-sync',
                favorite: false,
                linkedUserId: hit ? hit.id : null,
                createdAt: nowIso,
                updatedAt: nowIso
              });
              savedSyncedCount++;
            } else if (hit && !existingSc.linkedUserId) {
              existingSc.linkedUserId = hit.id;
              existingSc.updatedAt = nowIso;
            }
          }

          if (hit) {
            if (!matchedMap.has(hit.id)) {
              const rel = getContactRelation(user.id, hit.id);
              matchedMap.set(hit.id, {
                phoneBookName: label,
                matchedPhone: rawPhone,
                relationStatus: rel ? rel.status : 'none',
                user: sanitizePublicUser(hit, user.id)
              });
            }
          } else {
            const missKey = keys[0];
            if (!seenMissing.has(missKey)) {
              seenMissing.add(missKey);
              notOnBimi.push({ name: label, phone: rawPhone });
            }
          }
        }

        // Privacy protection: log ONLY aggregate counts — never log phone numbers or contact names!
        store.logAudit(user.id, 'contacts.sync_match', {
          checkedCount: rawEntries.length,
          matchedCount: matchedMap.size,
          savedSyncedCount
        });
        if (savedSyncedCount > 0 || body.enableSync === true) store.saveNow();

        return sendJson(res, 200, {
          ok: true,
          onBimi: Array.from(matchedMap.values()),
          notOnBimi: notOnBimi.slice(0, 150),
          savedSyncedCount
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // 1-Tap Instant Connect for a Contact-Matched User (Zero manual ID sharing needed!)
    if (pathname === '/api/btalk/contacts/connect-matched' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const target = store.db.users.find((u) => u.id === body.targetUserId && u.status === 'active');
        if (!target || target.id === user.id) return sendJson(res, 404, { error: 'Matched user not found.' });
        if (target.contactDiscoveryEnabled === false) {
          return sendJson(res, 403, { error: 'This user has disabled automatic contact discovery.' });
        }
        if (isBlockedBetween(user.id, target.id)) {
          return sendJson(res, 403, { error: 'Cannot connect with this user.' });
        }

        let rel = getContactRelation(user.id, target.id);
        if (!rel) {
          rel = {
            id: store.generateId('cnt'),
            userA: user.id,
            userB: target.id,
            status: 'accepted',
            requestedBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.contacts.push(rel);
        } else {
          rel.status = 'accepted';
          rel.updatedAt = new Date().toISOString();
        }
        const conv = getOrCreateDirectConversation(user.id, target.id);
        store.saveNow();
        pushToUser(target.id, 'contact-updated', {
          action: 'accepted',
          conversationId: conv.id,
          by: sanitizePublicUser(user, target.id)
        });
        return sendJson(res, 200, { ok: true, conversationId: conv.id, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Privacy-respecting Contact Suggestions (People on Bimi Connect who enabled discovery)
    if (pathname === '/api/btalk/contacts/suggestions' && req.method === 'GET') {
      const suggestions = store.db.users
        .filter((u) => {
          if (u.id === user.id || u.status !== 'active') return false;
          if (u.contactDiscoveryEnabled === false) return false;
          if (isBlockedBetween(user.id, u.id)) return false;
          const rel = getContactRelation(user.id, u.id);
          return !rel || rel.status === 'rejected';
        })
        .slice(-12)
        .reverse()
        .map((u) => sanitizePublicUser(u, user.id));
      return sendJson(res, 200, { ok: true, suggestions });
    }

    if (pathname === '/api/btalk/invites/create' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const type = body.type === 'meeting' ? 'meeting' : 'contact';
        const expiresHours = Math.max(1, Math.min(720, Number(body.expiresHours || 72)));
        const maxUses = Math.max(1, Math.min(100, Number(body.maxUses || 10)));
        const inv = {
          token: crypto.randomBytes(12).toString('base64url'),
          creatorId: user.id,
          type,
          roomCode: type === 'meeting' ? String(body.roomCode || `BCT-${crypto.randomInt(1000, 9999)}`).toUpperCase() : null,
          maxUses,
          uses: 0,
          expiresAt: Date.now() + expiresHours * 3600 * 1000,
          createdAt: new Date().toISOString()
        };
        store.db.invitations.push(inv);
        store.saveNow();
        return sendJson(res, 201, { ok: true, invite: inv });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/invites' && req.method === 'GET') {
      const now = Date.now();
      const mine = store.db.invitations
        .filter((i) => i.creatorId === user.id && i.expiresAt > now)
        .slice(-20)
        .reverse();
      return sendJson(res, 200, { ok: true, invites: mine });
    }

    if (pathname === '/api/btalk/invites/accept' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const inv = store.db.invitations.find((i) => i.token === body.token);
        if (!inv) return sendJson(res, 404, { error: 'Invitation not found.' });
        if (Date.now() > inv.expiresAt) return sendJson(res, 410, { error: 'Invitation has expired.' });
        if (inv.uses >= inv.maxUses) return sendJson(res, 410, { error: 'Invitation usage limit reached.' });
        if (inv.creatorId === user.id) return sendJson(res, 400, { error: 'This is your own invitation link.' });
        if (isBlockedBetween(user.id, inv.creatorId)) return sendJson(res, 403, { error: 'Cannot connect with this user.' });

        inv.uses += 1;
        let rel = getContactRelation(user.id, inv.creatorId);
        if (!rel) {
          rel = {
            id: store.generateId('cnt'),
            userA: inv.creatorId,
            userB: user.id,
            status: 'accepted',
            requestedBy: inv.creatorId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.contacts.push(rel);
        } else {
          rel.status = 'accepted';
          rel.updatedAt = new Date().toISOString();
        }
        const conv = getOrCreateDirectConversation(inv.creatorId, user.id);
        store.saveNow();
        pushToUser(inv.creatorId, 'contact-updated', {
          action: 'accepted',
          conversationId: conv.id,
          by: sanitizePublicUser(user, inv.creatorId)
        });
        return sendJson(res, 200, {
          ok: true,
          type: inv.type,
          roomCode: inv.roomCode,
          conversationId: conv.id
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 4. CONVERSATIONS & REAL-TIME MESSAGING ====================
    if (pathname === '/api/btalk/conversations' && req.method === 'GET') {
      const list = store.db.conversations
        .filter((c) => c.memberIds.includes(user.id))
        .map((c) => serializeConversation(c, user.id))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      return sendJson(res, 200, { ok: true, conversations: list });
    }

    if (pathname === '/api/btalk/conversations/direct' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const targetId = String(body.targetUserId || '');
        if (!targetId || targetId === user.id) return sendJson(res, 400, { error: 'Invalid contact.' });
        if (isBlockedBetween(user.id, targetId)) return sendJson(res, 403, { error: 'Messaging blocked with this user.' });
        const rel = getContactRelation(user.id, targetId);
        if (!rel || rel.status !== 'accepted') {
          return sendJson(res, 403, { error: 'Please connect as accepted contacts before messaging.' });
        }
        const conv = getOrCreateDirectConversation(user.id, targetId);
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/conversations/group' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim().slice(0, 60);
        const rawMembers = Array.isArray(body.memberIds) ? body.memberIds : [];
        const validMembers = new Set([user.id]);
        for (const uid of rawMembers) {
          if (uid === user.id || isBlockedBetween(user.id, uid)) continue;
          const rel = getContactRelation(user.id, uid);
          if (rel && rel.status === 'accepted') validMembers.add(uid);
        }
        if (!title || title.length < 2) return sendJson(res, 400, { error: 'Enter a group name (min 2 chars).' });
        if (validMembers.size < 2) return sendJson(res, 400, { error: 'Select at least 1 accepted contact for the group.' });

        const conv = {
          id: store.generateId('grp'),
          type: 'group',
          title,
          memberIds: Array.from(validMembers),
          adminIds: [user.id],
          createdBy: user.id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        store.db.conversations.push(conv);
        store.saveNow();

        const serialized = serializeConversation(conv, user.id);
        pushToUsers(conv.memberIds, 'conversation-created', { conversationId: conv.id, title: conv.title }, user.id);
        return sendJson(res, 201, { ok: true, conversation: serialized });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    const msgMatch = pathname.match(/^\/api\/btalk\/conversations\/([a-zA-Z0-9_-]+)\/messages$/);
    if (msgMatch && req.method === 'GET') {
      const convId = msgMatch[1];
      const conv = store.db.conversations.find((c) => c.id === convId && c.memberIds.includes(user.id));
      if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });

      const nowMs = Date.now();
      const msgs = store.db.messages
        .filter((m) => m.conversationId === conv.id && !(m.hiddenFor || []).includes(user.id) && (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs))
        .slice(-300)
        .map(serializeMessage);
      return sendJson(res, 200, {
        ok: true,
        conversation: serializeConversation(conv, user.id),
        messages: msgs
      });
    }

    if (pathname === '/api/btalk/messages/send' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        let conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        conv = ensureDirectConversationLinked(conv, user.id);

        if (conv.type === 'direct') {
          const otherId = conv.memberIds.find((id) => id !== user.id);
          if (otherId && isBlockedBetween(user.id, otherId)) {
            return sendJson(res, 403, { error: 'You cannot send messages in this conversation.' });
          }
        }

        const kind = ['text', 'voice', 'audio', 'video', 'image', 'file', 'meet-invite'].includes(body.kind) ? body.kind : 'text';
        const text = String(body.text || '').trim().slice(0, 2000);
        let attachment = null;
        if (body.attachment && typeof body.attachment === 'object') {
          const dataUrl = String(body.attachment.dataUrl || '');
          if (dataUrl.length > MAX_ATTACHMENT_BYTES) {
            return sendJson(res, 413, { error: 'Attachment exceeds 7 MB limit.' });
          }
          attachment = {
            name: String(body.attachment.name || 'attachment').slice(0, 120),
            mime: String(body.attachment.mime || 'application/octet-stream').slice(0, 80),
            size: Number(body.attachment.size || 0),
            durationSec: Number(body.attachment.durationSec || 0),
            dataUrl
          };
        }

        if (kind === 'text' && !text) {
          return sendJson(res, 400, { error: 'Message text cannot be empty.' });
        }

        const disappearSec = Number(conv.disappearSec || 0);
        const expiresAt = disappearSec > 0 ? new Date(Date.now() + disappearSec * 1000).toISOString() : null;
        const scamWarning = kind === 'text' ? detectScamSignals(text) : null;

        const msg = {
          id: store.generateId('msg'),
          conversationId: conv.id,
          senderId: user.id,
          kind,
          text,
          originalText: body.originalText ? String(body.originalText).trim().slice(0, 2000) : null,
          translatedText: body.translatedText ? String(body.translatedText).trim().slice(0, 2000) : null,
          translatedLang: (body.translatedLang && SUPPORTED_LANGS.includes(body.translatedLang)) ? body.translatedLang : null,
          lang: SUPPORTED_LANGS.includes(body.lang) ? body.lang : (user.speakLang || 'bn'),
          attachment,
          meetMeta: body.meetMeta || null,
          replyToId: body.replyToId || null,
          forwardedFrom: body.forwardedFrom ? String(body.forwardedFrom).slice(0, 60) : null,
          editedAt: null,
          deletedAt: null,
          expiresAt,
          scamWarning,
          readBy: [user.id],
          createdAt: new Date().toISOString()
        };

        store.db.messages.push(msg);
        conv.updatedAt = msg.createdAt;
        if (store.db.messages.length > 5000) {
          store.db.messages.splice(0, store.db.messages.length - 5000);
        }
        store.saveNow();

        const serialized = serializeMessage(msg);
        pushToUsers(conv.memberIds, 'message-new', { conversationId: conv.id, message: serialized });
        return sendJson(res, 201, { ok: true, message: serialized });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/messages/edit' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const msg = store.db.messages.find((m) => m.id === body.messageId && m.senderId === user.id);
        if (!msg || msg.deletedAt) return sendJson(res, 404, { error: 'Message not found or cannot be edited.' });
        const nextText = String(body.text || '').trim().slice(0, 2000);
        if (!nextText) return sendJson(res, 400, { error: 'Edited message cannot be empty.' });

        msg.text = nextText;
        msg.editedAt = new Date().toISOString();
        store.saveNow();

        const conv = store.db.conversations.find((c) => c.id === msg.conversationId);
        const serialized = serializeMessage(msg);
        if (conv) pushToUsers(conv.memberIds, 'message-updated', { conversationId: conv.id, message: serialized });
        return sendJson(res, 200, { ok: true, message: serialized });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/messages/delete' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const scope = body.scope === 'me' ? 'me' : 'everyone';
        const rawIds = Array.isArray(body.messageIds) && body.messageIds.length
          ? body.messageIds.map((x) => String(x || '')).filter(Boolean).slice(0, 500)
          : (body.messageId ? [String(body.messageId)] : []);
        if (!rawIds.length) return sendJson(res, 400, { error: 'No message specified.' });

        // Single-message backwards-compatible validation
        if (rawIds.length === 1 && !Array.isArray(body.messageIds)) {
          const msg = store.db.messages.find((m) => m.id === rawIds[0]);
          if (!msg) return sendJson(res, 404, { error: 'Message not found.' });
          const conv = store.db.conversations.find((c) => c.id === msg.conversationId && c.memberIds.includes(user.id));
          if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });

          if (scope === 'me') {
            if (!Array.isArray(msg.hiddenFor)) msg.hiddenFor = [];
            if (!msg.hiddenFor.includes(user.id)) msg.hiddenFor.push(user.id);
            store.saveNow();
            return sendJson(res, 200, { ok: true, scope: 'me', messageId: msg.id, deletedIds: [msg.id] });
          }

          if (msg.senderId !== user.id) {
            return sendJson(res, 403, { error: 'You can only delete your own messages for everyone.' });
          }

          msg.deletedAt = new Date().toISOString();
          msg.text = '';
          msg.attachment = null;
          store.saveNow();

          const serialized = serializeMessage(msg);
          pushToUsers(conv.memberIds, 'message-updated', { conversationId: conv.id, message: serialized });
          return sendJson(res, 200, { ok: true, scope: 'everyone', message: serialized, deletedIds: [msg.id] });
        }

        // Batch delete for 1 or multiple selected messages
        const deletedForEveryoneIds = [];
        const hiddenForMeIds = [];
        const nowIso = new Date().toISOString();
        for (const id of rawIds) {
          const msg = store.db.messages.find((m) => m.id === id);
          if (!msg) continue;
          const conv = store.db.conversations.find((c) => c.id === msg.conversationId && c.memberIds.includes(user.id));
          if (!conv) continue;

          if (scope === 'me') {
            if (!Array.isArray(msg.hiddenFor)) msg.hiddenFor = [];
            if (!msg.hiddenFor.includes(user.id)) msg.hiddenFor.push(user.id);
            hiddenForMeIds.push(msg.id);
          } else if (msg.senderId === user.id) {
            msg.deletedAt = nowIso;
            msg.text = '';
            msg.attachment = null;
            deletedForEveryoneIds.push(msg.id);
            pushToUsers(conv.memberIds, 'message-updated', { conversationId: conv.id, message: serializeMessage(msg) });
          } else {
            // For messages sent by someone else in a multi-select batch, hide for this user so their view cleans up
            if (!Array.isArray(msg.hiddenFor)) msg.hiddenFor = [];
            if (!msg.hiddenFor.includes(user.id)) msg.hiddenFor.push(user.id);
            hiddenForMeIds.push(msg.id);
          }
        }
        store.saveNow();
        return sendJson(res, 200, {
          ok: true,
          scope,
          deletedForEveryoneIds,
          hiddenForMeIds,
          totalAffected: deletedForEveryoneIds.length + hiddenForMeIds.length
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Multi-Message, Multi-Recipient Forward / Share (Govt. anti-spam rule: max 5 recipients per forward)
    if (pathname === '/api/btalk/messages/forward' && req.method === 'POST') {
      try {
        const MAX_FORWARD_RECIPIENTS = 5;
        const body = await readJsonBody(req);
        const msgIds = Array.isArray(body.messageIds)
          ? body.messageIds.map((x) => String(x || '')).filter(Boolean).slice(0, 250)
          : [];
        const targets = Array.isArray(body.targets) ? body.targets : [];

        if (!msgIds.length) {
          return sendJson(res, 400, { error: 'Please select at least one message to share.' });
        }
        if (!targets.length) {
          return sendJson(res, 400, { error: 'Please select at least one recipient.' });
        }
        if (targets.length > MAX_FORWARD_RECIPIENTS) {
          return sendJson(res, 400, { error: `You can share to at most ${MAX_FORWARD_RECIPIENTS} chats at a time.` });
        }

        // Collect source messages in chronological order, verifying user has access to each
        const sourceMsgs = [];
        for (const id of msgIds) {
          const m = store.db.messages.find((x) => x.id === id && !x.deletedAt);
          if (!m) continue;
          const srcConv = store.db.conversations.find((c) => c.id === m.conversationId && c.memberIds.includes(user.id));
          if (!srcConv) continue;
          sourceMsgs.push(m);
        }
        if (!sourceMsgs.length) {
          return sendJson(res, 404, { error: 'No valid messages found to share.' });
        }
        sourceMsgs.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

        // Resolve or auto-create target conversations (supports existing chats, registered users, and saved contacts)
        const targetConvs = [];
        const seenConvIds = new Set();
        for (const t of targets) {
          let conv = null;
          if (t && t.conversationId) {
            conv = store.db.conversations.find((c) => c.id === String(t.conversationId) && c.memberIds.includes(user.id));
          }
          if (!conv && t && (t.savedContactId || t.targetUserId)) {
            const scId = String(t.savedContactId || '').trim();
            let targetUserId = String(t.targetUserId || '').trim();
            let sc = null;
            if (scId) {
              sc = ensureSavedContactsArray().find((x) => x.id === scId && x.ownerUserId === user.id);
              if (sc) {
                if (!targetUserId && sc.linkedUserId) targetUserId = sc.linkedUserId;
                if (!targetUserId && sc.phoneKey) {
                  const matched = store.db.users.find(
                    (u) => u.status === 'active' && u.id !== user.id && normalizePhoneKey(`${u.countryCode || ''}${u.phone || ''}`) === sc.phoneKey
                  );
                  if (matched) {
                    sc.linkedUserId = matched.id;
                    targetUserId = matched.id;
                  }
                }
              }
            }
            if (targetUserId && targetUserId !== user.id) {
              const targetUser = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
              if (targetUser && !isBlockedBetween(user.id, targetUser.id)) {
                const rel = getContactRelation(user.id, targetUser.id);
                if (!rel) {
                  store.db.contacts.push({
                    id: store.generateId('cnt'),
                    userA: user.id,
                    userB: targetUser.id,
                    requestedBy: user.id,
                    status: 'accepted',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                  });
                } else if (rel.status !== 'accepted') {
                  rel.status = 'accepted';
                  rel.updatedAt = new Date().toISOString();
                }
                conv = getOrCreateDirectConversation(user.id, targetUser.id);
              }
            }
            if (!conv && sc) {
              conv = store.db.conversations.find(
                (c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.length === 1 && c.memberIds[0] === user.id
              );
              if (!conv) {
                conv = {
                  id: store.generateId('conv'),
                  type: 'direct',
                  savedContactId: sc.id,
                  title: sc.name,
                  phone: sc.phone || '',
                  memberIds: [user.id],
                  adminIds: [user.id],
                  createdBy: user.id,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString()
                };
                store.db.conversations.push(conv);
              }
            }
          }
          if (conv && !seenConvIds.has(conv.id)) {
            if (conv.type === 'direct') {
              const otherId = conv.memberIds.find((id) => id !== user.id);
              if (otherId && isBlockedBetween(user.id, otherId)) continue;
            }
            seenConvIds.add(conv.id);
            targetConvs.push(conv);
          }
        }

        if (!targetConvs.length) {
          return sendJson(res, 404, { error: 'Could not resolve any valid recipients.' });
        }

        let forwardedCount = 0;
        for (const conv of targetConvs) {
          const disappearSec = Number(conv.disappearSec || 0);
          for (const src of sourceMsgs) {
            const origSender = store.db.users.find((u) => u.id === src.senderId);
            const nowIso = new Date().toISOString();
            const newMsg = {
              id: store.generateId('msg'),
              conversationId: conv.id,
              senderId: user.id,
              kind: src.kind || 'text',
              text: src.text || '',
              lang: src.lang || user.speakLang || 'bn',
              attachment: src.attachment ? { ...src.attachment } : null,
              meetMeta: src.meetMeta ? { ...src.meetMeta } : null,
              replyToId: null,
              forwardedFrom: origSender?.displayName || 'BTalk User',
              editedAt: null,
              deletedAt: null,
              expiresAt: disappearSec > 0 ? new Date(Date.now() + disappearSec * 1000).toISOString() : null,
              scamWarning: src.scamWarning || null,
              readBy: [user.id],
              createdAt: nowIso
            };
            store.db.messages.push(newMsg);
            conv.updatedAt = nowIso;
            forwardedCount += 1;
            pushToUsers(conv.memberIds, 'message-new', { conversationId: conv.id, message: serializeMessage(newMsg) });
          }
        }
        if (store.db.messages.length > 5000) {
          store.db.messages.splice(0, store.db.messages.length - 5000);
        }
        store.saveNow();
        return sendJson(res, 200, {
          ok: true,
          forwardedCount,
          messageCount: sourceMsgs.length,
          recipientCount: targetConvs.length,
          conversationIds: targetConvs.map((c) => c.id)
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Clear / Delete All Messages in a Conversation (Delete All option)
    if (pathname === '/api/btalk/conversations/clear' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const scope = body.scope === 'everyone' ? 'everyone' : 'me';
        let affected = 0;
        for (const m of store.db.messages) {
          if (m.conversationId !== conv.id) continue;
          if (!Array.isArray(m.hiddenFor)) m.hiddenFor = [];
          if (!m.hiddenFor.includes(user.id)) {
            m.hiddenFor.push(user.id);
            affected += 1;
          }
          if (scope === 'everyone' && m.senderId === user.id && !m.deletedAt) {
            m.deletedAt = new Date().toISOString();
            m.text = '';
            m.attachment = null;
            pushToUsers(conv.memberIds, 'message-updated', { conversationId: conv.id, message: serializeMessage(m) });
          }
        }
        if (scope === 'everyone') conv.pinnedMessageId = null;
        store.saveNow();
        return sendJson(res, 200, { ok: true, scope, affected });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/messages/read' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });

        const updatedIds = [];
        for (const m of store.db.messages) {
          if (m.conversationId === conv.id && !m.readBy.includes(user.id)) {
            m.readBy.push(user.id);
            updatedIds.push(m.id);
          }
        }
        if (updatedIds.length) {
          store.scheduleSave();
          pushToUsers(conv.memberIds, 'messages-read', {
            conversationId: conv.id,
            readerId: user.id,
            messageIds: updatedIds
          }, user.id);
        }
        return sendJson(res, 200, { ok: true, readCount: updatedIds.length });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/typing' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        pushToUsers(conv.memberIds, 'typing', {
          conversationId: conv.id,
          userId: user.id,
          displayName: user.displayName,
          typing: Boolean(body.typing)
        }, user.id);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Open or create a direct chat for ANY saved contact (registered BTalk user OR phone-only saved contact)
    if (pathname === '/api/btalk/conversations/saved-direct' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const scId = String(body.savedContactId || '').trim();
        let targetUserId = String(body.targetUserId || '').trim();
        let sc = null;
        if (scId) {
          sc = ensureSavedContactsArray().find((x) => x.id === scId && x.ownerUserId === user.id);
          if (sc) {
            if (!targetUserId && sc.linkedUserId) targetUserId = sc.linkedUserId;
            if (!targetUserId) {
              const matched = findActiveUserForSavedContact(sc, user.id);
              if (matched) targetUserId = matched.id;
            }
          }
        }
        if (targetUserId && targetUserId !== user.id) {
          const target = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
          if (target) {
            if (isBlocked(user.id, target.id)) {
              return sendJson(res, 403, { error: 'Cannot message this user due to block settings.' });
            }
            const existingRel = getContactRelation(user.id, target.id);
            if (!existingRel) {
              store.db.contacts.push({
                id: store.generateId('cnt'),
                userA: user.id,
                userB: target.id,
                requestedBy: user.id,
                status: 'accepted',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              });
            } else if (existingRel.status !== 'accepted') {
              existingRel.status = 'accepted';
              existingRel.updatedAt = new Date().toISOString();
            }
            const conv = getOrCreateDirectConversation(user.id, target.id);
            store.saveNow();
            return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
          }
        }
        if (!sc) {
          return sendJson(res, 404, { error: 'Contact not found.' });
        }
        let conv = store.db.conversations.find(
          (c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.length === 1 && c.memberIds[0] === user.id
        );
        if (!conv) {
          conv = {
            id: store.generateId('conv'),
            type: 'direct',
            savedContactId: sc.id,
            title: sc.name,
            phone: sc.phone || '',
            memberIds: [user.id],
            adminIds: [user.id],
            createdBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.conversations.push(conv);
          store.saveNow();
        }
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Disappearing / Self-Destructing Messages Timer per Chat (Off / 30s / 5m / 24h)
    if (pathname === '/api/btalk/conversations/timer' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const sec = [0, 30, 300, 86400].includes(Number(body.disappearSec)) ? Number(body.disappearSec) : 0;
        conv.disappearSec = sec;
        conv.updatedAt = new Date().toISOString();
        store.logAudit(user.id, 'chat.disappear_timer', { conversationId: conv.id, disappearSec: sec });
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, disappearSec: sec });
        return sendJson(res, 200, { ok: true, disappearSec: sec, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Pin / Unpin Important Message in Chat
    if (pathname === '/api/btalk/messages/pin' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        if (!body.messageId || conv.pinnedMessageId === body.messageId) {
          conv.pinnedMessageId = null;
        } else {
          const msg = store.db.messages.find((m) => m.id === body.messageId && m.conversationId === conv.id && !m.deletedAt);
          if (!msg) return sendJson(res, 404, { error: 'Message not found.' });
          conv.pinnedMessageId = msg.id;
        }
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, pinnedMessageId: conv.pinnedMessageId });
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // 1-Tap AI Chat Summary in User's Chosen Language
    if (pathname === '/api/btalk/conversations/summarize' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const nowMs = Date.now();
        const lines = store.db.messages
          .filter((m) => m.conversationId === conv.id && !m.deletedAt && m.text && (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs))
          .slice(-40)
          .map((m) => {
            const s = store.db.users.find((u) => u.id === m.senderId);
            return {
              time: new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              speaker: s?.displayName || 'Participant',
              text: m.text
            };
          });
        const targetLang = SUPPORTED_LANGS.includes(body.targetLang) ? body.targetLang : (user.listenLang || 'en');
        const notes = await generateSmartNotes(lines, targetLang, conv.title || 'BTalk Chat');
        store.logAudit(user.id, 'chat.ai_summary', { conversationId: conv.id, targetLang });
        return sendJson(res, 200, { ok: true, summary: notes });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 5. BIMI LANGUAGE BRIDGE (OPT-IN + METERING) ====================
    if (pathname === '/api/btalk/translate' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (body.grantConsent === true && !user.translationConsent) {
          user.translationConsent = true;
          store.logAudit(user.id, 'consent.translation_enabled', {});
        }
        if (!user.translationConsent) {
          return sendJson(res, 403, {
            error: 'Server-side AI translation requires your explicit opt-in consent.',
            consentRequired: true
          });
        }

        const text = String(body.text || '').trim().slice(0, 1500);
        if (!text) return sendJson(res, 400, { error: 'Nothing to translate.' });
        const source = body.source || 'auto';
        if (body.target && !SUPPORTED_LANGS.includes(body.target)) {
          return sendJson(res, 400, { error: `Unsupported translation language: ${body.target}`, unsupportedLang: true });
        }
        const target = SUPPORTED_LANGS.includes(body.target) ? body.target : (user.listenLang || 'en');

        const quota = (PLAN_QUOTAS[user.plan || 'free']?.monthlyTranslationChars || 25000) + (user.translationBonusChars || 0);
        if ((user.translationUsedChars || 0) + text.length > quota) {
          return sendJson(res, 429, {
            error: 'Monthly translation quota reached for your current plan. Upgrade or add Translation Credits.',
            quotaExceeded: true,
            usedChars: user.translationUsedChars || 0,
            quotaChars: quota
          });
        }

        const result = await translateTextServer(text, source, target);
        let audioBase64 = null;
        if (body.wantAudio) {
          audioBase64 = await synthesizeSarvamTTS(result.translated, target);
        }

        const estUsd = result.engine === 'bmeet-instant-dict' ? 0 : Number(((text.length / 1000) * 0.0005).toFixed(6));
        user.translationUsedChars = (user.translationUsedChars || 0) + text.length;
        store.db.translationUsage.push({
          id: store.generateId('tr'),
          userId: user.id,
          feature: String(body.feature || 'btalk-msg'),
          sourceLang: source,
          targetLang: target,
          chars: text.length,
          engine: result.engine,
          estimatedUsd: estUsd,
          createdAt: new Date().toISOString()
        });
        if (store.db.translationUsage.length > 3000) {
          store.db.translationUsage.splice(0, store.db.translationUsage.length - 3000);
        }
        store.scheduleSave();

        return sendJson(res, 200, {
          ok: true,
          translated: result.translated,
          original: text,
          source,
          target,
          engine: result.engine,
          changed: Boolean(result.translated && result.translated.trim() !== text.trim()),
          audioBase64,
          usage: {
            usedChars: user.translationUsedChars,
            quotaChars: quota
          }
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 5b. WHATSAPP-STYLE MULTILINGUAL BTalk AI ASSISTANT ====================
    function ensureAiChats() {
      if (!Array.isArray(store.db.aiChats)) store.db.aiChats = [];
      return store.db.aiChats;
    }

    async function fetchQuickKnowledgeSummary(queryText, targetLang) {
      try {
        // Pick native Wikipedia for bn/hi/en/te/ta/mr when query uses native script, else English Wikipedia
        const wikiLang = ['bn', 'hi', 'en', 'te', 'ta', 'mr'].includes(targetLang) && /[^\x00-\x7F]/.test(queryText)
          ? targetLang
          : 'en';
        const cleaned = String(queryText || '')
          .replace(/[?!।؟]/g, ' ')
          .replace(/\b(what is|who is|tell me about|explain|define|about|meaning of|please|can you|কী|কি|কে|বলো|সম্পর্কে|মানে|কীভাবে|क्या है|कौन है|बताओ|के बारे में)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 100);
        if (!cleaned || cleaned.length < 2) return null;

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        try {
          const searchUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleaned)}&srlimit=1&format=json&utf8=1`;
          const sRes = await fetch(searchUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'BTalkAI/2.0 (BMeet)' } });
          if (!sRes.ok) return null;
          const sJson = await sRes.json();
          const topTitle = sJson?.query?.search?.[0]?.title;
          if (!topTitle) return null;

          const sumUrl = `https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle.replace(/ /g, '_'))}`;
          const sumRes = await fetch(sumUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'BTalkAI/2.0 (BMeet)' } });
          if (!sumRes.ok) return null;
          const sumJson = await sumRes.json();
          const extract = String(sumJson?.extract || '').trim();
          if (!extract || extract.length < 25) return null;
          return { text: extract.slice(0, 520), lang: wikiLang };
        } finally {
          clearTimeout(timer);
        }
      } catch (_) {
        return null;
      }
    }

    async function generateBTalkAiReply(promptText, lang, history = []) {
      const targetLang = SUPPORTED_LANGS.includes(lang) ? lang : 'bn';
      const langNames = {
        bn: 'Bengali (বাংলা)',
        hi: 'Hindi (हिन्दी)',
        en: 'English',
        te: 'Telugu (తెలుగు)',
        ta: 'Tamil (தமிழ்)',
        mr: 'Marathi (मराठी)'
      };
      const langLabel = langNames[targetLang] || 'English';

      // 1. Live Gemini AI when GEMINI_API_KEY is configured
      const geminiKey = process.env.GEMINI_API_KEY || '';
      if (geminiKey) {
        try {
          const histText = history.slice(-6).map((h) => `${h.role === 'user' ? 'User' : 'BTalk AI'}: ${h.text}`).join('\n');
          const sysPrompt = `You are BTalk AI, a friendly, helpful, smart personal AI assistant inside the BTalk messaging app (by Bright Career Technology). ALWAYS answer naturally, clearly, and concisely strictly in ${langLabel}.`;
          const fullPrompt = histText ? `${sysPrompt}\n\nRecent chat:\n${histText}\nUser: ${promptText}\nBTalk AI:` : `${sysPrompt}\n\nUser: ${promptText}\nBTalk AI:`;
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 8000);
          try {
            const r = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
              {
                method: 'POST',
                signal: ctrl.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ contents: [{ parts: [{ text: fullPrompt }] }] })
              }
            );
            if (r.ok) {
              const d = await r.json();
              const out = d?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
              if (out) return { reply: out, engine: 'gemini-2.5-flash' };
            }
          } finally {
            clearTimeout(t);
          }
        } catch (_) {}
      }

      // 2. Smart Built-In Multilingual Assistant Engine (Always responds fast, supports Bengali/Hindi digits & live knowledge!)
      const rawQ = String(promptText || '').trim();
      // Normalize Bengali (০-৯) and Devanagari (०-९) digits for math
      const qNorm = rawQ
        .replace(/[০-৯]/g, (ch) => String(ch.charCodeAt(0) - 0x09E6))
        .replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
      const qLow = qNorm.toLowerCase();
      let enReply = '';

      // Percentage calculator (e.g. "15% of 2000")
      const pctMatch = qNorm.match(/([0-9]+(?:\.[0-9]+)?)\s*%\s*(?:of|এর|का)\s*([0-9]+(?:\.[0-9]+)?)/i);
      const mathMatch = qNorm.match(/([0-9]+(?:\.[0-9]+)?)\s*([+\-*/x×÷])\s*([0-9]+(?:\.[0-9]+)?)/i);

      if (pctMatch) {
        const pct = Number(pctMatch[1]);
        const baseVal = Number(pctMatch[2]);
        const ans = Number(((pct / 100) * baseVal).toFixed(4));
        const ansMap = {
          bn: `${baseVal}-এর ${pct}% হলো ${ans}।`,
          hi: `${baseVal} का ${pct}% = ${ans} होता है।`,
          en: `${pct}% of ${baseVal} is ${ans}.`
        };
        if (ansMap[targetLang]) return { reply: ansMap[targetLang], engine: 'btalk-ai-calc' };
        enReply = ansMap.en;
      } else if (mathMatch && qNorm.length < 48) {
        const a = Number(mathMatch[1]);
        const op = mathMatch[2];
        const b = Number(mathMatch[3]);
        let ans = 0;
        if (op === '+') ans = a + b;
        else if (op === '-') ans = a - b;
        else if (op === '*' || op.toLowerCase() === 'x' || op === '×') ans = a * b;
        else if ((op === '/' || op === '÷') && b !== 0) ans = Number((a / b).toFixed(4));
        const ansMap = {
          bn: `${a} ${op} ${b} = ${ans}।`,
          hi: `${a} ${op} ${b} = ${ans}।`,
          en: `${a} ${op} ${b} = ${ans}.`
        };
        if (ansMap[targetLang]) return { reply: ansMap[targetLang], engine: 'btalk-ai-calc' };
        enReply = ansMap.en;
      } else if (/^(hi|hello|hey|namaste|nomoshkar|নমস্কার|হ্যালো|হাই|কেমন আছ|তুমি কে|नमस्ते|हेलो|कैसे हो|வணக்கம்|నమస్కారం)/i.test(rawQ)) {
        const greetMap = {
          bn: 'নমস্কার! আমি BTalk AI ✨। বাংলায় যেকোনো প্রশ্ন করুন — সাধারণ জ্ঞান, মেসেজ লেখা, অনুবাদ, হিসাব বা ব্যবসার পরামর্শ — আমি সাথে সাথে উত্তর দেব!',
          hi: 'नमस्ते! मैं BTalk AI ✨ हूँ। हिन्दी में कुछ भी पूछें — सामान्य ज्ञान, मैसेज लिखना, अनुवाद, गणित या बिज़नेस टिप्स — मैं तुरंत जवाब दूँगा!',
          en: 'Hello! I am BTalk AI ✨. Ask me anything — general knowledge, drafting messages, translation, math, or business advice — I will answer right away!',
          te: 'నమస్కారం! నేను BTalk AI ✨. తెలుగులో ఏదైనా అడగండి — సాధారణ జ్ఞానం, మెసేజ్ రాయడం, అనువాదం లేదా లెక్కలు — వెంటనే సమాధానం ఇస్తాను!',
          ta: 'வணக்கம்! நான் BTalk AI ✨. தமிழில் எதை வேண்டுமானாலும் கேளுங்கள் — பொது அறிவு, செய்தி எழுதுவது, மொழிபெயர்ப்பு அல்லது கணக்கு — உடனே பதிலளிப்பேன்!',
          mr: 'नमस्कार! मी BTalk AI ✨ आहे. मराठीत काहीही विचारा — सामान्य ज्ञान, मेसेज लिहिणे, भाषांतर किंवा गणित — लगेच उत्तर देईन!'
        };
        return { reply: greetMap[targetLang] || greetMap.en, engine: 'btalk-ai-native' };
      } else if (/(time|date|today|সময়|কটা বাজে|তারিখ|আজকে|আজকের তারিখ|समय|तारीख|आज)/i.test(rawQ)) {
        const nowStr = new Date().toLocaleString(targetLang === 'bn' ? 'bn-IN' : targetLang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'full', timeStyle: 'short' });
        const dtMap = {
          bn: `আজকের তারিখ ও এখনকার সময়: ${nowStr}।`,
          hi: `आज की तारीख और वर्तमान समय: ${nowStr}।`,
          en: `Today's date and current time: ${nowStr}.`
        };
        if (dtMap[targetLang]) return { reply: dtMap[targetLang], engine: 'btalk-ai-native' };
        enReply = dtMap.en;
      } else if (/(translate|অনুবাদ|अनुवाद|মানে কী|अर्थ क्या)/i.test(rawQ)) {
        const cleanToTr = rawQ.replace(/(translate|অনুবাদ কর|অনুবাদ|अनुवाद करो|अनुवाद|মানে কী|अर्थ क्या)\s*:?\s*/gi, '').trim() || rawQ;
        const tr = await translateTextServer(cleanToTr, 'auto', targetLang);
        return { reply: `🌐 ${tr.translated}`, engine: tr.engine };
      } else if (/(email|letter|message|leave|application|wish|birthday|মেসেজ|চিঠি|ইমেইল|দরখাস্ত|শুভেচ্ছা|জন্মদিন|मैसेज|ईमेल|छुट्टी|बधाई)/i.test(rawQ)) {
        const draftMap = {
          bn: `আপনার জন্য একটি সুন্দর মেসেজ ড্রাফট:\n\n"নমস্কার, আশা করি আপনি ভালো আছেন। ${rawQ.slice(0, 70)} — এই বিষয়ে আপনার সাথে একটু কথা বলতে চাই। আপনার সুবিধামতো সময় জানালে উপকৃত হব। ধন্যবাদ!"\n\nচাইলে এটিকে আরও ছোট বা ফরমাল করে দিতে পারি।`,
          hi: `आपके लिए एक साफ मैसेज ड्राफ्ट:\n\n"नमस्ते, आशा है आप कुशल होंगे। ${rawQ.slice(0, 70)} — इस विषय पर आपसे बात करनी है। कृपया अपना सुविधाजनक समय बताएं। धन्यवाद!"\n\nअगर इसे और छोटा या फॉर्मल बनाना हो तो बताएं।`,
          en: `Here is a clean message draft:\n\n"Hello, hope you are doing well. Regarding ${rawQ.slice(0, 70)}, please let me know a convenient time to connect. Thank you!"\n\nLet me know if you want it shorter or more formal.`
        };
        if (draftMap[targetLang]) return { reply: draftMap[targetLang], engine: 'btalk-ai-native' };
        enReply = draftMap.en;
      } else if (/(bmeet|btalk|screen\s*share|contact|pin|privacy|বিটক|বিমিট)/i.test(rawQ)) {
        const appMap = {
          bn: 'BTalk-এ আপনি যেকোনো কন্টাক্ট সেভ করে সরাসরি চ্যাট করতে পারবেন, চ্যাটের উপরের বাঁ দিকের ছবিতে ক্লিক করে প্রোফাইল দেখতে পারবেন, উপরের 📞 ড্রপডাউন থেকে অডিও/ভিডিও/স্ক্রিন-শেয়ার কল করতে পারবেন এবং ⋮ মেনু থেকে লাইভ অনুবাদ ও টাইমার চালু করতে পারবেন।',
          hi: 'BTalk में आप कोई भी कॉन्टैक्ट सेव करके सीधे चैट कर सकते हैं, चैट में ऊपर बाईं फोटो पर क्लिक करके प्रोफाइल देख सकते हैं, 📞 ड्रॉपडाउन से ऑडियो/वीडियो/स्क्रीन-शेयर कॉल कर सकते हैं और ⋮ मेनू से लाइव अनुवाद चालू कर सकते हैं।',
          en: 'In BTalk, save any contact to chat immediately, tap the top-left profile photo inside a chat to view their full profile, use the top 📞 dropdown for Audio/Video/Screen Share calls, and use the ⋮ menu for Live Translation, Disappearing Timer & AI Summary.'
        };
        if (appMap[targetLang]) return { reply: appMap[targetLang], engine: 'btalk-ai-native' };
        enReply = appMap.en;
      } else if (/(business|sales|marketing|idea|customer|ব্যবসা|কাস্টমার|বিক্রি|মার্কেটিং|बिज़नेस|ग्राहक)/i.test(rawQ)) {
        const bizMap = {
          bn: 'ব্যবসা বাড়ানোর ৩টি কার্যকর উপায়:\n১) কাস্টমারের মেসেজে ২ মিনিটের মধ্যে উত্তর দিন — BTalk-এ কুইক রিপ্লাই ও লাইভ অনুবাদ ব্যবহার করুন।\n২) নিয়মিত কাস্টমারদের নাম ও নোটসহ BTalk-এ সেভ রাখুন এবং নতুন অফার পাঠান।\n৩) বড় ক্লায়েন্টদের সাথে BMeet-এ ভিডিও ডেমো মিটিং করুন।',
          hi: 'बिज़नेस बढ़ाने के 3 असरदार तरीके:\n1) ग्राहक के मैसेज का 2 मिनट में जवाब दें — BTalk में लाइव अनुवाद का उपयोग करें।\n2) नियमित ग्राहकों को नोट्स के साथ BTalk कॉन्टैक्ट्स में सेव रखें।\n3) बड़े क्लाइंट्स के साथ BMeet पर वीडियो डेमो मीटिंग करें।',
          en: '3 practical steps to grow your business:\n1) Reply to customer inquiries within 2 minutes using BTalk & Live Translation.\n2) Save regular clients with private notes in BTalk for timely follow-ups.\n3) Host quick BMeet video demos for high-value clients.'
        };
        if (bizMap[targetLang]) return { reply: bizMap[targetLang], engine: 'btalk-ai-native' };
        enReply = bizMap.en;
      } else {
        // 3. Try Real Live Knowledge Answer via Wikipedia (Native language first, then English -> translated)
        const wiki = await fetchQuickKnowledgeSummary(rawQ, targetLang);
        if (wiki && wiki.text) {
          if (wiki.lang === targetLang) {
            return { reply: wiki.text, engine: `btalk-ai-wiki-${wiki.lang}` };
          }
          const trWiki = await translateTextServer(wiki.text, wiki.lang, targetLang);
          return { reply: trWiki.translated || wiki.text, engine: 'btalk-ai-wiki-tr' };
        }
        // Fallback helpful response in user's exact language (no slow external dependency needed for bn/hi/en!)
        const fallbackMap = {
          bn: `আপনার প্রশ্নটি পেয়েছি: "${rawQ.slice(0, 120)}"।\n\nআমি এখনই আপনাকে সাহায্য করতে পারি:\n• যেকোনো বিষয় জানতে পরিষ্কার কীওয়ার্ড লিখুন (যেমন: "কলকাতা", "রবীন্দ্রনাথ ঠাকুর", "কম্পিউটার")\n• হিসাব করতে লিখুন: যেমন "250 * 18" বা "15% of 2000"\n• মেসেজ বা ইমেইল ড্রাফট লিখতে বলুন\n• যেকোনো বাক্য অনুবাদ করতে "অনুবাদ: ..." লিখুন।`,
          hi: `आपका सवाल मिल गया: "${rawQ.slice(0, 120)}"।\n\nमैं अभी आपकी मदद कर सकता हूँ:\n• किसी विषय की जानकारी के लिए उसका नाम लिखें (जैसे: "भारत", "कोलकाता", "कंप्यूटर")\n• गणित के लिए लिखें: "250 * 18" या "15% of 2000"\n• किसी मैसेज या ईमेल का ड्राफ्ट बनवाएं\n• अनुवाद के लिए लिखें: "अनुवाद: ..."।`,
          en: `Got your question: "${rawQ.slice(0, 120)}".\n\nI can help right now with:\n• Quick facts on any topic (e.g., "Kolkata", "Artificial Intelligence", "Solar System")\n• Math & percentages (e.g., "250 * 18" or "15% of 2000")\n• Drafting messages, emails & business tips\n• Instant translation across 6 languages (e.g., "Translate: Good morning").`
        };
        if (fallbackMap[targetLang]) return { reply: fallbackMap[targetLang], engine: 'btalk-ai-native' };
        enReply = fallbackMap.en;
      }

      if (targetLang === 'en') {
        return { reply: enReply, engine: 'btalk-ai-smart' };
      }
      const tr = await translateTextServer(enReply, 'en', targetLang);
      return { reply: tr.translated || enReply, engine: `btalk-ai-${tr.engine || 'translated'}` };
    }

    if (pathname === '/api/btalk/ai/history' && req.method === 'GET') {
      const msgs = ensureAiChats()
        .filter((m) => m.ownerUserId === user.id)
        .slice(-60);
      return sendJson(res, 200, { ok: true, messages: msgs, defaultLang: user.listenLang || user.speakLang || 'bn' });
    }

    if (pathname === '/api/btalk/ai/history' && req.method === 'DELETE') {
      store.db.aiChats = ensureAiChats().filter((m) => m.ownerUserId !== user.id);
      store.saveNow();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/btalk/ai/chat' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const promptText = String(body.text || '').trim().slice(0, 1500);
        if (!promptText) return sendJson(res, 400, { error: 'Please ask a question to BTalk AI.' });
        const lang = SUPPORTED_LANGS.includes(body.lang) ? body.lang : (user.listenLang || user.speakLang || 'bn');

        const list = ensureAiChats();
        const myHist = list.filter((m) => m.ownerUserId === user.id);
        const nowIso = new Date().toISOString();
        const userMsg = {
          id: store.generateId('aiu'),
          ownerUserId: user.id,
          role: 'user',
          lang,
          text: promptText,
          createdAt: nowIso
        };
        list.push(userMsg);

        const { reply, engine } = await generateBTalkAiReply(promptText, lang, myHist);
        const aiMsg = {
          id: store.generateId('aib'),
          ownerUserId: user.id,
          role: 'assistant',
          lang,
          text: reply,
          engine,
          createdAt: new Date().toISOString()
        };
        list.push(aiMsg);

        if (list.length > 2000) list.splice(0, list.length - 2000);
        store.logAudit(user.id, 'btalk.ai_chat', { lang, engine });
        store.saveNow();
        return sendJson(res, 200, { ok: true, userMessage: userMsg, aiMessage: aiMsg });
      } catch (e) {
        return sendJson(res, 400, { error: e.message || 'BTalk AI could not reply right now.' });
      }
    }

    // ==================== 6. SINGLE & GROUP CALLING, MID-CALL ADD PARTICIPANT & TWO-WAY CALL TRANSLATION ====================
    function serializeCallForViewer(call, viewerId) {
      const allIds = Array.from(new Set([call.callerId, ...(call.calleeIds || [])]));
      const participants = allIds
        .map((uid) => store.db.users.find((u) => u.id === uid))
        .filter(Boolean)
        .map((u) => sanitizePublicUser(u, viewerId));
      const startedMs = new Date(call.startedAt || Date.now()).getTime();
      const endedMs = call.endedAt ? new Date(call.endedAt).getTime() : Date.now();
      return {
        ...call,
        isGroup: Boolean(call.isGroup || (call.calleeIds && call.calleeIds.length > 1)),
        joinedUserIds: Array.isArray(call.joinedUserIds) ? call.joinedUserIds : [call.callerId],
        participants,
        durationSec: call.endedAt ? Math.max(0, Math.round((endedMs - startedMs) / 1000)) : 0
      };
    }

    function userHasMobileNumber(u) {
      if (!u) return false;
      const digits = String(u.phone || '').replace(/[^0-9]/g, '');
      return digits.length >= 7 && digits.length <= 15;
    }

    if (pathname === '/api/btalk/calls/start' && req.method === 'POST') {
      try {
        if (!userHasMobileNumber(user)) {
          return sendJson(res, 403, { error: 'Add your mobile number to use voice and video calling.', mobileNumberRequired: true });
        }
        const body = await readJsonBody(req);
        let conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        conv = ensureDirectConversationLinked(conv, user.id);

        const mode = ['voice', 'video', 'group-voice', 'group-video', 'group-meet', 'text-voice'].includes(body.mode) ? body.mode : 'voice';
        const roomCode = `BCT-TALK-${crypto.randomInt(1000, 9999)}`;
        const calleeIds = conv.memberIds.filter((id) => id !== user.id && !isBlockedBetween(user.id, id));
        const callerLabel = user.phone
          ? `${user.displayName} (${user.countryCode || '+91'} ${user.phone})`
          : user.displayName;

        const call = {
          id: store.generateId('call'),
          conversationId: conv.id,
          title: conv.type === 'group' ? conv.title : (calleeIds.length ? user.displayName : (conv.title || conv.phone || 'BTalk Call')),
          isGroup: conv.type === 'group' || calleeIds.length > 1,
          callerId: user.id,
          callerName: callerLabel,
          calleeIds,
          joinedUserIds: [user.id],
          mode,
          roomCode,
          status: calleeIds.length ? 'ringing' : 'missed',
          translationEnabled: body.translationEnabled !== false,
          startedAt: new Date().toISOString(),
          endedAt: null
        };
        store.db.callSessions.push(call);

        const labelMap = {
          voice: 'Started a BTalk Voice Call',
          video: 'Started a BTalk Video Call',
          'group-voice': 'Started a BTalk Group Audio Call',
          'group-video': 'Started a BTalk Group Video Call',
          'text-voice': 'Started a Text-to-Voice Assist Call (Live Captions + Speech)',
          'group-meet': 'Upgraded chat to a BMeet Group Meeting'
        };
        const msg = {
          id: store.generateId('msg'),
          conversationId: conv.id,
          senderId: user.id,
          kind: 'meet-invite',
          text: `${labelMap[mode] || 'Started a BTalk Call'} (Room ${roomCode})`,
          lang: user.speakLang || 'en',
          attachment: null,
          meetMeta: {
            callId: call.id,
            roomCode,
            mode
          },
          replyToId: null,
          forwardedFrom: null,
          editedAt: null,
          deletedAt: null,
          readBy: [user.id],
          createdAt: call.startedAt
        };
        store.db.messages.push(msg);
        conv.updatedAt = call.startedAt;
        store.saveNow();

        pushToUsers(conv.memberIds, 'message-new', { conversationId: conv.id, message: serializeMessage(msg) });
        pushToUsers(calleeIds, 'incoming-call', {
          call: serializeCallForViewer(call, user.id),
          conversationTitle: conv.type === 'group' ? conv.title : user.displayName,
          caller: sanitizePublicUser(user)
        });

        return sendJson(res, 201, { ok: true, call: serializeCallForViewer(call, user.id), message: serializeMessage(msg) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // WhatsApp-Style Direct Call by Phone Number, Email, Name, Saved Contact, or User ID — NO saving required!
    if (pathname === '/api/btalk/calls/start-direct' && req.method === 'POST') {
      try {
        if (!userHasMobileNumber(user)) {
          return sendJson(res, 403, { error: 'Add your mobile number to use voice and video calling.', mobileNumberRequired: true });
        }
        const body = await readJsonBody(req);
        const mode = ['voice', 'video', 'group-voice', 'group-video', 'group-meet', 'text-voice'].includes(body.mode)
          ? body.mode
          : 'voice';
        let target = null;

        // 1. Direct targetUserId
        if (body.targetUserId && body.targetUserId !== user.id) {
          target = store.db.users.find((u) => u.id === body.targetUserId && u.status === 'active') || null;
        }
        // 2. Saved contact lookup
        if (!target && body.savedContactId) {
          const sc = ensureSavedContactsArray().find((x) => x.id === body.savedContactId && x.ownerUserId === user.id);
          if (sc) target = findActiveUserForSavedContact(sc, user.id);
        }
        // 3. Direct Phone / Email / BTalk ID / Name lookup (works even if NEITHER user saved the other!)
        const rawQuery = String(body.phone || body.email || body.query || '').trim();
        if (!target && rawQuery) {
          const qLower = rawQuery.toLowerCase().replace(/^@/, '');
          const qUpper = rawQuery.toUpperCase();
          const qDigits = rawQuery.replace(/[^0-9]/g, '');
          const qPhoneKey = qDigits.length >= 7 ? normalizePhoneKey(qDigits) : '';

          for (const u of store.db.users) {
            if (u.id === user.id || u.status !== 'active') continue;
            if (u.contactDiscoveryEnabled === false) continue;
            if (isBlockedBetween(user.id, u.id)) continue;
            if (qPhoneKey && u.phone) {
              const uKey = normalizePhoneKey(`${u.countryCode || ''}${u.phone}`, u.countryCode || '+91');
              if (uKey && uKey === qPhoneKey) { target = u; break; }
            }
            if (qLower.includes('@') && u.email && u.email.toLowerCase() === qLower) { target = u; break; }
            if (u.btalkId === qUpper) { target = u; break; }
            if (u.username && u.username.toLowerCase() === qLower) { target = u; break; }
          }
          if (!target && qLower.length >= 2) {
            target = store.db.users.find((u) =>
              u.id !== user.id &&
              u.status === 'active' &&
              u.contactDiscoveryEnabled !== false &&
              !isBlockedBetween(user.id, u.id) &&
              (
                (u.displayName && u.displayName.toLowerCase() === qLower) ||
                (u.email && u.email.toLowerCase().includes(qLower)) ||
                (u.displayName && u.displayName.toLowerCase().includes(qLower))
              )
            ) || null;
          }
        }

        if (!target) {
          // Even if the recipient has NOT joined BTalk yet (saved OR unsaved!), NEVER block the user:
          // record the call + chat thread permanently so it stays in their history and links automatically when they join!
          const fallbackLabel = String(body.contactName || body.phone || body.query || 'BTalk Call').trim().slice(0, 60);
          const fallbackPhone = String(body.phone || body.query || '').trim().slice(0, 32);
          let sc = body.savedContactId
            ? ensureSavedContactsArray().find((x) => x.id === body.savedContactId && x.ownerUserId === user.id)
            : null;
          if (!sc && fallbackPhone) {
            const pKey = normalizePhoneKey(fallbackPhone, '+91');
            sc = ensureSavedContactsArray().find((x) => x.ownerUserId === user.id && (x.normalizedPhone === pKey || x.phone === fallbackPhone));
            if (!sc) {
              sc = {
                id: store.generateId('sc'),
                ownerUserId: user.id,
                name: fallbackLabel,
                countryCode: '+91',
                phone: fallbackPhone,
                normalizedPhone: pKey || '',
                email: fallbackPhone.includes('@') ? fallbackPhone.toLowerCase() : '',
                notes: '',
                source: 'call-dial',
                linkedUserId: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              };
              ensureSavedContactsArray().push(sc);
            }
          }
          let conv = sc
            ? store.db.conversations.find((c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.includes(user.id))
            : null;
          if (!conv && sc) {
            conv = {
              id: store.generateId('conv'),
              type: 'direct',
              savedContactId: sc.id,
              title: sc.name,
              phone: sc.phone || '',
              memberIds: [user.id],
              adminIds: [user.id],
              createdBy: user.id,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            };
            store.db.conversations.push(conv);
          }
          const roomCode = `BCT-CALL-${crypto.randomInt(1000, 9999)}`;
          const callerLabel = user.phone
            ? `${user.displayName} (${user.countryCode || '+91'} ${user.phone})`
            : user.displayName;
          const call = {
            id: store.generateId('call'),
            conversationId: conv ? conv.id : null,
            title: fallbackLabel,
            isGroup: false,
            callerId: user.id,
            callerName: callerLabel,
            calleeIds: [],
            joinedUserIds: [user.id],
            mode,
            roomCode,
            status: 'missed',
            translationEnabled: body.translationEnabled !== false,
            startedAt: new Date().toISOString(),
            endedAt: null
          };
          store.db.callSessions.push(call);
          if (conv) {
            const msg = {
              id: store.generateId('msg'),
              conversationId: conv.id,
              senderId: user.id,
              kind: 'meet-invite',
              text: `${mode === 'video' ? '📹 ভিডিও কল' : '📞 অডিও কল'}`,
              lang: user.speakLang || 'bn',
              attachment: null,
              meetMeta: { callId: call.id, roomCode, mode },
              replyToId: null,
              forwardedFrom: null,
              editedAt: null,
              deletedAt: null,
              readBy: [user.id],
              createdAt: call.startedAt
            };
            store.db.messages.push(msg);
            conv.updatedAt = call.startedAt;
            pushToUsers(conv.memberIds, 'message-new', { conversationId: conv.id, message: serializeMessage(msg) });
          }
          store.saveNow();
          return sendJson(res, 201, {
            ok: true,
            pendingDelivery: true,
            call: serializeCallForViewer(call, user.id),
            callee: { displayName: fallbackLabel, phone: fallbackPhone },
            conversationId: conv ? conv.id : null
          });
        }
        if (isBlockedBetween(user.id, target.id)) {
          return sendJson(res, 403, { error: 'Cannot call this user due to block settings.' });
        }

        const conv = getOrCreateDirectConversation(user.id, target.id);
        const roomCode = `BCT-CALL-${crypto.randomInt(1000, 9999)}`;
        const callerLabel = user.phone
          ? `${user.displayName} (${user.countryCode || '+91'} ${user.phone})`
          : user.displayName;
        const call = {
          id: store.generateId('call'),
          conversationId: conv.id,
          title: target.displayName,
          isGroup: false,
          callerId: user.id,
          callerName: callerLabel,
          calleeIds: [target.id],
          joinedUserIds: [user.id],
          mode,
          roomCode,
          status: 'ringing',
          translationEnabled: body.translationEnabled !== false,
          startedAt: new Date().toISOString(),
          endedAt: null
        };
        store.db.callSessions.push(call);
        const msg = {
          id: store.generateId('msg'),
          conversationId: conv.id,
          senderId: user.id,
          kind: 'meet-invite',
          text: `${mode === 'video' ? 'Started a BTalk Video Call' : 'Started a BTalk Voice Call'} (Room ${roomCode})`,
          lang: user.speakLang || 'bn',
          attachment: null,
          meetMeta: { callId: call.id, roomCode, mode },
          replyToId: null,
          forwardedFrom: null,
          editedAt: null,
          deletedAt: null,
          readBy: [user.id],
          createdAt: call.startedAt
        };
        store.db.messages.push(msg);
        conv.updatedAt = call.startedAt;
        store.saveNow();

        pushToUsers(conv.memberIds, 'message-new', { conversationId: conv.id, message: serializeMessage(msg) });
        pushToUsers([target.id], 'incoming-call', {
          call: serializeCallForViewer(call, user.id),
          conversationTitle: callerLabel,
          caller: sanitizePublicUser(user)
        });

        return sendJson(res, 201, {
          ok: true,
          call: serializeCallForViewer(call, user.id),
          callee: sanitizePublicUser(target, user.id),
          conversationId: conv.id
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Direct Single or Group Audio/Video Call Creation (Search & Select Participants One-by-One)
    if (pathname === '/api/btalk/calls/start-group' && req.method === 'POST') {
      try {
        if (!userHasMobileNumber(user)) {
          return sendJson(res, 403, { error: 'Add your mobile number to use voice and video calling.', mobileNumberRequired: true });
        }
        const body = await readJsonBody(req);
        const rawIds = Array.isArray(body.participantIds) ? body.participantIds : [];
        const mode = ['voice', 'video', 'group-voice', 'group-video', 'group-meet', 'text-voice'].includes(body.mode)
          ? body.mode
          : 'voice';

        const validCallees = [];
        for (const uid of new Set(rawIds)) {
          if (!uid || uid === user.id) continue;
          if (isBlockedBetween(user.id, uid)) continue;
          const target = store.db.users.find((u) => u.id === uid && u.status === 'active');
          if (target) validCallees.push(target);
        }
        if (!validCallees.length) {
          return sendJson(res, 400, { error: 'Select at least one available BTalk contact to call.' });
        }

        const isGroup = validCallees.length > 1 || mode === 'group-voice' || mode === 'group-video' || mode === 'group-meet';
        const callTitle = String(body.title || '').trim().slice(0, 60) ||
          (isGroup ? `${user.displayName}'s Group Call (${validCallees.length + 1})` : validCallees[0].displayName);
        const roomCode = `BCT-CALL-${crypto.randomInt(1000, 9999)}`;

        let conv = null;
        if (body.conversationId) {
          conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        } else if (validCallees.length === 1) {
          conv = getOrCreateDirectConversation(user.id, validCallees[0].id);
        } else if (body.createGroupChat === true) {
          conv = {
            id: store.generateId('grp'),
            type: 'group',
            title: callTitle,
            memberIds: [user.id, ...validCallees.map((u) => u.id)],
            adminIds: [user.id],
            createdBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.conversations.push(conv);
        }

        const call = {
          id: store.generateId('call'),
          conversationId: conv ? conv.id : null,
          title: callTitle,
          isGroup,
          callerId: user.id,
          callerName: user.displayName,
          calleeIds: validCallees.map((u) => u.id),
          joinedUserIds: [user.id],
          mode,
          roomCode,
          status: 'ringing',
          translationEnabled: body.translationEnabled !== false,
          startedAt: new Date().toISOString(),
          endedAt: null
        };
        store.db.callSessions.push(call);

        if (conv) {
          const msg = {
            id: store.generateId('msg'),
            conversationId: conv.id,
            senderId: user.id,
            kind: 'meet-invite',
            text: `Started ${isGroup ? 'Group ' : ''}${mode.includes('video') ? 'Video' : 'Audio'} Call: ${callTitle} (Room ${roomCode})`,
            lang: user.speakLang || 'en',
            attachment: null,
            meetMeta: { callId: call.id, roomCode, mode },
            replyToId: null,
            forwardedFrom: null,
            editedAt: null,
            deletedAt: null,
            readBy: [user.id],
            createdAt: call.startedAt
          };
          store.db.messages.push(msg);
          conv.updatedAt = call.startedAt;
          pushToUsers(conv.memberIds, 'message-new', { conversationId: conv.id, message: serializeMessage(msg) });
        }

        store.logAudit(user.id, 'calls.start_group', { callId: call.id, mode, participantCount: validCallees.length + 1 });
        store.saveNow();

        for (const callee of validCallees) {
          pushToUser(callee.id, 'incoming-call', {
            call: serializeCallForViewer(call, callee.id),
            conversationTitle: callTitle,
            caller: sanitizePublicUser(user, callee.id)
          });
        }

        return sendJson(res, 201, {
          ok: true,
          call: serializeCallForViewer(call, user.id),
          conversationId: conv ? conv.id : null
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Add Participant One-by-One During an Active Call
    if (pathname === '/api/btalk/calls/add-participant' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const targetUserId = String(body.targetUserId || '');
        let call = null;
        if (body.callId) {
          call = store.db.callSessions.find((c) => c.id === body.callId);
        } else if (body.roomCode) {
          const rc = String(body.roomCode).toUpperCase();
          call = store.db.callSessions.slice().reverse().find(
            (c) => c.roomCode === rc && c.status !== 'ended' && c.status !== 'declined'
          );
        }
        if (!call) {
          // Allow upgrading any active room to a tracked BTalk group call session seamlessly
          const rc = String(body.roomCode || `BCT-CALL-${crypto.randomInt(1000, 9999)}`).toUpperCase();
          call = {
            id: store.generateId('call'),
            conversationId: null,
            title: `${user.displayName}'s Live Call`,
            isGroup: true,
            callerId: user.id,
            callerName: user.displayName,
            calleeIds: [],
            joinedUserIds: [user.id],
            mode: body.mode || 'group-video',
            roomCode: rc,
            status: 'active',
            translationEnabled: true,
            startedAt: new Date().toISOString(),
            endedAt: null
          };
          store.db.callSessions.push(call);
        }

        const isMember = call.callerId === user.id || (call.calleeIds || []).includes(user.id);
        if (!isMember) return sendJson(res, 403, { error: 'Only call participants can invite someone into this call.' });
        if (!targetUserId || targetUserId === user.id) return sendJson(res, 400, { error: 'Select a valid contact.' });
        if (isBlockedBetween(user.id, targetUserId)) {
          return sendJson(res, 403, { error: 'Cannot add this contact due to block settings.' });
        }
        const target = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
        if (!target) return sendJson(res, 404, { error: 'Contact not found.' });

        if (!call.calleeIds.includes(target.id)) {
          call.calleeIds.push(target.id);
        }
        call.isGroup = true;
        if (call.status === 'ended' || call.status === 'declined') call.status = 'active';
        store.logAudit(user.id, 'calls.add_participant', { callId: call.id, targetUserId: target.id });
        store.saveNow();

        pushToUser(target.id, 'incoming-call', {
          call: serializeCallForViewer(call, target.id),
          conversationTitle: call.title || `${user.displayName}'s Group Call`,
          caller: sanitizePublicUser(user, target.id),
          addedMidCall: true
        });
        pushToUsers([call.callerId, ...call.calleeIds], 'call-participant-added', {
          call: serializeCallForViewer(call, user.id),
          addedUser: sanitizePublicUser(target, user.id),
          byName: user.displayName
        }, target.id);

        return sendJson(res, 200, {
          ok: true,
          call: serializeCallForViewer(call, user.id),
          addedUser: sanitizePublicUser(target, user.id)
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/calls/respond' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const call = store.db.callSessions.find((c) => c.id === body.callId);
        if (!call) return sendJson(res, 404, { error: 'Call session not found.' });
        const allowed = call.callerId === user.id || call.calleeIds.includes(user.id);
        if (!allowed) return sendJson(res, 403, { error: 'Not a participant in this call.' });
        if (!Array.isArray(call.joinedUserIds)) call.joinedUserIds = [call.callerId];

        const action = String(body.action || '');
        if (action === 'accept') {
          call.status = 'active';
          if (!call.joinedUserIds.includes(user.id)) call.joinedUserIds.push(user.id);
        } else if (action === 'decline') {
          if (!call.isGroup) {
            call.status = 'declined';
            call.endedAt = new Date().toISOString();
          }
        } else if (action === 'leave') {
          call.joinedUserIds = call.joinedUserIds.filter((id) => id !== user.id);
          if (call.joinedUserIds.length === 0) {
            call.status = 'ended';
            call.endedAt = new Date().toISOString();
          }
        } else if (action === 'end') {
          call.status = 'ended';
          call.endedAt = new Date().toISOString();
        } else if (action === 'timeout') {
          if (call.status === 'ringing') {
            call.status = 'missed';
            call.endedAt = new Date().toISOString();
          }
        } else if (action === 'upgrade' && ['video', 'group-voice', 'group-video', 'group-meet'].includes(body.mode)) {
          call.mode = body.mode;
          call.status = 'active';
        } else if (action === 'translation-toggle') {
          if (!call.translationPrefs) call.translationPrefs = {};
          call.translationPrefs[user.id] = {
            enabled: Boolean(body.enabled),
            speakLang: SUPPORTED_LANGS.includes(body.speakLang) ? body.speakLang : (user.speakLang || 'bn'),
            listenLang: SUPPORTED_LANGS.includes(body.listenLang) ? body.listenLang : (user.listenLang || 'en')
          };
          call.translationEnabled = Object.values(call.translationPrefs).some((p) => p.enabled);
        }
        store.saveNow();

        pushToUsers([call.callerId, ...call.calleeIds], 'call-updated', {
          call: serializeCallForViewer(call, user.id),
          byUserId: user.id,
          byName: user.displayName,
          action
        }, user.id);

        return sendJson(res, 200, { ok: true, call: serializeCallForViewer(call, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Real-Time Two-Way Call Voice Translation API (Audio & Video Calls)
    if (pathname === '/api/btalk/calls/translate' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (body.grantConsent === true && !user.translationConsent) {
          user.translationConsent = true;
          store.logAudit(user.id, 'consent.translation_enabled', { source: 'live-call' });
        }
        const text = String(body.text || '').trim().slice(0, 1200);
        if (!text) return sendJson(res, 400, { error: 'Nothing to translate.' });

        const sourceLang = SUPPORTED_LANGS.includes(body.sourceLang) ? body.sourceLang : (user.speakLang || 'bn');
        const targetLang = SUPPORTED_LANGS.includes(body.targetLang) ? body.targetLang : (user.listenLang || 'en');

        const result = sourceLang === targetLang
          ? { translated: text, engine: 'same-language' }
          : await translateTextServer(text, sourceLang, targetLang);

        let audioBase64 = null;
        if (body.wantAudio) {
          audioBase64 = await synthesizeSarvamTTS(result.translated, targetLang);
        }

        const estUsd = result.engine === 'bmeet-instant-dict' || result.engine === 'same-language'
          ? 0
          : Number(((text.length / 1000) * 0.0005).toFixed(6));
        user.translationUsedChars = (user.translationUsedChars || 0) + text.length;
        store.db.translationUsage.push({
          id: store.generateId('tr'),
          userId: user.id,
          feature: 'btalk-live-call',
          sourceLang,
          targetLang,
          chars: text.length,
          engine: result.engine,
          estimatedUsd: estUsd,
          createdAt: new Date().toISOString()
        });
        store.scheduleSave();

        if (body.callId) {
          const call = store.db.callSessions.find((c) => c.id === body.callId);
          if (call && (call.callerId === user.id || call.calleeIds.includes(user.id))) {
            pushToUsers([call.callerId, ...call.calleeIds], 'call-translation', {
              callId: call.id,
              speakerId: user.id,
              speakerName: user.displayName,
              sourceLang,
              targetLang,
              originalText: text,
              translatedText: result.translated,
              createdAt: new Date().toISOString()
            }, user.id);
          }
        }

        return sendJson(res, 200, {
          ok: true,
          originalText: text,
          translated: result.translated,
          sourceLang,
          targetLang,
          engine: result.engine,
          audioBase64
        });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/calls/history' && req.method === 'GET') {
      const history = store.db.callSessions
        .filter((c) => c.callerId === user.id || (c.calleeIds || []).includes(user.id))
        .slice(-30)
        .reverse()
        .map((c) => serializeCallForViewer(c, user.id));
      return sendJson(res, 200, { ok: true, calls: history });
    }

    // ==================== 7. SCHEDULED BMEET MEETINGS ====================
    if (pathname === '/api/btalk/meetings/scheduled' && req.method === 'GET') {
      const list = store.db.scheduledMeetings
        .filter((m) => m.hostUserId === user.id || m.visibility === 'link')
        .sort((a, b) => new Date(a.scheduledFor).getTime() - new Date(b.scheduledFor).getTime())
        .slice(0, 40);
      return sendJson(res, 200, { ok: true, meetings: list });
    }

    if (pathname === '/api/btalk/meetings/schedule' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim().slice(0, 100);
        const scheduledFor = String(body.scheduledFor || '').trim();
        if (!title || !scheduledFor) {
          return sendJson(res, 400, { error: 'Meeting title and date/time are required.' });
        }
        const roomCode = `BCT-${crypto.randomInt(1000, 9999)}`;
        const mtg = {
          id: store.generateId('mtg'),
          roomCode,
          title,
          hostUserId: user.id,
          hostName: user.displayName,
          scheduledFor,
          waitingRoom: Boolean(body.waitingRoom),
          visibility: 'link',
          createdAt: new Date().toISOString()
        };
        store.db.scheduledMeetings.push(mtg);
        store.saveNow();
        return sendJson(res, 201, { ok: true, meeting: mtg });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/meetings/cancel' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const before = store.db.scheduledMeetings.length;
        store.db.scheduledMeetings = store.db.scheduledMeetings.filter(
          (m) => !(m.id === body.meetingId && m.hostUserId === user.id)
        );
        if (store.db.scheduledMeetings.length !== before) store.saveNow();
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Open or create a direct chat for ANY saved contact (registered BTalk user OR phone-only saved contact)
    if (pathname === '/api/btalk/conversations/saved-direct' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const scId = String(body.savedContactId || '').trim();
        let targetUserId = String(body.targetUserId || '').trim();
        let sc = null;
        if (scId) {
          sc = ensureSavedContactsArray().find((x) => x.id === scId && x.ownerUserId === user.id);
          if (sc) {
            if (!targetUserId && sc.linkedUserId) targetUserId = sc.linkedUserId;
            if (!targetUserId) {
              const matched = findActiveUserForSavedContact(sc, user.id);
              if (matched) targetUserId = matched.id;
            }
          }
        }
        if (targetUserId && targetUserId !== user.id) {
          const target = store.db.users.find((u) => u.id === targetUserId && u.status === 'active');
          if (target) {
            if (isBlocked(user.id, target.id)) {
              return sendJson(res, 403, { error: 'Cannot message this user due to block settings.' });
            }
            const existingRel = getContactRelation(user.id, target.id);
            if (!existingRel) {
              store.db.contacts.push({
                id: store.generateId('cnt'),
                userA: user.id,
                userB: target.id,
                requestedBy: user.id,
                status: 'accepted',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              });
            } else if (existingRel.status !== 'accepted') {
              existingRel.status = 'accepted';
              existingRel.updatedAt = new Date().toISOString();
            }
            const conv = getOrCreateDirectConversation(user.id, target.id);
            store.saveNow();
            return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
          }
        }
        if (!sc) {
          return sendJson(res, 404, { error: 'Contact not found.' });
        }
        let conv = store.db.conversations.find(
          (c) => c.type === 'direct' && c.savedContactId === sc.id && c.memberIds.length === 1 && c.memberIds[0] === user.id
        );
        if (!conv) {
          conv = {
            id: store.generateId('conv'),
            type: 'direct',
            savedContactId: sc.id,
            title: sc.name,
            phone: sc.phone || '',
            memberIds: [user.id],
            adminIds: [user.id],
            createdBy: user.id,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          store.db.conversations.push(conv);
          store.saveNow();
        }
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Disappearing / Self-Destructing Messages Timer per Chat (Off / 30s / 5m / 24h)
    if (pathname === '/api/btalk/conversations/timer' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const sec = [0, 30, 300, 86400].includes(Number(body.disappearSec)) ? Number(body.disappearSec) : 0;
        conv.disappearSec = sec;
        conv.updatedAt = new Date().toISOString();
        store.logAudit(user.id, 'chat.disappear_timer', { conversationId: conv.id, disappearSec: sec });
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, disappearSec: sec });
        return sendJson(res, 200, { ok: true, disappearSec: sec, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Pin / Unpin Important Message in Chat
    if (pathname === '/api/btalk/messages/pin' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        if (!body.messageId || conv.pinnedMessageId === body.messageId) {
          conv.pinnedMessageId = null;
        } else {
          const msg = store.db.messages.find((m) => m.id === body.messageId && m.conversationId === conv.id && !m.deletedAt);
          if (!msg) return sendJson(res, 404, { error: 'Message not found.' });
          conv.pinnedMessageId = msg.id;
        }
        store.saveNow();
        pushToUsers(conv.memberIds, 'conversation-updated', { conversationId: conv.id, pinnedMessageId: conv.pinnedMessageId });
        return sendJson(res, 200, { ok: true, conversation: serializeConversation(conv, user.id) });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // 1-Tap AI Chat Summary in User's Chosen Language
    if (pathname === '/api/btalk/conversations/summarize' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });
        const nowMs = Date.now();
        const lines = store.db.messages
          .filter((m) => m.conversationId === conv.id && !m.deletedAt && m.text && (!m.expiresAt || new Date(m.expiresAt).getTime() > nowMs))
          .slice(-40)
          .map((m) => {
            const s = store.db.users.find((u) => u.id === m.senderId);
            return {
              time: new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              speaker: s?.displayName || 'Participant',
              text: m.text
            };
          });
        const targetLang = SUPPORTED_LANGS.includes(body.targetLang) ? body.targetLang : (user.listenLang || 'en');
        const notes = await generateSmartNotes(lines, targetLang, conv.title || 'BTalk Chat');
        store.logAudit(user.id, 'chat.ai_summary', { conversationId: conv.id, targetLang });
        return sendJson(res, 200, { ok: true, summary: notes });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 8. NOTIFICATIONS, ABUSE REPORTING & COMPLIANCE ====================
    if (pathname === '/api/btalk/notifications' && req.method === 'GET') {
      const items = (store.db.notifications || [])
        .filter((n) => !n.targetUserId || n.targetUserId === user.id)
        .slice(-50)
        .reverse()
        .map((n) => ({
          ...n,
          read: Array.isArray(n.readBy) ? n.readBy.includes(user.id) : false
        }));
      return sendJson(res, 200, { ok: true, notifications: items });
    }

    if (pathname === '/api/btalk/notifications/read' && req.method === 'POST') {
      for (const n of store.db.notifications || []) {
        if (!n.targetUserId || n.targetUserId === user.id) {
          if (!Array.isArray(n.readBy)) n.readBy = [];
          if (!n.readBy.includes(user.id)) n.readBy.push(user.id);
        }
      }
      store.scheduleSave();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/btalk/reports' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const category = String(body.category || 'abuse').slice(0, 40);
        const reason = String(body.reason || '').trim().slice(0, 600);
        if (!reason) return sendJson(res, 400, { error: 'Please describe the issue or complaint.' });

        const report = {
          id: store.generateId('rpt'),
          reporterId: user.id,
          reporterName: user.displayName,
          targetUserId: body.targetUserId || null,
          conversationId: body.conversationId || null,
          messageId: body.messageId || null,
          category,
          reason,
          status: 'open',
          createdAt: new Date().toISOString()
        };
        store.db.reports.push(report);
        store.logAudit(user.id, 'compliance.report_submitted', { reportId: report.id, category });
        store.saveNow();
        return sendJson(res, 201, { ok: true, report });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ==================== 9. ADMIN DASHBOARD (PRIVACY-PRESERVING) ====================
    if (pathname.startsWith('/api/btalk/admin/')) {
      if (user.role !== 'admin') {
        return sendJson(res, 403, { error: 'Administrator access required.' });
      }

      if (pathname === '/api/btalk/admin/overview' && req.method === 'GET') {
        const activeUsers = store.db.users.filter((u) => u.status !== 'deleted');
        const totalTrChars = store.db.translationUsage.reduce((acc, t) => acc + (t.chars || 0), 0);
        const totalEstUsd = store.db.translationUsage.reduce((acc, t) => acc + (t.estimatedUsd || 0), 0);
        const planCounts = { free: 0, plus: 0, business: 0 };
        activeUsers.forEach((u) => {
          const p = u.plan || 'free';
          planCounts[p] = (planCounts[p] || 0) + 1;
        });

        const activeRoomsList = Array.from(rooms.values()).map((r) => ({
          id: r.id,
          participants: r.participants.size,
          waiting: r.waiting.size,
          locked: Boolean(r.locked),
          waitingRoomEnabled: Boolean(r.waitingRoomEnabled),
          createdAt: r.createdAt
        }));

        // Strict privacy boundary: NEVER return private message bodies in Admin overview
        return sendJson(res, 200, {
          ok: true,
          appConfig: store.db.appConfig,
          metrics: {
            registeredUsers: activeUsers.length,
            onlineUsers: userStreams.size,
            activeBMeetRooms: rooms.size,
            totalConversations: store.db.conversations.length,
            totalContactsPairs: store.db.contacts.filter((c) => c.status === 'accepted').length,
            totalBlocks: store.db.blocks.length,
            totalMessagesMetadataOnly: store.db.messages.length,
            totalCallSessions: store.db.callSessions.length,
            scheduledMeetingsCount: store.db.scheduledMeetings.length,
            translationRequests: store.db.translationUsage.length,
            translationCharsTotal: totalTrChars,
            estimatedTranslationUsd: Number(totalEstUsd.toFixed(5)),
            openReports: store.db.reports.filter((r) => r.status === 'open').length,
            planCounts,
            uptimeSec: Math.round(process.uptime())
          },
          activeRoomsList,
          scheduledMeetings: store.db.scheduledMeetings.slice(-20).reverse(),
          notifications: (store.db.notifications || []).slice(-20).reverse(),
          users: activeUsers.map((u) => ({
            id: u.id,
            btalkId: u.btalkId,
            username: u.username,
            displayName: u.displayName,
            role: u.role,
            plan: u.plan || 'free',
            verified: Boolean(u.verified),
            status: u.status,
            online: isUserOnline(u.id),
            contactDiscoveryEnabled: u.contactDiscoveryEnabled !== false,
            assistMode: u.assistMode || 'standard',
            translationUsedChars: u.translationUsedChars || 0,
            translationBonusChars: u.translationBonusChars || 0,
            createdAt: u.createdAt
          })),
          reports: store.db.reports.slice(-40).reverse(),
          auditLogs: store.db.auditLogs.slice(-40).reverse()
        });
      }

      if (pathname === '/api/btalk/admin/config-update' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const cfg = store.db.appConfig;
          if (typeof body.appName === 'string' && body.appName.trim().length >= 2) {
            cfg.appName = body.appName.trim().slice(0, 48);
          }
          if (typeof body.shortName === 'string' && body.shortName.trim().length >= 2) {
            cfg.shortName = body.shortName.trim().slice(0, 24);
          }
          if (typeof body.tagline === 'string') {
            cfg.tagline = body.tagline.trim().slice(0, 140);
          }
          if (body.modules && typeof body.modules === 'object') {
            if (typeof body.modules.bmitEnabled === 'boolean') cfg.modules.bmitEnabled = body.modules.bmitEnabled;
            if (typeof body.modules.bitkEnabled === 'boolean') cfg.modules.bitkEnabled = body.modules.bitkEnabled;
            if (typeof body.modules.contactsEnabled === 'boolean') cfg.modules.contactsEnabled = body.modules.contactsEnabled;
            if (typeof body.modules.liveTranslationEnabled === 'boolean') cfg.modules.liveTranslationEnabled = body.modules.liveTranslationEnabled;
          }
          if (body.bottomNavLabels && typeof body.bottomNavLabels === 'object') {
            for (const k of ['bmit', 'bitk', 'contacts', 'notifications', 'profile']) {
              if (typeof body.bottomNavLabels[k] === 'string' && body.bottomNavLabels[k].trim()) {
                cfg.bottomNavLabels[k] = body.bottomNavLabels[k].trim().slice(0, 16);
              }
            }
          }
          if (body.pwa && typeof body.pwa === 'object') {
            if (typeof body.pwa.version === 'string' && body.pwa.version.trim()) {
              cfg.pwa.version = body.pwa.version.trim().slice(0, 20);
            }
            if (typeof body.pwa.autoUpdatePrompt === 'boolean') {
              cfg.pwa.autoUpdatePrompt = body.pwa.autoUpdatePrompt;
            }
          }
          if (body.security && typeof body.security === 'object') {
            if (typeof body.security.requireDpdpConsent === 'boolean') cfg.security.requireDpdpConsent = body.security.requireDpdpConsent;
            if (typeof body.security.allowGuestMeetings === 'boolean') cfg.security.allowGuestMeetings = body.security.allowGuestMeetings;
            if (typeof body.security.allowContactDiscoveryByDefault === 'boolean') {
              cfg.security.allowContactDiscoveryByDefault = body.security.allowContactDiscoveryByDefault;
            }
          }
          cfg.updatedAt = new Date().toISOString();
          store.logAudit(user.id, 'admin.config_updated', {
            appName: cfg.appName,
            version: cfg.pwa.version,
            modules: cfg.modules
          });
          store.saveNow();

          // Notify online clients of config/version update
          for (const uid of userStreams.keys()) {
            pushToUser(uid, 'app-config-updated', { config: cfg });
          }
          return sendJson(res, 200, { ok: true, config: cfg });
        } catch (e) {
          return sendJson(res, 400, { error: e.message });
        }
      }

      if (pathname === '/api/btalk/admin/notify-broadcast' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const title = String(body.title || 'B2B B2M Update').trim().slice(0, 80);
          const message = String(body.message || '').trim().slice(0, 300);
          if (!message) return sendJson(res, 400, { error: 'Notification message is required.' });
          const note = {
            id: store.generateId('ntf'),
            title,
            message,
            category: String(body.category || 'system').slice(0, 24),
            targetUserId: body.targetUserId || null,
            createdBy: user.displayName,
            readBy: [],
            createdAt: new Date().toISOString()
          };
          if (!Array.isArray(store.db.notifications)) store.db.notifications = [];
          store.db.notifications.push(note);
          if (store.db.notifications.length > 200) store.db.notifications.shift();
          store.logAudit(user.id, 'admin.notification_sent', { title, targetUserId: note.targetUserId });
          store.saveNow();

          if (note.targetUserId) {
            pushToUser(note.targetUserId, 'system-notification', note);
          } else {
            for (const uid of userStreams.keys()) {
              pushToUser(uid, 'system-notification', note);
            }
          }
          return sendJson(res, 201, { ok: true, notification: note });
        } catch (e) {
          return sendJson(res, 400, { error: e.message });
        }
      }

      if (pathname === '/api/btalk/admin/user-update' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const target = store.db.users.find((u) => u.id === body.targetUserId && u.status !== 'deleted');
          if (!target) return sendJson(res, 404, { error: 'User not found.' });
          if (typeof body.verified === 'boolean') target.verified = body.verified;
          if (['free', 'plus', 'business'].includes(body.plan)) target.plan = body.plan;
          if (['user', 'admin'].includes(body.role) && target.id !== user.id) target.role = body.role;
          if (typeof body.addBonusChars === 'number' && Number.isFinite(body.addBonusChars)) {
            target.translationBonusChars = Math.max(0, (target.translationBonusChars || 0) + Math.round(body.addBonusChars));
          }
          if (['active', 'suspended'].includes(body.status) && target.id !== user.id) {
            target.status = body.status;
          }
          store.logAudit(user.id, 'admin.user_updated', { targetId: target.id, role: target.role, plan: target.plan, verified: target.verified, status: target.status });
          store.saveNow();
          return sendJson(res, 200, { ok: true });
        } catch (e) {
          return sendJson(res, 400, { error: e.message });
        }
      }

      if (pathname === '/api/btalk/admin/report-update' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const rpt = store.db.reports.find((r) => r.id === body.reportId);
          if (!rpt) return sendJson(res, 404, { error: 'Report not found.' });
          if (['open', 'reviewed', 'resolved'].includes(body.status)) {
            rpt.status = body.status;
            rpt.updatedAt = new Date().toISOString();
          }
          store.logAudit(user.id, 'admin.report_updated', { reportId: rpt.id, status: rpt.status });
          store.saveNow();
          return sendJson(res, 200, { ok: true, report: rpt });
        } catch (e) {
          return sendJson(res, 400, { error: e.message });
        }
      }
    }

    return sendJson(res, 404, { error: 'BTalk API route not found.' });
  }

  function shutdown() {
    store.flushSync();
    for (const set of userStreams.values()) {
      for (const res of set) {
        try { res.end(); } catch (_) {}
      }
    }
    userStreams.clear();
  }

  return {
    handleRequest,
    shutdown,
    store
  };
}

module.exports = { createBTalkModule };
