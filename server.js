/**
 * BMeet Production-Ready Real-Time Server
 * Bright Career Technology Private Limited (BCT)
 *
 * Zero external npm dependencies required to run locally or deploy on Render / Railway / Cloud Run!
 * Features:
 *  - Real-Time Multi-Peer WebRTC Signaling (SSE downstream + POST upstream) for Live Camera, Mic & Screen Share
 *  - Waiting Room / Host Knock-to-Join Lobby & Host Controls (Mute All, Lock Room, Kick, Spotlight)
 *  - Many-to-Many Live Voice Translator Bridge (Curated Indic Dict + Optional Gemini/Sarvam AI + MyMemory fallback)
 *  - Live Chat (with translation), Interactive Polls, Raise Hand, Emoji Reactions, Breakout Rooms & Attendance CSV
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { createBTalkModule } = require('./src/btalk');

// Lightweight zero-dependency .env loader (never overwrites existing environment vars)
function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
  } catch (_) {}
}
loadDotEnv();

let PORT = Number(process.argv[2] || process.env.PORT || 3001);
const PUBLIC_DIR = path.join(__dirname, 'public');
const SARVAM_API_KEY = process.env.SARVAM_API_KEY || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

function getIceServers() {
  const defaultStuns = [
    'stun:stun.l.google.com:19302',
    'stun:stun1.l.google.com:19302',
    'stun:stun2.l.google.com:19302',
    'stun:stun.cloudflare.com:3478'
  ];
  const stunList = (process.env.STUN_URLS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const iceServers = (stunList.length ? stunList : defaultStuns).map((urls) => ({ urls }));

  const turnUrls = (process.env.TURN_URLS || process.env.TURN_URL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const turnConfigured = Boolean(turnUrls.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  if (turnConfigured) {
    iceServers.push({
      urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  } else {
    // Public OpenRelay TURN fallback for symmetric 4G/5G mobile CGNAT traversal
    iceServers.push(
      {
        urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turns:openrelay.metered.ca:443?transport=tcp'],
        username: 'openrelayproject',
        credential: 'openrelayproject'
      }
    );
  }
  return { iceServers, turnConfigured: true, iceTransportPolicy: 'all' };
}

// Active meetings in memory (upgradeable to Redis for horizontal scaling)
const rooms = new Map();

function getLocalIPv4() {
  const nets = os.networkInterfaces();
  let fallback = '127.0.0.1';
  for (const name of Object.keys(nets)) {
    const isVirtual = /vethernet|wsl|docker|vmware|virtualbox|loopback/i.test(name);
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        if (!isVirtual && (net.address.startsWith('192.168.') || net.address.startsWith('10.'))) {
          return net.address;
        }
        if (fallback === '127.0.0.1') fallback = net.address;
      }
    }
  }
  return fallback;
}

function sanitizeRoomCode(raw) {
  const cleaned = String(raw || 'BCT-MEET').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  return cleaned || 'BCT-MEET';
}

function getOrCreateRoom(code) {
  const id = sanitizeRoomCode(code);
  if (!rooms.has(id)) {
    rooms.set(id, {
      id,
      createdAt: Date.now(),
      locked: false,
      waitingRoomEnabled: false,
      hostId: null,
      spotlightId: null,
      participants: new Map(), // peerId -> { id, name, speakLang, listenLang, role, mic, cam, hand, joinedAt, res }
      waiting: new Map(),      // peerId -> { id, name, speakLang, listenLang, requestedAt, res }
      attendance: [],          // [{ name, role, speakLang, listenLang, joinedAt, leftAt }]
      chat: [],
      polls: [
        {
          id: 'poll-welcome',
          question: 'Which language do you prefer for today’s BMeet session?',
          createdBy: 'BMeet Host',
          options: [
            { id: 'o1', text: 'English (EN)', votes: 2 },
            { id: 'o2', text: 'বাংলা (Bengali)', votes: 3 },
            { id: 'o3', text: 'हिन्दी (Hindi)', votes: 2 },
            { id: 'o4', text: 'తెలుగు (Telugu)', votes: 1 }
          ]
        }
      ],
      notes: [
        {
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          speaker: 'BMeet System',
          type: 'Session',
          text: 'BMeet HD Room initialized by Bright Career Technology Private Limited.'
        }
      ],
      breakoutRooms: [
        { id: 'br-1', name: 'Room A — Strategy & Sales', members: [] },
        { id: 'br-2', name: 'Room B — Product & Tech', members: [] },
        { id: 'br-3', name: 'Room C — Client Support', members: [] }
      ]
    });
  }
  return rooms.get(id);
}

function serializeParticipant(p) {
  return {
    id: p.id,
    name: p.name,
    speakLang: p.speakLang,
    listenLang: p.listenLang,
    assistMode: p.assistMode || 'standard',
    role: p.role,
    mic: p.mic,
    cam: p.cam,
    hand: p.hand,
    screenSharing: Boolean(p.screenSharing),
    networkQuality: p.networkQuality || 'good',
    joinedAt: p.joinedAt
  };
}

function sendSSE(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (_) {}
}

function broadcastRoom(room, event, data, excludePeerId = null) {
  for (const [peerId, p] of room.participants.entries()) {
    if (excludePeerId && peerId === excludePeerId) continue;
    sendSSE(p.res, event, data);
  }
}

function sendToPeer(room, targetPeerId, event, data) {
  const target = room.participants.get(targetPeerId) || room.waiting.get(targetPeerId);
  if (target) sendSSE(target.res, event, data);
}

// Curated instant offline-ready Indic multilingual dictionary
const PHRASE_DICT = [
  {
    en: "Hello everyone! Welcome to Bright Career Technology's BMeet live session.",
    bn: "সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।",
    hi: "सभी को नमस्ते! ब्राइट करियर टेक्नोलॉजी के बी-मीट लाइव सेशन में आपका स्वागत है।",
    te: "అందరికీ నమస్కారం! బ్రైట్ కెరీర్ టెక్నాలజీ బి-మీట్ లైవ్ సెషన్‌కు స్వాగతం.",
    ta: "அனைவருக்கும் வணக்கம்! பிரைட் கெரியர் டெக்னாலஜியின் பி-மீட் நேரலை அமர்விற்கு வரவேற்கிறோம்.",
    mr: "सर्वांना नमस्कार! ब्राईट करिअर टेक्नॉलॉजीच्या बी-मीट लाईव्ह सेशनमध्ये तुमचे स्वागत आहे."
  },
  {
    en: "I am speaking in Bengali, and you can hear me live in English, Hindi, or Telugu.",
    bn: "আমি বাংলায় কথা বলছি, আর আপনারা সবাই ইংরেজি, হিন্দি বা তেলুগুতে লাইভ শুনতে পাচ্ছেন।",
    hi: "मैं बंगाली में बोल रहा हूँ, और आप सभी मुझे अंग्रेजी, हिंदी या तेलुगु में लाइव सुन सकते हैं।",
    te: "నేను బెంగాలీలో మాట్లాడుతున్నాను, మీరు నన్ను ఇంగ్లీష్, హిందీ లేదా తెలుగులో లైవ్ వినవచ్చు.",
    ta: "நான் வங்காள மொழியில் பேசுகிறேன், நீங்கள் என்னை ஆங்கிலம், இந்தி அல்லது தெலுங்கில் நேரலையில் கேட்கலாம்.",
    mr: "मी बंगालीमध्ये बोलत आहे, आणि तुम्ही सर्व मला इंग्रजी, हिंदी किंवा तेलुगूमध्ये लाईव्ह ऐकू शकता."
  },
  {
    en: "Yes! I can hear you crystal clear in English. Let's review our Q3 sales targets.",
    bn: "হ্যাঁ! আমি ইংরেজিতে একদম পরিষ্কার শুনতে পাচ্ছি। চলুন আমাদের Q3 সেলস টার্গেট দেখি।",
    hi: "हाँ! मैं आपको अंग्रेजी में बिल्कुल साफ़ सुन सकता हूँ। आइए अपने Q3 सेल्स टारगेट की समीक्षा करें।",
    te: "అవును! నేను మిమ్మల్ని ఇంగ్లీష్‌లో చాలా స్పష్టంగా వినగలుగుతున్నాను. మన Q3 సేల్స్ లక్ష్యాలను చూద్దాం.",
    ta: "ஆம்! என்னால் ஆங்கிலத்தில் மிகத் தெளிவாகக் கேட்க முடிகிறது. நமது Q3 விற்பனை இலக்குகளைப் பார்ப்போம்.",
    mr: "होय! मी तुम्हाला इंग्रजीत अगदी स्पष्ट ऐकू शकतो. चला आपल्या Q3 विक्री उद्दिष्टांचा आढावा घेऊया."
  },
  {
    en: "This voice converter is amazing! Our Hyderabad and Kolkata teams can collaborate effortlessly.",
    bn: "এই ভয়েস কনভার্টারটি অসাধারণ! আমাদের হায়দরাবাদ ও কলকাতা টিম অনায়াসে একসাথে কাজ করতে পারবে।",
    hi: "यह वॉइस कन्वर्टर कमाल का है! हमारी हैदराबाद और कोलकाता की टीमें आसानी से साथ काम कर सकती हैं।",
    te: "ఈ వాయిస్ కన్వర్టర్ అద్భుతంగా ఉంది! మన హైదరాబాద్ మరియు కోల్‌కతా టీమ్‌లు సులభంగా కలిసి పని చేయగలవు.",
    ta: "இந்த குரல் மாற்றி அற்புதமாக உள்ளது! நமது ஹைதராபாத் மற்றும் கொல்கத்தா குழுக்கள் எளிதாக இணைந்து பணியாற்றலாம்.",
    mr: "हा व्हॉइस कन्व्हर्टर अद्भुत आहे! आमच्या हैदराबाद आणि कोलकाता टीम सहज एकत्र काम करू शकतात."
  },
  {
    en: "Agreed! Let's finalize the launch timeline and export today's meeting notes.",
    bn: "একমত! চলুন লঞ্চের সময়সূচি চূড়ান্ত করি এবং আজকের মিটিং নোটস এক্সপোর্ট করে নিই।",
    hi: "सहमत! आइए लॉन्च टाइमलाइन को अंतिम रूप दें और आज के मीटिंग नोट्स एक्सपोर्ट करें।",
    te: "అంగీకరించబడింది! లాంచ్ టైమ్‌లైన్‌ను ఖరారు చేసి, ఈరోజు మీటింగ్ నోట్స్‌ను ఎక్స్‌పోర్ట్ చేద్దాం.",
    ta: "சம்மதம்! வெளியீட்டு அட்டவணையை இறுதி செய்து இன்றைய கூட்டக் குறிப்புகளைப் பதிவிறக்குவோம்.",
    mr: "मान्य! चला लॉन्चची वेळ निश्चित करूया आणि आजच्या मीटिंगच्या नोट्स एक्सपोर्ट करूया."
  }
];

function httpsJsonRequest(urlString, options = {}, bodyStr = null) {
  return new Promise((resolve, reject) => {
    const req = https.request(urlString, options, (resp) => {
      let raw = '';
      resp.on('data', (c) => (raw += c));
      resp.on('end', () => {
        try {
          resolve({ status: resp.statusCode, data: JSON.parse(raw) });
        } catch (err) {
          resolve({ status: resp.statusCode, data: null, raw });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error('timeout'));
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const TRANSLATION_CACHE = new Map();
const TTS_AUDIO_CACHE = new Map();

function detectServerTextLang(text) {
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
}

function hasExpectedTargetScript(text, target) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (target === 'bn') return /[\u0980-\u09FF]/.test(s);
  if (target === 'hi' || target === 'mr') return /[\u0900-\u097F]/.test(s);
  if (target === 'te') return /[\u0C00-\u0C7F]/.test(s);
  if (target === 'ta') return /[\u0B80-\u0BFF]/.test(s);
  if (target === 'gu') return /[\u0A80-\u0AFF]/.test(s);
  if (target === 'kn') return /[\u0C80-\u0CFF]/.test(s);
  if (target === 'ml') return /[\u0D00-\u0D7F]/.test(s);
  if (target === 'pa') return /[\u0A00-\u0A7F]/.test(s);
  if (target === 'ar' || target === 'ur') return /[\u0600-\u06FF]/.test(s);
  return true;
}

async function translateViaGoogleFast(text, src, tgt) {
  const sl = (!src || src === 'auto') ? 'auto' : src;
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tgt)}&q=${encodeURIComponent(text)}`;
  try {
    const res = await httpsJsonRequest(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36'
      }
    });
    if (res.status === 200 && res.data) {
      let out = '';
      if (Array.isArray(res.data)) {
        if (typeof res.data[0] === 'string') {
          out = res.data[0];
        } else if (Array.isArray(res.data[0])) {
          out = res.data.map((item) => (Array.isArray(item) ? item[0] : (typeof item === 'string' ? item : ''))).join('');
        }
      } else if (res.data.sentences) {
        out = res.data.sentences.map((s) => s.trans || '').join('');
      }
      out = String(out || '').trim();
      if (out) return out;
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function translateViaGemini(text, src, tgt) {
  if (!GEMINI_API_KEY) return null;
  const langNames = {
    en: 'English', bn: 'Bengali', hi: 'Hindi', te: 'Telugu', ta: 'Tamil', mr: 'Marathi',
    gu: 'Gujarati', kn: 'Kannada', ml: 'Malayalam', pa: 'Punjabi', ur: 'Urdu', es: 'Spanish', fr: 'French', ar: 'Arabic'
  };
  const prompt = `Translate the following sentence from ${langNames[src] || 'auto-detected language'} into natural conversational ${langNames[tgt] || tgt}. Return ONLY the translated sentence, nothing else:\n"${text}"`;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });
  try {
    const res = await httpsJsonRequest(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, body);
    const out = res.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return out ? out.replace(/^["']|["']$/g, '') : null;
  } catch (_) {
    return null;
  }
}

async function translateViaMyMemory(text, src, tgt) {
  const s = (!src || src === 'auto') ? detectServerTextLang(text) : src;
  const srcCode = s === 'auto' ? 'en' : s;
  if (srcCode === tgt) return null;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(srcCode)}|${encodeURIComponent(tgt)}&de=support@brightcareertech.in`;
  try {
    const res = await httpsJsonRequest(url, { method: 'GET' });
    const cand = String(res.data?.responseData?.translatedText || '').trim();
    if (cand && !/MYMEMORY WARNING/i.test(cand) && hasExpectedTargetScript(cand, tgt)) {
      return cand;
    }
    const matches = Array.isArray(res.data?.matches) ? res.data.matches : [];
    for (const m of matches) {
      const t = String(m?.translation || '').trim();
      if (t && !/MYMEMORY WARNING/i.test(t) && t.toLowerCase() !== text.toLowerCase() && hasExpectedTargetScript(t, tgt)) {
        return t;
      }
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function translateTextServer(text, source, target) {
  const clean = String(text || '').trim();
  if (!clean) return { translated: clean, engine: 'direct' };
  const detected = (!source || source === 'auto') ? detectServerTextLang(clean) : source;
  // Note: Even if detected === target (e.g., Banglish typed in Latin letters while target is 'bn'),
  // only skip if source explicitly matches target AND text already contains target script.
  if (detected === target && hasExpectedTargetScript(clean, target) && source === target) {
    return { translated: clean, engine: 'direct' };
  }

  const cacheKey = `${detected}|${target}|${clean}`;
  if (TRANSLATION_CACHE.has(cacheKey)) {
    return { translated: TRANSLATION_CACHE.get(cacheKey), engine: 'instant-cache' };
  }

  const dictHit = PHRASE_DICT.find((entry) => Object.values(entry).some((v) => v === clean));
  if (dictHit && dictHit[target]) {
    TRANSLATION_CACHE.set(cacheKey, dictHit[target]);
    return { translated: dictHit[target], engine: 'bmeet-instant-dict' };
  }

  const saveCache = (val) => {
    if (TRANSLATION_CACHE.size >= 2000) {
      const firstKey = TRANSLATION_CACHE.keys().next().value;
      if (firstKey) TRANSLATION_CACHE.delete(firstKey);
    }
    TRANSLATION_CACHE.set(cacheKey, val);
  };

  // 1. Primary fast neural Google Translate (works reliably for all 14 languages including EN<->BN<->HI)
  const gFast = await translateViaGoogleFast(clean, source || 'auto', target);
  if (gFast && (gFast.toLowerCase() !== clean.toLowerCase() || hasExpectedTargetScript(gFast, target))) {
    saveCache(gFast);
    return { translated: gFast, engine: 'google-neural' };
  }

  // 2. Gemini AI (when configured)
  if (GEMINI_API_KEY) {
    const gem = await translateViaGemini(clean, detected, target);
    if (gem) {
      saveCache(gem);
      return { translated: gem, engine: 'gemini-flash' };
    }
  }

  // 3. MyMemory cloud fallback (strictly verified for target script)
  const mm = await translateViaMyMemory(clean, detected, target);
  if (mm) {
    saveCache(mm);
    return { translated: mm, engine: 'mymemory-cloud' };
  }

  return { translated: clean, engine: 'fallback' };
}

function fetchTtsMp3(text, lang) {
  return new Promise((resolve) => {
    const cleanText = String(text || '').trim().slice(0, 200);
    const tl = String(lang || 'en').replace(/[^a-zA-Z-]/g, '').slice(0, 10) || 'en';
    if (!cleanText) return resolve(null);
    const key = `${tl}|${cleanText}`;
    if (TTS_AUDIO_CACHE.has(key)) return resolve(TTS_AUDIO_CACHE.get(key));

    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(cleanText)}`;
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36',
        'Referer': 'https://translate.google.com/'
      }
    }, (resp) => {
      if (resp.statusCode !== 200) {
        resp.resume();
        return resolve(null);
      }
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (buf.length > 200) {
          if (TTS_AUDIO_CACHE.size >= 250) {
            const firstKey = TTS_AUDIO_CACHE.keys().next().value;
            if (firstKey) TTS_AUDIO_CACHE.delete(firstKey);
          }
          TTS_AUDIO_CACHE.set(key, buf);
          return resolve(buf);
        }
        resolve(null);
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(4000, () => { req.destroy(); resolve(null); });
  });
}

async function synthesizeSarvamTTS(text, lang) {
  if (!SARVAM_API_KEY) return null;
  const langMap = { bn: 'bn-IN', en: 'en-IN', hi: 'hi-IN', te: 'te-IN', ta: 'ta-IN', mr: 'mr-IN' };
  const body = JSON.stringify({
    inputs: [String(text).slice(0, 480)],
    target_language_code: langMap[lang] || 'en-IN',
    speaker: 'meera',
    model: 'bulbul:v1'
  });
  try {
    const res = await httpsJsonRequest('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': SARVAM_API_KEY,
        'Content-Length': Buffer.byteLength(body)
      }
    }, body);
    return res.data?.audios?.[0] || null; // base64 wav
  } catch (_) {
    return null;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 12 * 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const IS_PROD = process.env.NODE_ENV === 'production';

function getSecurityHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)',
    ...extra
  };
}

function sendCompressed(req, res, status, headers, dataBuf) {
  const buf = Buffer.isBuffer(dataBuf) ? dataBuf : Buffer.from(String(dataBuf), 'utf8');
  const acceptsGzip = req && /\bgzip\b/i.test(String(req.headers?.['accept-encoding'] || ''));
  if (acceptsGzip && buf.length >= 1024) {
    zlib.gzip(buf, { level: 3 }, (err, gz) => {
      if (err || !gz || res.headersSent) {
        if (!res.headersSent) {
          res.writeHead(status, getSecurityHeaders(headers));
          res.end(buf);
        }
        return;
      }
      res.writeHead(status, getSecurityHeaders({
        ...headers,
        'Content-Encoding': 'gzip',
        'Vary': 'Accept-Encoding',
        'Content-Length': gz.length
      }));
      res.end(gz);
    });
    return;
  }
  res.writeHead(status, getSecurityHeaders({ ...headers, 'Content-Length': buf.length }));
  res.end(buf);
}

function sendJson(res, status, obj) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, getSecurityHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }));
  res.end(payload);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function serveStatic(req, res, pathname) {
  let safePath = pathname === '/' ? '/index.html' : pathname;
  if (safePath === '/manifest.webmanifest') safePath = '/manifest.json';
  const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  const reqExt = path.extname(safePath).toLowerCase();
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      // Missing static asset files should return 404 rather than HTML
      if (reqExt && reqExt !== '.html') {
        res.writeHead(404, getSecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
        return res.end('Not found');
      }
      // SPA fallback to index.html for clean routes like /room/BCT-2026, /b2b, /b2m, /admin
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, html) => {
        if (err2) {
          res.writeHead(404);
          return res.end('Not found');
        }
        return sendCompressed(req, res, 200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        }, html);
      });
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const isManifest = safePath === '/manifest.json' || ext === '.webmanifest';
    const isSw = safePath === '/sw.js';
    const contentType = isManifest
      ? 'application/manifest+json; charset=utf-8'
      : (MIME[ext] || 'application/octet-stream');
    const isImage = (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.svg' || ext === '.ico');
    const isCompressible = (ext === '.html' || ext === '.css' || ext === '.js' || ext === '.json' || ext === '.svg' || ext === '.webmanifest');
    const extraHeaders = {
      'Content-Type': contentType,
      'Cache-Control': isImage ? 'public, max-age=86400' : 'no-cache, no-store, must-revalidate'
    };
    if (!isImage) {
      extraHeaders['Pragma'] = 'no-cache';
      extraHeaders['Expires'] = '0';
    }
    if (isSw) extraHeaders['Service-Worker-Allowed'] = '/';
    if (isCompressible) {
      return sendCompressed(req, res, 200, extraHeaders, data);
    }
    res.writeHead(200, getSecurityHeaders(extraHeaders));
    res.end(data);
  });
}

const btalk = createBTalkModule({
  readJsonBody,
  sendJson,
  getSecurityHeaders,
  translateTextServer,
  synthesizeSarvamTTS,
  rooms
});

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, getSecurityHeaders());
    return res.end();
  }

  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const parsed = new URL(req.url, `${proto}://${req.headers.host || 'localhost'}`);
  const pathname = parsed.pathname;

  // 1. Server status, health check & network info (Render Health Check -> /health)
  if ((pathname === '/health' || pathname === '/api/health') && req.method === 'GET') {
    const ice = getIceServers();
    const envPublicUrl = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
    const liveHttpsUrl = proto === 'https' && req.headers.host
      ? `https://${req.headers.host}`
      : (envPublicUrl.startsWith('https://') ? envPublicUrl : null);
    return sendJson(res, 200, {
      ok: true,
      status: 'healthy',
      env: IS_PROD ? 'production' : 'development',
      https: proto === 'https',
      uptimeSec: Math.round(process.uptime()),
      product: 'BMeet & BTalk by Bright Career Technology Pvt. Ltd.',
      activeRooms: rooms.size,
      lanIp: getLocalIPv4(),
      port: PORT,
      publicUrl: liveHttpsUrl,
      turnConfigured: ice.turnConfigured,
      voiceAiMode: SARVAM_API_KEY ? 'sarvam-neural' : (GEMINI_API_KEY ? 'gemini-flash' : 'hybrid-cloud-instant'),
      btalkEnabled: true,
      smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
      database: btalk?.store?.pgConnected ? 'netlify-postgres' : 'local-json',
      postgresConnected: Boolean(btalk?.store?.pgConnected),
      postgresHydrated: Boolean(btalk?.store?.pgHydrated),
      postgresLastSyncedAt: btalk?.store?.pgLastSyncedAt || null,
      dbCounts: {
        users: (btalk?.store?.db?.users || []).length,
        savedContacts: (btalk?.store?.db?.savedContacts || []).length,
        conversations: (btalk?.store?.db?.conversations || []).length,
        messages: (btalk?.store?.db?.messages || []).length
      }
    });
  }

  // 1b. Dynamic WebRTC ICE Servers (Public STUN + Env-Configured TURN credentials)
  if (pathname === '/api/ice-config' && req.method === 'GET') {
    return sendJson(res, 200, getIceServers());
  }

  // 1b-2. Live App Version Endpoint for Pull-to-Refresh & Auto-Update on the SAME Link
  if (pathname === '/api/app-version' && req.method === 'GET') {
    let version = '5.4';
    let versionCode = 40;
    try {
      const gradleTxt = fs.readFileSync(path.join(__dirname, 'android', 'app', 'build.gradle'), 'utf8');
      const vm = gradleTxt.match(/versionName\s+"([^"]+)"/);
      const cm = gradleTxt.match(/versionCode\s+(\d+)/);
      if (vm && vm[1]) version = vm[1];
      if (cm && cm[1]) versionCode = Number(cm[1]);
    } catch (_) {}
    return sendJson(res, 200, {
      ok: true,
      version,
      versionCode,
      btalkDownloadPath: `/download/BTalk-v${version}.apk`,
      bmeetDownloadPath: `/download/BMeet-v${version}.apk`,
      publicBtalkUrl: 'https://github.com/BMeet1983/BMeet/raw/main/releases/BTalk-latest.apk',
      publicBmeetUrl: 'https://github.com/BMeet1983/BMeet/raw/main/releases/BMeet-latest.apk'
    });
  }

  // 1b-3. Real Neural MP3 TTS Audio Proxy (Ensures crystal-clear translated voice on ALL Android phones & browsers!)
  if (pathname === '/api/tts' && req.method === 'GET') {
    const text = parsed.searchParams.get('text') || '';
    const lang = parsed.searchParams.get('lang') || 'en';
    const mp3 = await fetchTtsMp3(text, lang);
    if (!mp3) {
      res.writeHead(404, getSecurityHeaders({ 'Content-Type': 'text/plain' }));
      return res.end('TTS unavailable');
    }
    res.writeHead(200, getSecurityHeaders({
      'Content-Type': 'audio/mpeg',
      'Content-Length': mp3.length,
      'Cache-Control': 'public, max-age=86400'
    }));
    return res.end(mp3);
  }

  // 1c. Direct Latest Android APK Downloads (Unique versioned filename prevents Android Downloads mixing old & new APKs!)
  if (
    (/^\/download\/(bmeet|btalk)(?:-latest|-v[0-9.]+)?\.apk$/i.test(pathname)) &&
    (req.method === 'GET' || req.method === 'HEAD')
  ) {
    const isBTalk = /^\/download\/btalk/i.test(pathname);
    const apkCandidates = isBTalk
      ? [
          path.join(__dirname, 'android', 'app', 'build', 'outputs', 'apk', 'btalk', 'debug', 'app-btalk-debug.apk'),
          path.join(__dirname, 'releases', 'BTalk-latest.apk')
        ]
      : [
          path.join(__dirname, 'android', 'app', 'build', 'outputs', 'apk', 'bmeet', 'debug', 'app-bmeet-debug.apk'),
          path.join(__dirname, 'releases', 'BMeet-latest.apk'),
          path.join(__dirname, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
        ];
    const apkFile = apkCandidates.find((p) => fs.existsSync(p));
    if (!apkFile) {
      const fallbackUrl = isBTalk
        ? 'https://github.com/BMeet1983/BMeet/raw/main/releases/BTalk-latest.apk'
        : 'https://github.com/BMeet1983/BMeet/raw/main/releases/BMeet-latest.apk';
      res.writeHead(302, getSecurityHeaders({ Location: fallbackUrl, 'Cache-Control': 'no-cache' }));
      return res.end();
    }
    let verTag = 'latest';
    try {
      const gradleTxt = fs.readFileSync(path.join(__dirname, 'android', 'app', 'build.gradle'), 'utf8');
      const m = gradleTxt.match(/versionName\s+"([^"]+)"/);
      if (m && m[1]) verTag = `v${m[1]}`;
    } catch (_) {}
    const stat = fs.statSync(apkFile);
    const outName = isBTalk ? `BTalk-${verTag}.apk` : `BMeet-${verTag}.apk`;
    res.writeHead(200, getSecurityHeaders({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${outName}"`,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    }));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(apkFile).pipe(res);
    return;
  }

  // 1d. Clean Branded 1-Tap App Download Landing Pages (/get-bmeet & /get-btalk)
  if (/^\/get-(bmeet|btalk)\/?$/i.test(pathname) && req.method === 'GET') {
    const isBTalk = /^\/get-btalk/i.test(pathname);
    let verTag = 'latest';
    try {
      const gradleTxt = fs.readFileSync(path.join(__dirname, 'android', 'app', 'build.gradle'), 'utf8');
      const m = gradleTxt.match(/versionName\s+"([^"]+)"/);
      if (m && m[1]) verTag = `v${m[1]}`;
    } catch (_) {}
    const appName = isBTalk ? 'BTalk' : 'BMeet';
    const appSub = isBTalk
      ? 'Multilingual Chat, Voice & Video Calling App'
      : 'HD Video Meetings & Live Many-to-Many Voice Translation';
    const dlPath = isBTalk ? `/download/BTalk-${verTag}.apk` : `/download/BMeet-${verTag}.apk`;
    const logoPath = isBTalk ? '/btalk-logo.png' : '/icon-192.png';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Download ${appName} (${verTag}) — Bright Career Technology</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,-apple-system,sans-serif;background:linear-gradient(160deg,#0A1F44,#1E1B4B);color:#fff;}
    .card{width:100%;max-width:400px;background:rgba(15,23,42,0.88);border:1px solid rgba(255,255,255,0.14);border-radius:22px;padding:26px 22px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.45);}
    .logo{width:76px;height:76px;border-radius:18px;object-fit:cover;margin:0 auto 12px;display:block;background:#fff;padding:4px;}
    h1{margin:0 0 6px;font-size:1.45rem;}
    .sub{margin:0 0 18px;font-size:0.88rem;color:#CBD5E1;line-height:1.45;}
    .btn{display:block;width:100%;box-sizing:border-box;padding:14px 16px;border-radius:14px;background:linear-gradient(135deg,#4F46E5,#F59E0B);color:#fff;font-weight:800;font-size:1rem;text-decoration:none;box-shadow:0 10px 24px rgba(79,70,229,0.42);}
    .note{margin-top:14px;font-size:0.76rem;color:#94A3B8;}
  </style>
</head>
<body>
  <div class="card">
    <img class="logo" src="${logoPath}" alt="${appName}" />
    <h1>Download ${appName} ${verTag}</h1>
    <p class="sub">${appSub}<br/>By Bright Career Technology Pvt. Ltd.</p>
    <a class="btn" id="dlBtn" href="${dlPath}">⬇️ Download ${appName} APK (${verTag})</a>
    <p class="note">Your download will start automatically in a moment. Tap the button above if it does not start.</p>
  </div>
  <script>setTimeout(function(){ window.location.href = ${JSON.stringify(dlPath)}; }, 450);</script>
</body>
</html>`;
    res.writeHead(200, getSecurityHeaders({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }));
    return res.end(html);
  }

  // 2. Real-Time Room SSE Stream (WebRTC signaling + room events)
  if (pathname === '/api/room/stream' && req.method === 'GET') {
    const roomCode = sanitizeRoomCode(parsed.searchParams.get('room'));
    const peerId = String(parsed.searchParams.get('peerId') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const name = String(parsed.searchParams.get('name') || 'Guest').slice(0, 40);
    const speakLang = parsed.searchParams.get('speakLang') || 'bn';
    const listenLang = parsed.searchParams.get('listenLang') || 'en';
    const rawAssist = parsed.searchParams.get('assistMode') || 'standard';
    const assistMode = ['standard', 'text-assist', 'voice-assist'].includes(rawAssist) ? rawAssist : 'standard';

    if (!peerId) return sendJson(res, 400, { error: 'peerId required' });

    const room = getOrCreateRoom(roomCode);

    res.writeHead(200, getSecurityHeaders({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    }));
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const isFirst = room.participants.size === 0;
    const role = isFirst ? 'host' : 'participant';

    // Allow host to pre-enable Waiting Room from Green Room on initial room creation
    if (isFirst && parsed.searchParams.get('waitingRoom') === '1') {
      room.waitingRoomEnabled = true;
    }

    // Check if room is locked (non-hosts blocked)
    if (!isFirst && room.locked) {
      sendSSE(res, 'room-locked', { message: 'This BMeet room is currently locked by the host.' });
      return res.end();
    }

    const peerObj = {
      id: peerId,
      name,
      speakLang,
      listenLang,
      assistMode,
      role,
      mic: true,
      cam: true,
      hand: false,
      screenSharing: false,
      networkQuality: 'good',
      joinedAt: new Date().toISOString(),
      res
    };

    // Waiting Room Lobby flow
    if (!isFirst && room.waitingRoomEnabled) {
      room.waiting.set(peerId, peerObj);
      sendSSE(res, 'waiting-room', { roomId: room.id, message: 'Waiting for the BMeet host to admit you...' });
      if (room.hostId) {
        sendToPeer(room, room.hostId, 'lobby-knock', {
          id: peerId,
          name,
          speakLang,
          listenLang
        });
      }
    } else {
      admitPeerToRoom(room, peerObj);
    }

    const keepAlive = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (_) {}
    }, 10000);

    req.on('close', () => {
      clearInterval(keepAlive);
      room.waiting.delete(peerId);
      const removed = room.participants.get(peerId);
      if (removed) {
        room.participants.delete(peerId);
        const rec = room.attendance.find((a) => a.peerId === peerId && !a.leftAt);
        if (rec) rec.leftAt = new Date().toISOString();

        // Reassign host if host left
        if (room.hostId === peerId) {
          const next = room.participants.values().next().value;
          if (next) {
            next.role = 'host';
            room.hostId = next.id;
            broadcastRoom(room, 'host-changed', { hostId: next.id, hostName: next.name });
          } else {
            room.hostId = null;
          }
        }
        broadcastRoom(room, 'peer-left', {
          peerId,
          name: removed.name,
          participants: Array.from(room.participants.values()).map(serializeParticipant)
        });
      }
    });
    return;
  }

  // 3. WebRTC Signaling (offer / answer / ice-candidate)
  if (pathname === '/api/room/signal' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const room = getOrCreateRoom(body.room);
      sendToPeer(room, body.to, 'webrtc-signal', {
        from: body.from,
        signalType: body.signalType,
        payload: body.payload
      });
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // 4. Room Events (chat, polls, reactions, hand, voice-speech, host controls, breakout)
  if (pathname === '/api/room/event' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const room = getOrCreateRoom(body.room);
      const sender = room.participants.get(body.peerId);
      const type = body.type;

      if (type === 'media-state' && sender) {
        if (typeof body.mic === 'boolean') sender.mic = body.mic;
        if (typeof body.cam === 'boolean') sender.cam = body.cam;
        if (typeof body.hand === 'boolean') sender.hand = body.hand;
        if (typeof body.screenSharing === 'boolean') sender.screenSharing = body.screenSharing;
        if (['good', 'fair', 'weak'].includes(body.networkQuality)) sender.networkQuality = body.networkQuality;
        if (body.speakLang) sender.speakLang = body.speakLang;
        if (body.listenLang) sender.listenLang = body.listenLang;
        if (['standard', 'text-assist', 'voice-assist'].includes(body.assistMode)) sender.assistMode = body.assistMode;
        broadcastRoom(room, 'participants-updated', {
          participants: Array.from(room.participants.values()).map(serializeParticipant),
          spotlightId: room.spotlightId
        });
      } else if (type === 'chat' && sender) {
        const msg = {
          id: 'm-' + Date.now(),
          peerId: sender.id,
          author: sender.name,
          lang: sender.speakLang,
          text: String(body.text || '').slice(0, 600),
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        room.chat.push(msg);
        if (room.chat.length > 200) room.chat.shift();
        broadcastRoom(room, 'chat', msg);
      } else if (type === 'reaction' && sender) {
        broadcastRoom(room, 'reaction', {
          peerId: sender.id,
          author: sender.name,
          emoji: String(body.emoji || '👍').slice(0, 8)
        });
      } else if (type === 'voice-interim' && sender) {
        // Real-time word-by-word live caption stream as speaker speaks (for Deaf / Non-Speaking Assist Mode)
        const text = String(body.text || '').trim().slice(0, 320);
        const srcLang = body.lang || sender.speakLang || 'bn';
        if (text) {
          broadcastRoom(room, 'voice-interim', {
            peerId: sender.id,
            speaker: sender.name,
            srcLang,
            text,
            ts: Date.now()
          });
        }
      } else if (type === 'voice-speech' && sender) {
        // Real-Time Many-to-Many Live Voice Translation Broadcast!
        // Works for BOTH spoken speech (mouth -> live captions/voice) AND typed speech (non-speaking user typing -> translated spoken voice!)
        const srcLang = body.lang || sender.speakLang || 'bn';
        const inputMode = body.inputMode === 'typed' ? 'typed' : 'spoken';
        const text = String(body.text || '').trim().slice(0, 450);
        if (!text) return sendJson(res, 200, { ok: true });

        const targetLangs = new Set();
        for (const p of room.participants.values()) {
          if (p.listenLang && p.listenLang !== srcLang) targetLangs.add(p.listenLang);
        }
        // Only add 1 fallback language (English or Bengali) when solo-testing so live voice translation is 3x faster!
        if (targetLangs.size === 0) {
          targetLangs.add(srcLang === 'bn' ? 'en' : 'bn');
        }

        const translations = { [srcLang]: text };
        await Promise.all(
          Array.from(targetLangs).map(async (tgt) => {
            const tr = await translateTextServer(text, srcLang, tgt);
            translations[tgt] = tr.translated;
          })
        );

        const speechEvent = {
          id: 'sp-' + Date.now(),
          peerId: sender.id,
          speaker: sender.name,
          srcLang,
          inputMode,
          originalText: text,
          translations,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };

        // Also capture into Auto Meeting Notes!
        const note = {
          time: speechEvent.time,
          speaker: sender.name,
          type: inputMode === 'typed' ? 'Type-to-Voice' : 'Voice AI',
          text: `[${srcLang.toUpperCase()}] ${text}${translations.en && srcLang !== 'en' ? ' → (EN: ' + translations.en + ')' : ''}`
        };
        room.notes.push(note);
        if (room.notes.length > 200) room.notes.shift();

        broadcastRoom(room, 'voice-speech', speechEvent);
        broadcastRoom(room, 'note-added', note);
        return sendJson(res, 200, { ok: true, speechEvent });
      } else if (type === 'poll-create' && sender) {
        const poll = {
          id: 'poll-' + Date.now(),
          question: String(body.question || '').slice(0, 180),
          createdBy: sender.name,
          options: (body.options || []).slice(0, 5).map((opt, idx) => ({
            id: 'opt-' + idx,
            text: String(opt).slice(0, 80),
            votes: 0
          }))
        };
        if (poll.question && poll.options.length >= 2) {
          room.polls.unshift(poll);
          broadcastRoom(room, 'polls-updated', { polls: room.polls });
        }
      } else if (type === 'poll-vote') {
        const poll = room.polls.find((p) => p.id === body.pollId);
        const opt = poll?.options.find((o) => o.id === body.optionId);
        if (opt) {
          opt.votes += 1;
          broadcastRoom(room, 'polls-updated', { polls: room.polls });
        }
      } else if (type === 'note-add' && sender) {
        const note = {
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          speaker: sender.name,
          type: body.noteType || 'Action',
          text: String(body.text || '').slice(0, 400)
        };
        if (note.text) {
          room.notes.push(note);
          broadcastRoom(room, 'note-added', note);
        }
      } else if (type === 'host-action' && sender && sender.role === 'host') {
        const action = body.action;
        if (action === 'mute-all') {
          for (const p of room.participants.values()) {
            if (p.id !== sender.id) p.mic = false;
          }
          broadcastRoom(room, 'host-command', { action: 'mute-all', by: sender.name }, sender.id);
          broadcastRoom(room, 'participants-updated', {
            participants: Array.from(room.participants.values()).map(serializeParticipant),
            spotlightId: room.spotlightId
          });
        } else if (action === 'toggle-lock') {
          room.locked = !room.locked;
          broadcastRoom(room, 'room-settings', { locked: room.locked, waitingRoomEnabled: room.waitingRoomEnabled });
        } else if (action === 'toggle-lobby') {
          room.waitingRoomEnabled = !room.waitingRoomEnabled;
          broadcastRoom(room, 'room-settings', { locked: room.locked, waitingRoomEnabled: room.waitingRoomEnabled });
        } else if (action === 'admit-guest') {
          const guest = room.waiting.get(body.targetPeerId);
          if (guest) {
            room.waiting.delete(body.targetPeerId);
            admitPeerToRoom(room, guest);
          }
        } else if (action === 'admit-all') {
          for (const [gid, guest] of Array.from(room.waiting.entries())) {
            room.waiting.delete(gid);
            admitPeerToRoom(room, guest);
          }
        } else if (action === 'deny-guest') {
          const guest = room.waiting.get(body.targetPeerId);
          if (guest) {
            sendSSE(guest.res, 'lobby-denied', { message: 'The host declined your request to join.' });
            try { guest.res.end(); } catch (_) {}
            room.waiting.delete(body.targetPeerId);
          }
        } else if (action === 'spotlight') {
          room.spotlightId = room.spotlightId === body.targetPeerId ? null : body.targetPeerId;
          broadcastRoom(room, 'participants-updated', {
            participants: Array.from(room.participants.values()).map(serializeParticipant),
            spotlightId: room.spotlightId
          });
        } else if (action === 'kick') {
          const victim = room.participants.get(body.targetPeerId);
          if (victim && victim.id !== sender.id) {
            sendSSE(victim.res, 'host-command', { action: 'kicked', by: sender.name });
            try { victim.res.end(); } catch (_) {}
            room.participants.delete(victim.id);
            broadcastRoom(room, 'peer-left', {
              peerId: victim.id,
              name: victim.name,
              participants: Array.from(room.participants.values()).map(serializeParticipant)
            });
          }
        }
      } else if (type === 'breakout-join' && sender) {
        for (const br of room.breakoutRooms) {
          br.members = br.members.filter((m) => m.id !== sender.id);
          if (br.id === body.breakoutId) {
            br.members.push({ id: sender.id, name: sender.name });
          }
        }
        broadcastRoom(room, 'breakouts-updated', { breakoutRooms: room.breakoutRooms });
      }

      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // 5. Direct Translate API (and optional Sarvam TTS audio synthesis)
  if (pathname === '/api/translate' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await translateTextServer(body.text, body.source || 'bn', body.target || 'en');
      let audioBase64 = null;
      if (body.wantAudio && SARVAM_API_KEY) {
        audioBase64 = await synthesizeSarvamTTS(result.translated, body.target || 'en');
      }
      return sendJson(res, 200, { ...result, audioBase64 });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // 6. Attendance CSV Download
  if (pathname === '/api/room/attendance' && req.method === 'GET') {
    const roomCode = sanitizeRoomCode(parsed.searchParams.get('room'));
    const room = getOrCreateRoom(roomCode);
    const header = 'Name,Role,Speak Language,Listen Language,Joined At,Left At\n';
    const rows = room.attendance.map((a) =>
      `"${a.name.replace(/"/g, '""')}",${a.role},${a.speakLang},${a.listenLang},${a.joinedAt},${a.leftAt || 'Active'}`
    ).join('\n');
    res.writeHead(200, getSecurityHeaders({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="BMeet_${room.id}_Attendance.csv"`
    }));
    return res.end(header + rows);
  }

  // 6b. Bimi Connect / BTalk Unified Module Routes (/api/btalk/*)
  if (pathname.startsWith('/api/btalk/')) {
    const handled = await btalk.handleRequest(req, res, parsed);
    if (handled !== false) return;
  }

  // Return JSON 404 for unknown API paths; SPA fallback to index.html for all room URLs (/room/:id, /?room=:id)
  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { error: 'API route not found' });
  }

  // 7. Static files & direct room SPA routes (/room/BCT-2026 -> index.html)
  return serveStatic(req, res, pathname);
});

function admitPeerToRoom(room, peerObj) {
  if (room.participants.size === 0) {
    peerObj.role = 'host';
    room.hostId = peerObj.id;
  }
  room.participants.set(peerObj.id, peerObj);
  room.attendance.push({
    peerId: peerObj.id,
    name: peerObj.name,
    role: peerObj.role,
    speakLang: peerObj.speakLang,
    listenLang: peerObj.listenLang,
    joinedAt: peerObj.joinedAt,
    leftAt: null
  });

  // Send complete room snapshot to joining peer
  sendSSE(peerObj.res, 'room-joined', {
    roomId: room.id,
    self: serializeParticipant(peerObj),
    participants: Array.from(room.participants.values()).map(serializeParticipant),
    waiting: peerObj.role === 'host'
      ? Array.from(room.waiting.values()).map((w) => ({ id: w.id, name: w.name, speakLang: w.speakLang, listenLang: w.listenLang }))
      : [],
    locked: room.locked,
    waitingRoomEnabled: room.waitingRoomEnabled,
    spotlightId: room.spotlightId,
    chat: room.chat,
    polls: room.polls,
    notes: room.notes,
    breakoutRooms: room.breakoutRooms
  });

  // Notify existing peers so they initiate WebRTC offers to the new peer
  broadcastRoom(room, 'peer-joined', {
    peer: serializeParticipant(peerObj),
    participants: Array.from(room.participants.values()).map(serializeParticipant)
  }, peerObj.id);
}

// Proxy-friendly timeouts for Render / Cloud Load Balancers (prevents 502 errors)
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

// Periodically clean up empty idle rooms to keep memory footprint low in production
const roomCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, room] of rooms.entries()) {
    if (room.participants.size === 0 && room.waiting.size === 0 && room.createdAt < cutoff) {
      rooms.delete(id);
    }
  }
}, 10 * 60 * 1000);
roomCleanupTimer.unref();

function startServer(port, retriesLeft = 10) {
  PORT = port;
  const allowRetry = !process.env.PORT && !IS_PROD && retriesLeft > 0;
  const onError = (err) => {
    server.removeListener('listening', onListening);
    if (err.code === 'EADDRINUSE' && allowRetry) {
      console.log(`Port ${port} is busy, trying port ${port + 1}...`);
      startServer(port + 1, retriesLeft - 1);
    } else {
      throw err;
    }
  };
  const onListening = () => {
    server.removeListener('error', onError);
    const ip = getLocalIPv4();
    console.log(`BMeet Server (Bright Career Technology Pvt. Ltd.) running [${IS_PROD ? 'production' : 'dev'}]:`);
    console.log(`  Local PC:     http://localhost:${PORT}`);
    console.log(`  Mobile Wi-Fi: http://${ip}:${PORT}`);
  };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '0.0.0.0');
}

function gracefulShutdown(signal) {
  console.log(`\nReceived ${signal}. Closing BMeet server cleanly...`);
  clearInterval(roomCleanupTimer);
  btalk.shutdown();
  for (const room of rooms.values()) {
    for (const p of room.participants.values()) {
      try { p.res.end(); } catch (_) {}
    }
    for (const g of room.waiting.values()) {
      try { g.res.end(); } catch (_) {}
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

if (require.main === module) {
  startServer(PORT);
}

module.exports = { server, btalk, startServer };
