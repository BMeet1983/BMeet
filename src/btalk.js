/**
 * Bimi Connect — BTalk + Unified Identity + Chat-to-Meet + Smart Notes + Compliance Backend
 * Bright Career Technology Private Limited (BCT)
 *
 * Modular backend attached to server.js with zero external npm dependencies.
 * Preserves 100% of existing BMeet WebRTC room functionality.
 */

const crypto = require('crypto');
const { UnifiedStore, PLAN_QUOTAS } = require('./store');

const SUPPORTED_LANGS = ['bn', 'en', 'hi', 'te', 'ta', 'mr'];
const MAX_ATTACHMENT_BYTES = 1.4 * 1024 * 1024; // ~1.4 MB base64 cap for voice notes / images / docs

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
    store.saveNow();
  }
  ensureDemoTestAccounts();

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

  function getBearerToken(req, parsed) {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    const qsToken = parsed.searchParams.get('token');
    return qsToken ? String(qsToken).trim() : '';
  }

  function getAuthUser(req, parsed) {
    const token = getBearerToken(req, parsed);
    if (!token) return null;
    const now = Date.now();
    const session = store.db.sessions.find((s) => s.token === token && s.expiresAt > now);
    if (!session) return null;
    const user = store.db.users.find((u) => u.id === session.userId && u.status !== 'deleted');
    if (!user || user.status === 'suspended') return null;
    return { user, session };
  }

  function sanitizePublicUser(u, viewerId = null) {
    if (!u) return null;
    const isSelf = viewerId && u.id === viewerId;
    const showPhone = isSelf || Boolean(u.phoneVisible);
    return {
      id: u.id,
      btalkId: u.btalkId,
      username: u.username,
      displayName: u.displayName,
      countryCode: showPhone ? u.countryCode : null,
      phone: showPhone ? u.phone : null,
      phoneVisible: Boolean(u.phoneVisible),
      contactDiscoveryEnabled: u.contactDiscoveryEnabled !== false,
      email: isSelf ? (u.email || '') : null,
      bio: u.bio || '',
      speakLang: u.speakLang || 'bn',
      listenLang: u.listenLang || 'en',
      verified: Boolean(u.verified),
      role: u.role || 'user',
      plan: u.plan || 'free',
      online: isUserOnline(u.id),
      lastSeenAt: u.lastSeenAt,
      ...(isSelf ? {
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

    const other = conv.type === 'direct' ? members.find((m) => m.id !== viewerId) || members[0] : null;
    const msgs = store.db.messages.filter((m) => m.conversationId === conv.id);
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    const unreadCount = msgs.filter(
      (m) => m.senderId !== viewerId && !m.deletedAt && !(m.readBy || []).includes(viewerId)
    ).length;

    return {
      id: conv.id,
      type: conv.type,
      title: conv.type === 'group' ? conv.title : (other?.displayName || 'BTalk Chat'),
      subtitle: conv.type === 'group'
        ? `${members.length} members`
        : (other ? `${other.btalkId}${other.username ? ' • @' + other.username : ''}` : ''),
      otherUser: other,
      members,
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
      lang: m.lang || 'bn',
      attachment: m.deletedAt ? null : (m.attachment || null),
      meetMeta: m.deletedAt ? null : (m.meetMeta || null),
      replyToId: m.replyToId || null,
      replyPreview,
      forwardedFrom: m.forwardedFrom || null,
      editedAt: m.editedAt || null,
      deletedAt: m.deletedAt || null,
      readBy: m.readBy || [],
      createdAt: m.createdAt
    };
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
          contactDiscoveryEnabled: body.contactDiscoveryEnabled !== false,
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
        const token = crypto.randomBytes(32).toString('hex');
        store.db.sessions.push({
          token,
          userId: user.id,
          createdAt: Date.now(),
          expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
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
      store.logAudit(user.id, 'user.logout', {});
      store.saveNow();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/btalk/me' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        user: sanitizePublicUser(user, user.id),
        plans: PLAN_QUOTAS
      });
    }

    if (pathname === '/api/btalk/me/update' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (typeof body.displayName === 'string' && body.displayName.trim().length >= 2) {
          user.displayName = body.displayName.trim().slice(0, 60);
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
        if (typeof body.email === 'string') user.email = body.email.trim().slice(0, 100);
        if (typeof body.phoneVisible === 'boolean') user.phoneVisible = body.phoneVisible;
        if (typeof body.contactDiscoveryEnabled === 'boolean') user.contactDiscoveryEnabled = body.contactDiscoveryEnabled;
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
          phoneVisible: user.phoneVisible
        });
        store.saveNow();
        return sendJson(res, 200, { ok: true, user: sanitizePublicUser(user, user.id) });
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

      if (!userStreams.has(user.id)) userStreams.set(user.id, new Set());
      const wasOffline = userStreams.get(user.id).size === 0;
      userStreams.get(user.id).add(res);
      user.lastSeenAt = new Date().toISOString();

      try {
        res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id, btalkId: user.btalkId, time: Date.now() })}\n\n`);
      } catch (_) {}

      if (wasOffline) broadcastPresence(user.id, true);

      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch (_) {}
      }, 15000);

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

    // ==================== 3. CONTACTS, SEARCH, BLOCK & INVITATIONS ====================
    if (pathname === '/api/btalk/users/search' && req.method === 'GET') {
      const q = String(parsed.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { ok: true, results: [] });

      const qLower = q.toLowerCase().replace(/^@/, '');
      const qUpper = q.toUpperCase();
      const qDigits = q.replace(/[^0-9]/g, '');

      const matches = store.db.users
        .filter((u) => {
          if (u.id === user.id || u.status !== 'active') return false;
          if (isBlockedBetween(user.id, u.id)) return false;
          if (u.btalkId === qUpper || u.btalkId.includes(qUpper)) return true;
          if (u.username && u.username.includes(qLower)) return true;
          if (u.displayName.toLowerCase().includes(qLower)) return true;
          if (u.phoneVisible && qDigits.length >= 6 && u.phone.includes(qDigits)) return true;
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

      return sendJson(res, 200, { ok: true, accepted, incoming, outgoing, blocked });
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

    // Privacy-Safe Phone Contact Matching (Permission-Gated, Indian +91 & International Normalization, Zero Persistent Contact Storage, Zero Phone Logging)
    if (pathname === '/api/btalk/contacts/sync' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!body.permissionGranted) {
          return sendJson(res, 403, { error: 'Explicit user contact permission is required before matching.' });
        }
        const rawEntries = Array.isArray(body.contacts) ? body.contacts.slice(0, 300) : [];

        // Normalize phone numbers consistently (strips spaces/dashes/formatting & handles +91 / 0091 / 0-prefix)
        const normalizeForMatch = (raw, defaultCc = '+91') => {
          const cleaned = String(raw || '').replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '').trim();
          let digits = cleaned.replace(/[^0-9]/g, '');
          if (digits.startsWith('00') && digits.length > 10) digits = digits.slice(2);
          if (digits.length < 7) return { keys: [], normalizedDisplay: cleaned };

          const keys = new Set();
          keys.add(digits);

          // Indian +91 normalization (10-digit, 0 + 10-digit, 91 + 10-digit)
          if (digits.length === 10) {
            keys.add(digits);
            keys.add(`91${digits}`);
          } else if (digits.length === 11 && digits.startsWith('0')) {
            const ten = digits.slice(1);
            keys.add(ten);
            keys.add(`91${ten}`);
          } else if (digits.length === 12 && digits.startsWith('91')) {
            const ten = digits.slice(2);
            keys.add(ten);
            keys.add(digits);
          } else if (digits.length > 10) {
            keys.add(digits.slice(-10));
          }

          const ccDigits = String(defaultCc || '').replace(/[^0-9]/g, '');
          if (ccDigits && digits.length === 10) {
            keys.add(`${ccDigits}${digits}`);
          }

          return { keys: Array.from(keys), normalizedDisplay: cleaned };
        };

        // Build transient in-memory lookup of active discoverable users (never exposes full database)
        const discoverableByKey = new Map();
        for (const u of store.db.users) {
          if (u.id === user.id || u.status !== 'active') continue;
          if (u.contactDiscoveryEnabled === false) continue;
          if (isBlockedBetween(user.id, u.id)) continue;
          const uFull = `${u.countryCode || ''}${u.phone || ''}`;
          const { keys } = normalizeForMatch(uFull || u.phone, u.countryCode || '+91');
          for (const k of keys) discoverableByKey.set(k, u);
        }

        const matchedMap = new Map();
        const notOnBimi = [];
        const seenMissing = new Set();

        for (const item of rawEntries) {
          const label = String(item?.name || '').normalize('NFC').trim().slice(0, 80) || 'Phone Contact';
          const rawPhone = String(item?.phone || '').trim().slice(0, 32);
          const { keys } = normalizeForMatch(rawPhone);
          if (!keys.length) continue;

          let hit = null;
          for (const k of keys) {
            if (discoverableByKey.has(k)) {
              hit = discoverableByKey.get(k);
              break;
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
            const primaryKey = keys[0];
            if (!seenMissing.has(primaryKey)) {
              seenMissing.add(primaryKey);
              notOnBimi.push({ name: label, phone: rawPhone });
            }
          }
        }

        // Privacy protection: log ONLY aggregate counts — never log phone numbers or contact names!
        store.logAudit(user.id, 'contacts.sync_match', {
          checkedCount: rawEntries.length,
          matchedCount: matchedMap.size
        });

        return sendJson(res, 200, {
          ok: true,
          onBimi: Array.from(matchedMap.values()),
          notOnBimi: notOnBimi.slice(0, 150)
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

      const msgs = store.db.messages
        .filter((m) => m.conversationId === conv.id)
        .slice(-150)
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
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });

        if (conv.type === 'direct') {
          const otherId = conv.memberIds.find((id) => id !== user.id);
          if (otherId && isBlockedBetween(user.id, otherId)) {
            return sendJson(res, 403, { error: 'You cannot send messages in this conversation.' });
          }
        }

        const kind = ['text', 'voice', 'image', 'file', 'meet-invite'].includes(body.kind) ? body.kind : 'text';
        const text = String(body.text || '').trim().slice(0, 2000);
        let attachment = null;
        if (body.attachment && typeof body.attachment === 'object') {
          const dataUrl = String(body.attachment.dataUrl || '');
          if (dataUrl.length > MAX_ATTACHMENT_BYTES) {
            return sendJson(res, 413, { error: 'Attachment exceeds 1 MB limit.' });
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

        const msg = {
          id: store.generateId('msg'),
          conversationId: conv.id,
          senderId: user.id,
          kind,
          text,
          lang: SUPPORTED_LANGS.includes(body.lang) ? body.lang : (user.speakLang || 'bn'),
          attachment,
          meetMeta: body.meetMeta || null,
          replyToId: body.replyToId || null,
          forwardedFrom: body.forwardedFrom ? String(body.forwardedFrom).slice(0, 60) : null,
          editedAt: null,
          deletedAt: null,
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
        const msg = store.db.messages.find((m) => m.id === body.messageId && m.senderId === user.id);
        if (!msg) return sendJson(res, 404, { error: 'Message not found.' });

        msg.deletedAt = new Date().toISOString();
        msg.text = '';
        msg.attachment = null;
        store.saveNow();

        const conv = store.db.conversations.find((c) => c.id === msg.conversationId);
        const serialized = serializeMessage(msg);
        if (conv) pushToUsers(conv.memberIds, 'message-updated', { conversationId: conv.id, message: serialized });
        return sendJson(res, 200, { ok: true, message: serialized });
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
          engine: result.engine,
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

    // ==================== 6. CALLING & ONE-TAP CHAT-TO-MEET ====================
    if (pathname === '/api/btalk/calls/start' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const conv = store.db.conversations.find((c) => c.id === body.conversationId && c.memberIds.includes(user.id));
        if (!conv) return sendJson(res, 404, { error: 'Conversation not found.' });

        const mode = ['voice', 'video', 'group-meet', 'text-voice'].includes(body.mode) ? body.mode : 'voice';
        const roomCode = `BCT-TALK-${crypto.randomInt(1000, 9999)}`;
        const calleeIds = conv.memberIds.filter((id) => id !== user.id);

        const call = {
          id: store.generateId('call'),
          conversationId: conv.id,
          callerId: user.id,
          callerName: user.displayName,
          calleeIds,
          mode,
          roomCode,
          status: 'ringing',
          startedAt: new Date().toISOString(),
          endedAt: null
        };
        store.db.callSessions.push(call);

        // Post interactive Chat-to-Meet card in conversation so participants can join or upgrade smoothly
        const labelMap = {
          voice: 'Started a BTalk Voice Call',
          video: 'Started a BTalk Video Call',
          'text-voice': 'Started a Text-to-Voice Assist Call (Live Captions + Speech)',
          'group-meet': 'Upgraded chat to a BMeet Group Meeting'
        };
        const msg = {
          id: store.generateId('msg'),
          conversationId: conv.id,
          senderId: user.id,
          kind: 'meet-invite',
          text: `${labelMap[mode]} (Room ${roomCode})`,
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
          call,
          conversationTitle: conv.type === 'group' ? conv.title : user.displayName,
          caller: sanitizePublicUser(user)
        });

        return sendJson(res, 201, { ok: true, call, message: serializeMessage(msg) });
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

        const action = String(body.action || '');
        if (action === 'accept') call.status = 'active';
        else if (action === 'decline') {
          call.status = 'declined';
          call.endedAt = new Date().toISOString();
        } else if (action === 'end') {
          call.status = 'ended';
          call.endedAt = new Date().toISOString();
        } else if (action === 'upgrade' && ['video', 'group-meet'].includes(body.mode)) {
          call.mode = body.mode;
          call.status = 'active';
        }
        store.saveNow();

        pushToUsers([call.callerId, ...call.calleeIds], 'call-updated', {
          call,
          byUserId: user.id,
          byName: user.displayName,
          action
        }, user.id);

        return sendJson(res, 200, { ok: true, call });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (pathname === '/api/btalk/calls/history' && req.method === 'GET') {
      const history = store.db.callSessions
        .filter((c) => c.callerId === user.id || c.calleeIds.includes(user.id))
        .slice(-30)
        .reverse();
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
    store.saveNow();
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
