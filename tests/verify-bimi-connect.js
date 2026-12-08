/**
 * Automated End-to-End Verification Suite for Bimi Connect (BMeet + BTalk)
 * Verifies zero regression on existing BMeet + full functionality of BTalk, Language Bridge,
 * Chat-to-Meet, Smart Notes, DPDP Compliance, and Privacy-Preserving Admin Dashboard.
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DB = path.join(os.tmpdir(), `bimi-test-${Date.now()}.json`);

function req(method, urlPath, body = null, token = null, extraHeaders = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = Object.assign({}, extraHeaders || {});
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const r = http.request(`${BASE}${urlPath}`, { method, headers }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function waitForServer(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await req('GET', '/health');
      if (r.status === 200) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not start in time');
}

async function run() {
  const child = spawn(process.execPath, ['server.js', String(PORT)], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), BIMI_DATA_FILE: TMP_DB, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForServer();

    // 1. Existing BMeet Regression Checks
    const health = await req('GET', '/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json.ok, true);
    assert.strictEqual(health.json.btalkEnabled, true);

    const ice = await req('GET', '/api/ice-config');
    assert.strictEqual(ice.status, 200);
    assert.ok(Array.isArray(ice.json.iceServers) && ice.json.iceServers.length > 0);

    const homeHtml = await req('GET', '/');
    assert.strictEqual(homeHtml.status, 200);
    assert.ok(!homeHtml.raw.includes('navTabBMeet') && homeHtml.raw.includes('navTabBTalk') && homeHtml.raw.includes('topProfileBtn'));
    assert.ok(homeHtml.raw.includes('btalk-clean.css') && homeHtml.raw.includes('incAcceptAudioBtn') && homeHtml.raw.includes('incAcceptVideoBtn'));

    const roomSpa = await req('GET', '/room/BCT-2026');
    assert.strictEqual(roomSpa.status, 200);
    assert.ok(roomSpa.raw.includes('BTalk'));

    const logoRes = await req('GET', '/bimi-btalk-logo.jpg');
    assert.strictEqual(logoRes.status, 200);
    assert.ok((logoRes.headers['content-type'] || '').includes('image/jpeg'));

    const trDict = await req('POST', '/api/translate', {
      text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।',
      source: 'bn',
      target: 'en'
    });
    assert.strictEqual(trDict.status, 200);
    assert.ok(trDict.json.translated.includes('Bright Career Technology'));

    const csvRes = await req('GET', '/api/room/attendance?room=BCT-2026');
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.raw.startsWith('Name,Role,'));

    console.log('PASS [1/7] Existing BMeet routes, SPA, logo & Voice AI preserved');

    // 2. Unified Auth & Phone Privacy
    const reg1 = await req('POST', '/api/btalk/auth/register', {
      displayName: 'Shyam Das',
      countryCode: '+91',
      phone: '9876543210',
      username: 'shyam_bct',
      pin: '1234',
      speakLang: 'bn',
      listenLang: 'en',
      phoneVisible: false,
      dpdpConsent: true
    });
    assert.strictEqual(reg1.status, 201);
    assert.strictEqual(reg1.json.user.role, 'admin');
    assert.ok(reg1.json.user.btalkId.startsWith('BT-'));
    const tok1 = reg1.json.token;

    const reg2 = await req('POST', '/api/btalk/auth/register', {
      displayName: 'Ram Sen',
      countryCode: '+91',
      phone: '9123456789',
      username: 'ram_client',
      pin: '5678',
      speakLang: 'en',
      listenLang: 'bn',
      phoneVisible: false,
      dpdpConsent: true
    });
    assert.strictEqual(reg2.status, 201);
    assert.strictEqual(reg2.json.user.role, 'user');
    const tok2 = reg2.json.token;

    // Login check via BTalk ID
    const login2 = await req('POST', '/api/btalk/auth/login', {
      identifier: reg2.json.user.btalkId,
      pin: '5678'
    });
    assert.strictEqual(login2.status, 200);

    // Search check (phoneVisible=false means phone is NOT leaked to others)
    const searchRes = await req('GET', `/api/btalk/users/search?q=${encodeURIComponent('ram_client')}`, null, tok1);
    assert.strictEqual(searchRes.status, 200);
    assert.strictEqual(searchRes.json.results.length, 1);
    assert.strictEqual(searchRes.json.results[0].phone, null);

    console.log('PASS [2/7] Unified Registration, Login, BTalk ID & Phone Privacy');

    // 3. Contacts, Invites & Group Conversations
    const reqCnt = await req('POST', '/api/btalk/contacts/request', { targetUserId: reg2.json.user.id }, tok1);
    assert.strictEqual(reqCnt.status, 200);
    assert.strictEqual(reqCnt.json.status, 'pending');

    const accCnt = await req('POST', '/api/btalk/contacts/respond', {
      contactId: reqCnt.json.contactId,
      action: 'accept'
    }, tok2);
    assert.strictEqual(accCnt.status, 200);
    assert.strictEqual(accCnt.json.status, 'accepted');
    const directConvId = accCnt.json.conversationId;
    assert.ok(directConvId);

    const grp = await req('POST', '/api/btalk/conversations/group', {
      title: 'Kolkata Product Team',
      memberIds: [reg2.json.user.id]
    }, tok1);
    assert.strictEqual(grp.status, 201);

    const inv = await req('POST', '/api/btalk/invites/create', {
      type: 'meeting',
      expiresHours: 24,
      maxUses: 5
    }, tok1);
    assert.strictEqual(inv.status, 201);
    const invResolved = await req('GET', `/api/btalk/invites/resolve?token=${encodeURIComponent(inv.json.invite.token)}`);
    assert.strictEqual(invResolved.status, 200);
    assert.strictEqual(invResolved.json.invite.type, 'meeting');

    console.log('PASS [3/7] Contact Requests, Groups & Expiring Invite Links');

    // 4. Messaging (Send, Reply, Edit, Read, Delete)
    const m1 = await req('POST', '/api/btalk/messages/send', {
      conversationId: directConvId,
      kind: 'text',
      text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।',
      lang: 'bn'
    }, tok1);
    assert.strictEqual(m1.status, 201);
    const msgId = m1.json.message.id;

    const mEdit = await req('POST', '/api/btalk/messages/edit', {
      messageId: msgId,
      text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।'
    }, tok1);
    assert.strictEqual(mEdit.status, 200);
    assert.ok(mEdit.json.message.editedAt);

    const mReply = await req('POST', '/api/btalk/messages/send', {
      conversationId: directConvId,
      kind: 'text',
      text: 'PRIVATE_SECRET_TEST_BODY_DO_NOT_LEAK_TO_ADMIN',
      lang: 'en',
      replyToId: msgId
    }, tok2);
    assert.strictEqual(mReply.status, 201);
    assert.strictEqual(mReply.json.message.replyPreview.id, msgId);

    const readRes = await req('POST', '/api/btalk/messages/read', { conversationId: directConvId }, tok2);
    assert.strictEqual(readRes.status, 200);

    const delRes = await req('POST', '/api/btalk/messages/delete', { messageId: msgId }, tok1);
    assert.strictEqual(delRes.status, 200);
    assert.ok(delRes.json.message.deletedAt);

    console.log('PASS [4/7] Real-time Messaging (Send, Edit, Reply, Read Receipts, Delete)');

    // 5. Bimi Language Bridge (Consent Gate + Metering)
    const trBlocked = await req('POST', '/api/btalk/translate', {
      text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।',
      source: 'bn',
      target: 'en'
    }, tok2);
    assert.strictEqual(trBlocked.status, 403);
    assert.strictEqual(trBlocked.json.consentRequired, true);

    const trOk = await req('POST', '/api/btalk/translate', {
      text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।',
      source: 'bn',
      target: 'en',
      grantConsent: true
    }, tok2);
    assert.strictEqual(trOk.status, 200);
    assert.ok(trOk.json.translated.includes('Bright Career Technology'));
    assert.ok(trOk.json.usage.usedChars > 0);

    console.log('PASS [5/7] Bimi Language Bridge Consent Gate & Usage Metering');

    // 6. One-Tap Chat-to-Meet, Scheduled Meetings & Smart Notes
    const callStart = await req('POST', '/api/btalk/calls/start', {
      conversationId: directConvId,
      mode: 'voice'
    }, tok1);
    assert.strictEqual(callStart.status, 201);
    assert.ok(callStart.json.call.roomCode.startsWith('BCT-TALK-'));
    assert.strictEqual(callStart.json.message.kind, 'meet-invite');

    const callUpgrade = await req('POST', '/api/btalk/calls/respond', {
      callId: callStart.json.call.id,
      action: 'upgrade',
      mode: 'group-meet'
    }, tok2);
    assert.strictEqual(callUpgrade.status, 200);
    assert.strictEqual(callUpgrade.json.call.mode, 'group-meet');

    const sched = await req('POST', '/api/btalk/meetings/schedule', {
      title: 'Q4 Strategy Review',
      scheduledFor: new Date(Date.now() + 7200 * 1000).toISOString(),
      waitingRoom: true
    }, tok1);
    assert.strictEqual(sched.status, 201);

    const snBlocked = await req('POST', '/api/btalk/smart-notes/generate', {
      lines: [{ speaker: 'Shyam', text: 'Agreed to launch next week.' }],
      targetLang: 'en',
      consentConfirmed: false
    }, tok1);
    assert.strictEqual(snBlocked.status, 403);

    const snOk = await req('POST', '/api/btalk/smart-notes/generate', {
      roomCode: 'BCT-2026',
      lines: [
        { time: '10:01', speaker: 'Shyam', text: 'Agreed! Let us finalize the launch timeline and prepare the report.' }
      ],
      targetLang: 'en',
      consentConfirmed: true
    }, tok1);
    assert.strictEqual(snOk.status, 200);
    assert.ok(snOk.json.smartNotes.decisions.length >= 1);

    console.log('PASS [6/7] Chat-to-Meet Escalation, Scheduled Meetings & Smart Notes');

    // 7. Compliance, Privacy-Preserving Admin & DPDP Erasure
    const rpt = await req('POST', '/api/btalk/reports', {
      category: 'grievance',
      reason: 'Testing grievance logging'
    }, tok2);
    assert.strictEqual(rpt.status, 201);

    const nonAdminDenied = await req('GET', '/api/btalk/admin/overview', null, tok2);
    assert.strictEqual(nonAdminDenied.status, 403);

    const adminOverview = await req('GET', '/api/btalk/admin/overview', null, tok1);
    assert.strictEqual(adminOverview.status, 200);
    assert.strictEqual(adminOverview.json.metrics.registeredUsers, 2);
    assert.strictEqual(adminOverview.raw.includes('PRIVATE_SECRET_TEST_BODY_DO_NOT_LEAK_TO_ADMIN'), false);

    const expRes = await req('GET', `/api/btalk/me/export?token=${encodeURIComponent(tok2)}`);
    assert.strictEqual(expRes.status, 200);
    assert.strictEqual(expRes.json.profile.btalkId, reg2.json.user.btalkId);

    const delAcct = await req('POST', '/api/btalk/me/delete', {}, tok2);
    assert.strictEqual(delAcct.status, 200);

    const afterDel = await req('GET', '/api/btalk/me', null, tok2);
    assert.strictEqual(afterDel.status, 401);

    console.log('PASS [7/8] DPDP Export/Deletion, Reporting & Privacy-Preserving Admin');

    // 8. Assistive Calling E2E (2 Live SSE Peers: Blind Voice-First Peer <-> Non-Speaking Text-Captions Peer + Call Translation)
    const profAssist = await req('POST', '/api/btalk/me/update', { assistMode: 'voice-assist' }, tok1);
    assert.strictEqual(profAssist.status, 200);
    assert.strictEqual(profAssist.json.user.assistMode, 'voice-assist');

    const textVoiceCall = await req('POST', '/api/btalk/calls/start', {
      conversationId: directConvId,
      mode: 'text-voice'
    }, tok1);
    assert.strictEqual(textVoiceCall.status, 201);
    assert.strictEqual(textVoiceCall.json.call.mode, 'text-voice');

    const openSse = (qs) => new Promise((resolve, reject) => {
      const events = [];
      let buf = '';
      const r = http.get(`${BASE}/api/room/stream?${qs}`, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buf += chunk;
          const parts = buf.split('\n\n');
          buf = parts.pop();
          for (const block of parts) {
            const evMatch = block.match(/^event:\s*(.+)$/m);
            const dataMatch = block.match(/^data:\s*(.+)$/m);
            if (evMatch && dataMatch) {
              try {
                events.push({ event: evMatch[1].trim(), data: JSON.parse(dataMatch[1].trim()) });
              } catch (_) {}
            }
          }
        });
        resolve({ req: r, res, events });
      });
      r.on('error', reject);
    });

    const waitForEvent = async (events, eventName, timeoutMs = 4000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = events.find((e) => e.event === eventName);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 80));
      }
      throw new Error(`Timed out waiting for SSE event: ${eventName}`);
    };

    const peerBlind = await openSse('room=BCT-ASSIST&peerId=p_blind&name=BlindUser&speakLang=bn&listenLang=bn&assistMode=voice-assist');
    const peerNonSpeaking = await openSse('room=BCT-ASSIST&peerId=p_text&name=TextUser&speakLang=en&listenLang=en&assistMode=text-assist');

    try {
      const joinedText = await waitForEvent(peerNonSpeaking.events, 'room-joined');
      assert.strictEqual(joinedText.data.self.assistMode, 'text-assist');
      assert.ok(joinedText.data.participants.some((p) => p.id === 'p_blind' && p.assistMode === 'voice-assist'));

      // Blind/Speaking user speaks by mouth -> Non-speaking user immediately gets live word-by-word writing!
      await req('POST', '/api/room/event', {
        room: 'BCT-ASSIST',
        peerId: 'p_blind',
        type: 'voice-interim',
        lang: 'bn',
        text: 'সবাইকে নমস্কার'
      });
      const interimEv = await waitForEvent(peerNonSpeaking.events, 'voice-interim');
      assert.strictEqual(interimEv.data.text, 'সবাইকে নমস্কার');

      // Final spoken sentence translates Bengali -> English live for Text/Captions peer
      await req('POST', '/api/room/event', {
        room: 'BCT-ASSIST',
        peerId: 'p_blind',
        type: 'voice-speech',
        lang: 'bn',
        inputMode: 'spoken',
        text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।'
      });
      const speechForText = await waitForEvent(peerNonSpeaking.events, 'voice-speech');
      assert.strictEqual(speechForText.data.inputMode, 'spoken');
      assert.ok(speechForText.data.translations.en.includes('Bright Career Technology'));

      // Non-speaking user types reply in English -> Blind user receives translated Bengali voice payload!
      peerBlind.events.length = 0;
      await req('POST', '/api/room/event', {
        room: 'BCT-ASSIST',
        peerId: 'p_text',
        type: 'voice-speech',
        lang: 'en',
        inputMode: 'typed',
        text: "Yes! I can hear you crystal clear in English. Let's review our Q3 sales targets."
      });
      const typedForBlind = await waitForEvent(peerBlind.events, 'voice-speech');
      assert.strictEqual(typedForBlind.data.inputMode, 'typed');
      assert.ok(typedForBlind.data.translations.bn.includes('হ্যাঁ! আমি ইংরেজিতে'));
    } finally {
      peerBlind.req.destroy();
      peerNonSpeaking.req.destroy();
    }

    console.log('PASS [8/9] Assistive Calling: Live Interim Captions + Type-to-Voice + Blind Voice-First Translation');

    // 9. WhatsApp-Style Automatic Phone Contact Sync, Privacy Discovery, Single Login & Top Side-by-Side Nav
    assert.ok(homeHtml.raw.includes('navTabContacts') && homeHtml.raw.includes('grSignedInBadge') && homeHtml.raw.includes('topInstallAppBtn') && homeHtml.raw.includes('syncContactsModal'));

    const reg3 = await req('POST', '/api/btalk/auth/register', {
      displayName: 'Anita Roy',
      countryCode: '+91',
      phone: '9988776655',
      pin: '4321',
      dpdpConsent: true
    });
    assert.strictEqual(reg3.status, 201);
    const tok3 = reg3.json.token;

    // Permission gate check
    const syncNoPerm = await req('POST', '/api/btalk/contacts/sync', {
      permissionGranted: false,
      contacts: [{ name: 'Anita', phone: '+91 99887-76655' }]
    }, tok1);
    assert.strictEqual(syncNoPerm.status, 403);

    // Automatic matching check with Indian +91, 0-prefix, spaces/dashes normalization
    const syncOk = await req('POST', '/api/btalk/contacts/sync', {
      permissionGranted: true,
      contacts: [
        { name: 'Anita Mobile', phone: '+91 99887-76655' },
        { name: 'Anita Zero Prefix', phone: '09988776655' },
        { name: 'অমর বন্ধু', phone: '+91 70000 11111' }
      ]
    }, tok1);
    assert.strictEqual(syncOk.status, 200);
    assert.strictEqual(syncOk.json.onBimi.length, 1);
    assert.strictEqual(syncOk.json.onBimi[0].user.id, reg3.json.user.id);
    assert.strictEqual(syncOk.json.notOnBimi.length, 1);
    assert.strictEqual(syncOk.json.notOnBimi[0].name, 'অমর বন্ধু');

    // Privacy check: backend audit logs must NEVER store raw phone numbers from contact sync
    const dbDump = fs.readFileSync(TMP_DB, 'utf8');
    assert.strictEqual(dbDump.includes('70000 11111'), false, 'Imported contact phone must never be stored in DB or audit logs');

    // 1-Tap Instant Connect from matched contact (no manual ID sharing!)
    const instantConn = await req('POST', '/api/btalk/contacts/connect-matched', {
      targetUserId: reg3.json.user.id
    }, tok1);
    assert.strictEqual(instantConn.status, 200);
    assert.ok(instantConn.json.conversationId);

    // Contact Discovery privacy opt-out check
    const optOut = await req('POST', '/api/btalk/me/update', { contactDiscoveryEnabled: false }, tok3);
    assert.strictEqual(optOut.status, 200);
    const syncAfterOptOut = await req('POST', '/api/btalk/contacts/sync', {
      permissionGranted: true,
      contacts: [{ name: 'Anita Mobile', phone: '9988776655' }]
    }, tok1);
    assert.strictEqual(syncAfterOptOut.status, 200);
    assert.strictEqual(syncAfterOptOut.json.onBimi.length, 0);

    console.log('PASS [9/10] WhatsApp-Style Phone Contact Sync, 1-Tap Connect, Discovery Privacy & PWA Mobile App UI');

    // 10. Official BMeet & BTalk Branding, PWA Manifest/SW, HTTPS Public URL Detection, Password Eye Toggle, Clean Login ID, Back Buttons & Unified Admin (/admin & /admin/login)
    assert.strictEqual(health.json.publicUrl, null, 'Local HTTP /health must not return hardcoded/LAN publicUrl');
    const httpsHealth = await req('GET', '/health', null, null, {
      'x-forwarded-proto': 'https',
      host: 'bmeet-live.example.com'
    });
    assert.strictEqual(httpsHealth.status, 200);
    assert.strictEqual(httpsHealth.json.publicUrl, 'https://bmeet-live.example.com');

    const manifestRes = await req('GET', '/manifest.json');
    assert.strictEqual(manifestRes.status, 200);
    assert.ok((manifestRes.headers['content-type'] || '').includes('application/manifest+json'));
    assert.strictEqual(manifestRes.json.name, 'BMeet & BTalk');
    assert.strictEqual(manifestRes.json.short_name, 'BMeet');
    assert.strictEqual(manifestRes.json.start_url, '/');
    assert.strictEqual(manifestRes.json.scope, '/');
    assert.strictEqual(manifestRes.json.display, 'standalone');
    assert.ok(manifestRes.json.icons.some((i) => i.src === '/icon-192.png' && i.type === 'image/png' && i.purpose === 'any'));
    assert.ok(manifestRes.json.icons.some((i) => i.src === '/icon-512.png' && i.type === 'image/png' && i.purpose === 'maskable'));

    const webmanifestRes = await req('GET', '/manifest.webmanifest');
    assert.strictEqual(webmanifestRes.status, 200);
    assert.ok((webmanifestRes.headers['content-type'] || '').includes('application/manifest+json'));
    assert.strictEqual(webmanifestRes.json.start_url, '/');

    const swRes = await req('GET', '/sw.js');
    assert.strictEqual(swRes.status, 200);
    assert.strictEqual(swRes.headers['service-worker-allowed'], '/');
    assert.ok((swRes.headers['cache-control'] || '').includes('no-store'));
    assert.ok(/(?:bmeet-)?btalk-v\d+/.test(swRes.raw));

    const nativeContactsJs = await req('GET', '/js/native-contacts.js');
    assert.strictEqual(nativeContactsJs.status, 200);
    assert.ok((nativeContactsJs.headers['cache-control'] || '').includes('no-store'));
    assert.ok(nativeContactsJs.raw.includes('navigator.contacts.select'));

    for (const p of ['/admin', '/admin/login', '/contacts', '/settings', '/notifications', '/btalk']) {
      const r = await req('GET', p);
      assert.strictEqual(r.status, 200, `Expected 200 for ${p}`);
      assert.ok(r.raw.includes('BTalk'));
    }

    assert.ok(homeHtml.raw.includes('mobileDynNav'));
    assert.ok(homeHtml.raw.includes('contactsFullView') && homeHtml.raw.includes('waContactsAlphaList'));
    assert.ok(homeHtml.raw.includes('contactProfileView'));
    assert.ok(homeHtml.raw.includes('settings-dual-dropdowns') && homeHtml.raw.includes('setSiteLangDd') && homeHtml.raw.includes('setAssistModeDd'));
    assert.ok(homeHtml.raw.includes('adminAppView') && homeHtml.raw.includes('adminLoginSection') && homeHtml.raw.includes('adminDashSection'));
    assert.ok(homeHtml.raw.includes('pwaUpdateBanner'));
    assert.ok(homeHtml.raw.includes('togglePasswordVisibility'));
    assert.ok(homeHtml.raw.includes('placeholder="Enter Login ID"'));
    assert.ok(homeHtml.raw.includes('btContactsApiBadge'));

    const cfgRes = await req('GET', '/api/btalk/app-config');
    assert.strictEqual(cfgRes.status, 200);
    assert.strictEqual(cfgRes.json.config.appName, 'BMeet & BTalk');

    const verRes = await req('GET', '/api/btalk/version');
    assert.strictEqual(verRes.status, 200);
    assert.strictEqual(verRes.json.swCache, 'bmeet-btalk-v9');

    // Non-admin cannot modify app config
    const nonAdmCfg = await req('POST', '/api/btalk/admin/config-update', { pwa: { version: '9.9.9' } }, tok3);
    assert.strictEqual(nonAdmCfg.status, 403);

    // Admin updates app config & broadcasts notification
    const admCfg = await req('POST', '/api/btalk/admin/config-update', {
      modules: { bmitEnabled: true, bitkEnabled: true, contactsEnabled: true },
      pwa: { version: '2.1.1', autoUpdatePrompt: true }
    }, tok1);
    assert.strictEqual(admCfg.status, 200);
    assert.strictEqual(admCfg.json.config.pwa.version, '2.1.1');

    const bcast = await req('POST', '/api/btalk/admin/notify-broadcast', {
      title: 'BMeet & BTalk v2.1.1 Released',
      message: 'Tap Update Now to activate the latest version.'
    }, tok1);
    assert.strictEqual(bcast.status, 201);

    const ntfList = await req('GET', '/api/btalk/notifications', null, tok3);
    assert.strictEqual(ntfList.status, 200);
    assert.ok(ntfList.json.notifications.some((n) => n.title === 'BMeet & BTalk v2.1.1 Released'));

    const ntfRead = await req('POST', '/api/btalk/notifications/read', {}, tok3);
    assert.strictEqual(ntfRead.status, 200);

    console.log('PASS [10/10] BMeet & BTalk Branding, PWA Manifest/SW, Password Eye, Clean Logins, Unified Admin (/admin) & Auto-Update');

    // ==================== 11. BTALK COMPLETE CONTACTS, PROFILE EDIT, PERMISSIONS & PRIVACY ISOLATION ====================
    // Register a fresh 4th user (Priya) for strict privacy & group-call testing
    const r4 = await req('POST', '/api/btalk/auth/register', {
      displayName: 'Priya Verma',
      username: 'priya_test',
      countryCode: '+91',
      phone: '9830099884',
      pin: '4321',
      speakLang: 'hi',
      listenLang: 'bn',
      phoneVisible: false,
      dpdpConsent: true
    });
    assert.strictEqual(r4.status, 201);
    const tok4 = r4.json.token;
    const u4 = r4.json.user;

    // Upload profile photo & set strict visibility controls on Priya
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const pUp = await req('POST', '/api/btalk/me/update', {
      avatarDataUrl: tinyPng,
      bio: 'Hindi Speaker in Mumbai',
      profilePhotoVisibility: 'contacts',
      phoneVisibility: 'nobody',
      onlineVisibility: 'contacts'
    }, tok4);
    assert.strictEqual(pUp.status, 200);
    assert.strictEqual(pUp.json.user.avatarDataUrl, tinyPng);
    assert.strictEqual(pUp.json.user.profilePhotoVisibility, 'contacts');
    assert.strictEqual(pUp.json.user.phoneVisibility, 'nobody');

    // Non-contact (User 1) viewing Priya's profile must NOT see private phone or contacts-only photo
    const profBefore = await req('GET', `/api/btalk/contacts/profile/${u4.id}`, null, tok1);
    assert.strictEqual(profBefore.status, 200);
    assert.strictEqual(profBefore.json.profile.user.phone, null);
    assert.strictEqual(profBefore.json.profile.user.avatarDataUrl, '');

    // Manual Add Contact WITHOUT phone contact permission
    const manualAdd = await req('POST', '/api/btalk/saved-contacts', {
      name: 'Client Bikash Office',
      countryCode: '+91',
      phone: '9876501234',
      email: 'bikash@example.com',
      notes: 'Kolkata client',
      source: 'manual'
    }, tok1);
    assert.strictEqual(manualAdd.status, 201);
    const savedId1 = manualAdd.json.contact.id;

    // Strict Contact List Privacy Isolation: User 4 CANNOT read, edit, or delete User 1's saved contacts
    const u4Saved = await req('GET', '/api/btalk/saved-contacts', null, tok4);
    assert.strictEqual(u4Saved.status, 200);
    assert.ok(!u4Saved.json.contacts.some((c) => c.id === savedId1));
    const u4PatchFail = await req('PATCH', `/api/btalk/saved-contacts/${savedId1}`, { name: 'Hacked' }, tok4);
    assert.strictEqual(u4PatchFail.status, 403);
    const u4DelFail = await req('DELETE', `/api/btalk/saved-contacts/${savedId1}`, null, tok4);
    assert.strictEqual(u4DelFail.status, 403);

    // Owner edits saved contact name -> persisted in DB
    const editSaved = await req('PATCH', `/api/btalk/saved-contacts/${savedId1}`, {
      name: 'Bikash VIP Updated',
      notes: 'Updated notes'
    }, tok1);
    assert.strictEqual(editSaved.status, 200);
    assert.strictEqual(editSaved.json.contact.name, 'Bikash VIP Updated');

    // Connect User 1 & Priya as accepted contacts, then edit custom saved alias for Priya
    const connPriya = await req('POST', '/api/btalk/contacts/connect-matched', { targetUserId: u4.id }, tok1);
    assert.strictEqual(connPriya.status, 200);
    const aliasRes = await req('POST', '/api/btalk/contacts/alias', {
      targetUserId: u4.id,
      savedName: 'Priya Ji (Mumbai)',
      notes: 'Hindi partner'
    }, tok1);
    assert.strictEqual(aliasRes.status, 200);
    assert.strictEqual(aliasRes.json.user.displayName, 'Priya Ji (Mumbai)');

    // Complete Contact Profile reflects custom saved name + official name + visible contacts-only photo, while phone stays private ('nobody')
    const profAfter = await req('GET', `/api/btalk/contacts/profile/${u4.id}`, null, tok1);
    assert.strictEqual(profAfter.status, 200);
    assert.strictEqual(profAfter.json.profile.name, 'Priya Ji (Mumbai)');
    assert.strictEqual(profAfter.json.profile.officialName, 'Priya Verma');
    assert.strictEqual(profAfter.json.profile.user.avatarDataUrl, tinyPng);
    assert.strictEqual(profAfter.json.profile.user.phone, null);

    // User 3 must NEVER see User 1's private alias for Priya
    const u3ProfPriya = await req('GET', `/api/btalk/contacts/profile/${u4.id}`, null, tok3);
    assert.strictEqual(u3ProfPriya.status, 200);
    assert.strictEqual(u3ProfPriya.json.profile.name, 'Priya Verma');

    // Sync permission gate + saveSynced + toggle + revoke & delete synced data (keeps manual contacts!)
    const noPermSync = await req('POST', '/api/btalk/contacts/sync', {
      permissionGranted: false,
      saveSynced: true,
      contacts: [{ name: 'Phone Friend', phone: '9111222333' }]
    }, tok1);
    assert.strictEqual(noPermSync.status, 403);

    const okPermSync = await req('POST', '/api/btalk/contacts/sync', {
      permissionGranted: true,
      enableSync: true,
      saveSynced: true,
      contacts: [{ name: 'Phone Friend Synced', phone: '9111222333' }]
    }, tok1);
    assert.strictEqual(okPermSync.status, 200);
    assert.strictEqual(okPermSync.json.savedSyncedCount, 1);

    const toggleOff = await req('POST', '/api/btalk/contacts/sync-toggle', { enabled: false }, tok1);
    assert.strictEqual(toggleOff.status, 200);
    assert.strictEqual(toggleOff.json.contactSyncEnabled, false);

    // Revoke permission & permanently wipe synced contact data (manual saved contact must survive!)
    const revokeRes = await req('DELETE', '/api/btalk/contacts/sync-data', null, tok1);
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.json.deletedCount, 1);
    const u1SavedAfter = await req('GET', '/api/btalk/saved-contacts', null, tok1);
    assert.ok(u1SavedAfter.json.contacts.some((c) => c.id === savedId1 && c.name === 'Bikash VIP Updated'));
    assert.ok(!u1SavedAfter.json.contacts.some((c) => c.source === 'phone-sync'));

    // Remove manual contact cleanly
    const delManual = await req('DELETE', `/api/btalk/saved-contacts/${savedId1}`, null, tok1);
    assert.strictEqual(delManual.status, 200);

    console.log('PASS [11/12] BTalk Private Saved Contacts, Complete Profile, Name Editing, Visibility Controls & Sync Revocation');

    // ==================== 12. SINGLE & GROUP CALLING, MID-CALL ADD PARTICIPANT & TWO-WAY VOICE TRANSLATION ====================
    const u3 = reg3.json.user;
    // Start a Group Video Call directly with Priya (u4)
    const grpCallStart = await req('POST', '/api/btalk/calls/start-group', {
      participantIds: [u4.id],
      mode: 'group-video',
      title: 'Kolkata-Mumbai Strategy Call',
      translationEnabled: true
    }, tok1);
    assert.strictEqual(grpCallStart.status, 201);
    const activeCallId = grpCallStart.json.call.id;
    assert.strictEqual(grpCallStart.json.call.isGroup, true);

    // Priya accepts the call
    const accCall = await req('POST', '/api/btalk/calls/respond', { callId: activeCallId, action: 'accept' }, tok4);
    assert.strictEqual(accCall.status, 200);
    assert.strictEqual(accCall.json.call.status, 'active');

    // Add 3rd participant (u3) ONE BY ONE during the active call
    const addMid = await req('POST', '/api/btalk/calls/add-participant', {
      callId: activeCallId,
      targetUserId: u3.id
    }, tok1);
    assert.strictEqual(addMid.status, 200);
    assert.ok(addMid.json.call.calleeIds.includes(u3.id));
    assert.ok(addMid.json.call.participants.length >= 3);

    // Toggle per-user live translation preference independently
    const trPrefOff = await req('POST', '/api/btalk/calls/respond', {
      callId: activeCallId,
      action: 'translation-toggle',
      enabled: false,
      speakLang: 'bn',
      listenLang: 'hi'
    }, tok1);
    assert.strictEqual(trPrefOff.status, 200);
    const trPrefOn = await req('POST', '/api/btalk/calls/respond', {
      callId: activeCallId,
      action: 'translation-toggle',
      enabled: true,
      speakLang: 'bn',
      listenLang: 'hi'
    }, tok1);
    assert.strictEqual(trPrefOn.status, 200);
    assert.strictEqual(trPrefOn.json.call.translationEnabled, true);

    // Real-Time Two-Way Voice Translation during call: User 1 speaks Bengali -> Hindi, Priya speaks Hindi -> Bengali
    const bnToHi = await req('POST', '/api/btalk/calls/translate', {
      callId: activeCallId,
      text: 'নমস্কার, আজকের মিটিং শুরু করি',
      sourceLang: 'bn',
      targetLang: 'hi',
      grantConsent: true
    }, tok1);
    assert.strictEqual(bnToHi.status, 200);
    assert.ok(bnToHi.json.translated && bnToHi.json.translated.length > 0);
    assert.strictEqual(bnToHi.json.targetLang, 'hi');

    const hiToBn = await req('POST', '/api/btalk/calls/translate', {
      callId: activeCallId,
      text: 'नमस्ते, हम शुरू कर सकते हैं',
      sourceLang: 'hi',
      targetLang: 'bn',
      grantConsent: true
    }, tok4);
    assert.strictEqual(hiToBn.status, 200);
    assert.ok(hiToBn.json.translated && hiToBn.json.translated.length > 0);
    assert.strictEqual(hiToBn.json.targetLang, 'bn');

    // End call & verify Call History contains enriched participants
    await req('POST', '/api/btalk/calls/respond', { callId: activeCallId, action: 'end' }, tok1);
    const histRes = await req('GET', '/api/btalk/calls/history', null, tok1);
    assert.strictEqual(histRes.status, 200);
    const logged = histRes.json.calls.find((c) => c.id === activeCallId);
    assert.ok(logged && logged.status === 'ended' && logged.participants.length >= 3);

    // Block enforcement on calling & contact removal
    await req('POST', '/api/btalk/contacts/block', { targetUserId: u3.id }, tok1);
    const blockedAdd = await req('POST', '/api/btalk/calls/add-participant', {
      callId: activeCallId,
      targetUserId: u3.id
    }, tok1);
    assert.strictEqual(blockedAdd.status, 403);
    await req('POST', '/api/btalk/contacts/unblock', { targetUserId: u3.id }, tok1);

    // Remove accepted contact relation cleanly
    const remRel = await req('POST', '/api/btalk/contacts/remove', { targetUserId: u4.id }, tok1);
    assert.strictEqual(remRel.status, 200);
    assert.strictEqual(remRel.json.removedRelation, true);

    console.log('PASS [12/12] Single & Group Calling, Mid-Call Add Participant, Block Enforcement & Two-Way Live Voice Translation (BN <-> HI)');

    // ==================== 13. BTALK PASSWORDLESS PHONE OTP ONBOARDING, NEW LOGO & BMeet MULTI-SHARE ====================
    const otpReq = await req('POST', '/api/btalk/auth/otp-request', {
      countryCode: '+91',
      phone: '9831122334'
    });
    assert.strictEqual(otpReq.status, 200);
    assert.ok(otpReq.json.otpId && otpReq.json.demoOtp && otpReq.json.demoOtp.length === 6);

    // Wrong OTP rejected
    const badOtp = await req('POST', '/api/btalk/auth/otp-verify', {
      otpId: otpReq.json.otpId,
      countryCode: '+91',
      phone: '9831122334',
      otp: '000000'
    });
    assert.strictEqual(badOtp.status, 401);

    // Valid OTP verifies new phone user and issues verificationToken
    const goodOtp = await req('POST', '/api/btalk/auth/otp-verify', {
      otpId: otpReq.json.otpId,
      countryCode: '+91',
      phone: '9831122334',
      otp: otpReq.json.demoOtp
    });
    assert.strictEqual(goodOtp.status, 200);
    assert.strictEqual(goodOtp.json.isNewUser, true);
    assert.ok(goodOtp.json.verificationToken);

    // Complete OTP onboarding with Profile Picture + BTalk Chat Name + Own Full Name
    const otpDone = await req('POST', '/api/btalk/auth/otp-complete', {
      verificationToken: goodOtp.json.verificationToken,
      displayName: 'Suman BTalk',
      fullName: 'Suman Chatterjee',
      avatarDataUrl: tinyPng,
      speakLang: 'bn',
      listenLang: 'hi',
      dpdpConsent: true
    });
    assert.strictEqual(otpDone.status, 201);
    assert.ok(otpDone.json.token);
    assert.strictEqual(otpDone.json.user.displayName, 'Suman BTalk');
    assert.strictEqual(otpDone.json.user.fullName, 'Suman Chatterjee');
    assert.strictEqual(otpDone.json.user.avatarDataUrl, tinyPng);

    // Returning user logs in directly via Phone + OTP without password
    const otpReq2 = await req('POST', '/api/btalk/auth/otp-request', { countryCode: '+91', phone: '9831122334' });
    assert.strictEqual(otpReq2.json.existingUser, true);
    const otpLogin2 = await req('POST', '/api/btalk/auth/otp-verify', {
      otpId: otpReq2.json.otpId,
      countryCode: '+91',
      phone: '9831122334',
      otp: otpReq2.json.demoOtp
    });
    assert.strictEqual(otpLogin2.status, 200);
    assert.strictEqual(otpLogin2.json.isNewUser, false);
    assert.ok(otpLogin2.json.token && otpLogin2.json.user.displayName === 'Suman BTalk');

    // Verify new single-B BTalk logo & BMeet Share Sheet endpoints/assets are served
    const btalkLogoRes = await req('GET', '/btalk-logo.png');
    assert.strictEqual(btalkLogoRes.status, 200);
    assert.ok(homeHtml.raw.includes('shareOnBTalk') && homeHtml.raw.includes('shareOnLinkedIn') && homeHtml.raw.includes('btChatLangBar') && homeHtml.raw.includes('btOtpWizard'));

    console.log('PASS [13/13] BTalk Passwordless Phone OTP Onboarding (Intro -> Phone -> OTP -> Photo -> Names), Clean Single-B Logo & Multi-App Share Sheet');

    // ==================== 14. SECURITY PIN LOCK, DISAPPEARING TIMER, AI SCAM SHIELD, PIN MESSAGE & AI CHAT SUMMARY ====================
    // Set 4-digit Security PIN & verify wrong/correct PIN
    const pinSet = await req('POST', '/api/btalk/me/pin-set', { enabled: true, pin: '2468' }, tok1);
    assert.strictEqual(pinSet.status, 200);
    assert.strictEqual(pinSet.json.appLockEnabled, true);
    const badPin = await req('POST', '/api/btalk/me/pin-verify', { pin: '9999' }, tok1);
    assert.strictEqual(badPin.status, 401);
    const goodPin = await req('POST', '/api/btalk/me/pin-verify', { pin: '2468' }, tok1);
    assert.strictEqual(goodPin.status, 200);
    assert.strictEqual(goodPin.json.verified, true);
    const pinOff = await req('POST', '/api/btalk/me/pin-set', { enabled: false }, tok1);
    assert.strictEqual(pinOff.status, 200);

    // Update Email & Phone in Profile
    const profEmail = await req('POST', '/api/btalk/me/update', { email: 'shyam@bct.in' }, tok1);
    assert.strictEqual(profEmail.status, 200);
    assert.strictEqual(profEmail.json.user.email, 'shyam@bct.in');

    // Enable Disappearing Timer (30 sec), send AI Scam-flagged message, Pin message & run 1-Tap AI Chat Summary
    const convList14 = await req('GET', '/api/btalk/conversations', null, tok1);
    const conv14Id = convList14.json.conversations[0].id;
    const timerRes = await req('POST', '/api/btalk/conversations/timer', { conversationId: conv14Id, disappearSec: 30 }, tok1);
    assert.strictEqual(timerRes.status, 200);
    assert.strictEqual(timerRes.json.disappearSec, 30);

    const scamMsg = await req('POST', '/api/btalk/messages/send', {
      conversationId: conv14Id,
      kind: 'text',
      text: 'Urgent! Your KYC expired, please send your OTP now or bank account will be blocked.'
    }, tok1);
    assert.strictEqual(scamMsg.status, 201);
    assert.ok(scamMsg.json.message.scamWarning && scamMsg.json.message.scamWarning.flagged === true);
    assert.ok(scamMsg.json.message.expiresAt);

    const pinMsg = await req('POST', '/api/btalk/messages/pin', { conversationId: conv14Id, messageId: scamMsg.json.message.id }, tok1);
    assert.strictEqual(pinMsg.status, 200);
    assert.strictEqual(pinMsg.json.conversation.pinnedMessage.id, scamMsg.json.message.id);

    const sumRes = await req('POST', '/api/btalk/conversations/summarize', { conversationId: conv14Id, targetLang: 'bn' }, tok1);
    assert.strictEqual(sumRes.status, 200);
    assert.ok(sumRes.json.summary && sumRes.json.summary.summary);

    // Verify dedicated Profile view, PIN lock overlay, Screen Share & new tools in HTML
    assert.ok(homeHtml.raw.includes('myProfileView') && homeHtml.raw.includes('btPinLockOverlay') && homeHtml.raw.includes('startScreenShareCall') && homeHtml.raw.includes('btChatTimerSelect'));

    console.log('PASS [14/14] BTalk Security PIN Lock, Profile Phone/Email, Disappearing Timer, AI Scam Shield, Pinned Messages, Screen Share & AI Chat Summary');

    // ==================== 15. BTALK MULTILINGUAL AI ASSISTANT (WHATSAPP META AI STYLE) ====================
    // Ask BTalk AI in Bengali
    const aiBn = await req('POST', '/api/btalk/ai/chat', {
      text: 'নমস্কার, BTalk অ্যাপে লাইভ অনুবাদ কীভাবে চালু করব?',
      lang: 'bn'
    }, tok1);
    assert.strictEqual(aiBn.status, 200);
    assert.strictEqual(aiBn.json.aiMessage.lang, 'bn');
    assert.ok(aiBn.json.userMessage && aiBn.json.aiMessage && aiBn.json.aiMessage.text.length > 5);

    // Ask BTalk AI in Hindi
    const aiHi = await req('POST', '/api/btalk/ai/chat', {
      text: 'मेरे लिए एक प्रोफेशनल मीटिंग इनवाइट मैसेज लिखो',
      lang: 'hi'
    }, tok1);
    assert.strictEqual(aiHi.status, 200);
    assert.strictEqual(aiHi.json.aiMessage.lang, 'hi');
    assert.ok(aiHi.json.aiMessage && aiHi.json.aiMessage.text.length > 5);

    // Owner history returns all 4 messages (2 user + 2 assistant)
    const aiHist1 = await req('GET', '/api/btalk/ai/history', null, tok1);
    assert.strictEqual(aiHist1.status, 200);
    assert.ok(Array.isArray(aiHist1.json.messages) && aiHist1.json.messages.length >= 4);

    // Strict per-user privacy isolation: another user (tok3) sees 0 of User 1's AI messages
    const aiHistOther = await req('GET', '/api/btalk/ai/history', null, tok3);
    assert.strictEqual(aiHistOther.status, 200);
    assert.strictEqual(aiHistOther.json.messages.length, 0);

    // Clear AI history cleanly for User 1
    const aiClear = await req('DELETE', '/api/btalk/ai/history', null, tok1);
    assert.strictEqual(aiClear.status, 200);
    const aiHistAfter = await req('GET', '/api/btalk/ai/history', null, tok1);
    assert.strictEqual(aiHistAfter.json.messages.length, 0);

    // Verify AI math & Bengali response + Saved-Contact Direct Chat (opens chat box directly without Profile)
    const aiMath = await req('POST', '/api/btalk/ai/chat', { text: '250 * 18 কত?', lang: 'bn' }, tok1);
    assert.strictEqual(aiMath.status, 200);
    assert.ok(aiMath.json.aiMessage.text.includes('4500'));

    const savedOnly = await req('POST', '/api/btalk/saved-contacts', {
      name: 'Ramesh Vendor',
      countryCode: '+91',
      phone: '9123456780',
      source: 'manual'
    }, tok1);
    assert.strictEqual(savedOnly.status, 201);
    const savedDirect = await req('POST', '/api/btalk/conversations/saved-direct', {
      savedContactId: savedOnly.json.contact.id
    }, tok1);
    assert.strictEqual(savedDirect.status, 200);
    assert.strictEqual(savedDirect.json.conversation.savedContactId, savedOnly.json.contact.id);
    assert.strictEqual(savedDirect.json.conversation.title, 'Ramesh Vendor');

    // Verify clean standalone BTalk UI elements & dropdowns
    assert.ok(
      homeHtml.raw.includes('btAiChatPanel') &&
      homeHtml.raw.includes('btAiLangChooser') &&
      homeHtml.raw.includes('bt-fab') &&
      homeHtml.raw.includes('btCallDropdownMenu') &&
      homeHtml.raw.includes('btChatMoreMenu')
    );

    console.log('PASS [15/15] BTalk Multilingual AI Assistant, Saved-Contact Direct Chat & Clean WhatsApp Dropdown UI');

    // Suite 16: Verify v4.0 Saved-Contact Auto-Linking + 2-Way Message & Call Sync Delivery!
    const lateOtpReq = await req('POST', '/api/btalk/auth/otp-request', { mode: 'phone', countryCode: '+91', phone: '9123456780' });
    assert.strictEqual(lateOtpReq.status, 200);
    const lateOtpVer = await req('POST', '/api/btalk/auth/otp-verify', {
      otpId: lateOtpReq.json.otpId,
      countryCode: '+91',
      phone: '9123456780',
      otp: lateOtpReq.json.demoOtp
    });
    assert.strictEqual(lateOtpVer.status, 200);
    const lateComplete = await req('POST', '/api/btalk/auth/otp-complete', {
      verificationToken: lateOtpVer.json.verificationToken,
      displayName: 'Ramesh Live',
      fullName: 'Ramesh Live',
      speakLang: 'bn',
      listenLang: 'bn',
      dpdpConsent: true
    });
    assert.strictEqual(lateComplete.status, 201);
    const rameshTok = lateComplete.json.token;

    // Now User 1 sends a message in the PREVIOUSLY solo saved-contact chat -> must auto-link & deliver to Ramesh!
    const sendAutoLinked = await req('POST', '/api/btalk/messages/send', {
      conversationId: savedDirect.json.conversation.id,
      kind: 'text',
      text: 'Hello Ramesh! Instant delivery check!'
    }, tok1);
    assert.strictEqual(sendAutoLinked.status, 201);

    const rameshSync = await req('GET', `/api/btalk/sync?convId=${encodeURIComponent(savedDirect.json.conversation.id)}`, null, rameshTok);
    assert.strictEqual(rameshSync.status, 200);
    assert.ok(rameshSync.json.activeMessages.some((m) => m.text.includes('Instant delivery check')));

    // Start Audio Call in that auto-linked chat -> Ramesh receives ringing call via /api/btalk/sync immediately!
    const callAutoLinked = await req('POST', '/api/btalk/calls/start', {
      conversationId: savedDirect.json.conversation.id,
      mode: 'voice'
    }, tok1);
    assert.strictEqual(callAutoLinked.status, 201);
    const rameshCallSync = await req('GET', '/api/btalk/sync', null, rameshTok);
    assert.strictEqual(rameshCallSync.status, 200);
    assert.ok(rameshCallSync.json.incomingCalls.some((c) => c.call.id === callAutoLinked.json.call.id && c.call.mode === 'voice'));

    console.log('PASS [16/16] BTalk v4.0 Auto-Linked Saved-Contact Delivery, /api/btalk/sync & Incoming Call Delivery');
    console.log('\nALL 16 END-TO-END SUITES PASSED SUCCESSFULLY!');
  } finally {
    child.kill();
    try { if (fs.existsSync(TMP_DB)) fs.unlinkSync(TMP_DB); } catch (_) {}
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
