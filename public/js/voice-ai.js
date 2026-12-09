/* BMeet Real-Time Many-to-Many Live Voice Translator Engine
   Supports Ram (EN), Shyam (BN), Jadu (HI), Madhu (TE), Tamil & Marathi + Dynamic Audio Ducking */

const VOICE_LANGS = {
  bn: { name: 'বাংলা', code: 'BN', bcp47: 'bn-IN' },
  en: { name: 'English', code: 'EN', bcp47: 'en-IN' },
  hi: { name: 'हिन्दी', code: 'HI', bcp47: 'hi-IN' },
  te: { name: 'తెలుగు', code: 'TE', bcp47: 'te-IN' },
  ta: { name: 'தமிழ்', code: 'TA', bcp47: 'ta-IN' },
  mr: { name: 'मराठी', code: 'MR', bcp47: 'mr-IN' },
  gu: { name: 'ગુજરાતી', code: 'GU', bcp47: 'gu-IN' },
  kn: { name: 'ಕನ್ನಡ', code: 'KN', bcp47: 'kn-IN' },
  ml: { name: 'മലയാളം', code: 'ML', bcp47: 'ml-IN' },
  pa: { name: 'ਪੰਜਾਬੀ', code: 'PA', bcp47: 'pa-IN' },
  ur: { name: 'اردو', code: 'UR', bcp47: 'ur-IN' },
  es: { name: 'Español', code: 'ES', bcp47: 'es-ES' },
  fr: { name: 'Français', code: 'FR', bcp47: 'fr-FR' },
  ar: { name: 'العربية', code: 'AR', bcp47: 'ar-SA' }
};

// One-Tap Quick Phrases for Non-Speaking / Speech-Impaired Callers (translated live to the other person's language!)
const ASSIST_QUICK_PHRASES = {
  bn: [
    'হ্যালো, আমি শুনতে পাচ্ছি।',
    'আমি লিখে উত্তর দিচ্ছি, দয়া করে অপেক্ষা করুন।',
    'দয়া করে একটু ধীরে বলুন।',
    'হ্যাঁ, আমি একমত।',
    'না, এখন নয়।',
    'ধন্যবাদ!'
  ],
  en: [
    'Hello, I can hear you clearly.',
    'I am typing my reply, please give me a moment.',
    'Please speak a little slowly.',
    'Yes, I agree.',
    'No, not right now.',
    'Thank you!'
  ],
  hi: [
    'नमस्ते, मैं आपको सुन पा रहा हूँ।',
    'मैं टाइप करके जवाब दे रहा हूँ, कृपया थोड़ा रुकें।',
    'कृपया थोड़ा धीरे बोलें।',
    'हाँ, मैं सहमत हूँ।',
    'नहीं, अभी नहीं।',
    'धन्यवाद!'
  ],
  te: [
    'నమస్కారం, నేను మిమ్మల్ని వినగలుగుతున్నాను.',
    'నేను టైప్ చేసి సమాధానం ఇస్తున్నాను, దయచేసి వేచి ఉండండి.',
    'దయచేసి కొంచెం నెమ్మదిగా మాట్లాడండి.',
    'అవును, నేను అంగీకరిస్తున్నాను.',
    'కాదు, ఇప్పుడు కాదు.',
    'ధన్యవాదాలు!'
  ],
  ta: [
    'வணக்கம், என்னால் உங்களைக் கேட்க முடிகிறது.',
    'நான் தட்டச்சு செய்து பதிலளிக்கிறேன், சிறிது காத்திருக்கவும்.',
    'தயவுசெய்து சற்று மெதுவாகப் பேசுங்கள்.',
    'ஆம், நான் ஒப்புக்கொள்கிறேன்.',
    'இல்லை, இப்போது இல்லை.',
    'நன்றி!'
  ],
  mr: [
    'नमस्कार, मला तुमचा आवाज येत आहे.',
    'मी टाईप करून उत्तर देत आहे, कृपया थोडा वेळ थांबा.',
    'कृपया थोडे हळू बोला.',
    'होय, मी सहमत आहे.',
    'नाही, आत्ता नाही.',
    'धन्यवाद!'
  ]
};

const DEMO_PARTICIPANTS = [
  { id: 'demo-ram', name: 'Ram (Client)', speakLang: 'en', listenLang: 'en', color: '#2563EB', initials: 'RA' },
  { id: 'demo-jadu', name: 'Jadu (Sales)', speakLang: 'hi', listenLang: 'hi', color: '#D97706', initials: 'JA' },
  { id: 'demo-madhu', name: 'Madhu (Tech)', speakLang: 'te', listenLang: 'te', color: '#DB2777', initials: 'MA' }
];

const DEMO_TURNS = [
  {
    speakerId: 'self',
    speaker: 'Shyam (Host)',
    lang: 'bn',
    text: 'সবাইকে নমস্কার! ব্রাইট ক্যারিয়ার টেকনোলজির বি-মিট লাইভ সেশনে স্বাগতম।'
  },
  {
    speakerId: 'self',
    speaker: 'Shyam (Host)',
    lang: 'bn',
    text: 'আমি বাংলায় কথা বলছি, আর আপনারা সবাই ইংরেজি, হিন্দি বা তেলুগুতে লাইভ শুনতে পাচ্ছেন।'
  },
  {
    speakerId: 'demo-ram',
    speaker: 'Ram (Client)',
    lang: 'en',
    text: "Yes! I can hear you crystal clear in English. Let's review our Q3 sales targets."
  },
  {
    speakerId: 'demo-jadu',
    speaker: 'Jadu (Sales)',
    lang: 'hi',
    text: 'यह वॉइस कन्वर्टर कमाल का है! हमारी हैदराबाद और कोलकाता की टीमें आसानी से साथ काम कर सकती हैं।'
  },
  {
    speakerId: 'demo-madhu',
    speaker: 'Madhu (Tech)',
    lang: 'te',
    text: 'అంగీకరించబడింది! లాంచ్ టైమ్‌లైన్‌ను ఖరారు చేసి, ఈరోజు మీటింగ్ నోట్స్‌ను ఎక్స్‌పోర్ట్ చేద్దాం.'
  }
];

const VoiceAI = {
  recognition: null,
  listening: false,
  ttsEnabled: true,
  demoActive: false,
  demoTimer: null,
  demoStep: 0,
  lastSpokenText: '',
  lastSpokenLang: 'bn',
  _lastInterimSentAt: 0,

  hasNativeSpeech() {
    try {
      return Boolean(window.BMeetNativeVoice && typeof window.BMeetNativeVoice.startListen === 'function' && window.BMeetNativeVoice.isAvailable());
    } catch (_) {
      return false;
    }
  },

  _activeTtsAudio: null,

  isSupportedLang(langCode) {
    return Boolean(langCode && VOICE_LANGS[String(langCode).toLowerCase()]);
  },

  speakTranslated(text, langCode, base64Audio = null, forceSpeak = false) {
    if ((!this.ttsEnabled && !forceSpeak) || !text) return false;
    const normLang = String(langCode || 'en').toLowerCase();
    if (!this.isSupportedLang(normLang)) {
      if (typeof showToast === 'function') {
        const msg = typeof tSite === 'function'
          ? tSite('errTtsUnsupported', { lang: normLang })
          : `Text-to-speech is not supported for ${normLang}`;
        showToast(`⚠️ ${msg}`);
      }
      return false;
    }
    this.lastSpokenText = text;
    this.lastSpokenLang = normLang;

    // Update Screen-Reader ARIA Live Region for Blind / TalkBack / NVDA / VoiceOver users
    const srEl = document.getElementById('bimiSrLive');
    if (srEl) {
      srEl.textContent = '';
      setTimeout(() => { srEl.textContent = text; }, 20);
    }

    // Stop any previous playing translated audio cleanly
    if (this._activeTtsAudio) {
      try {
        this._activeTtsAudio.pause();
        this._activeTtsAudio.src = '';
      } catch (_) {}
      this._activeTtsAudio = null;
    }

    const fallbackBrowserSpeech = () => {
      // Native Android TextToSpeech backup if MP3 proxy cannot play
      try {
        if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.speak === 'function') {
          const bcp = VOICE_LANGS[normLang]?.bcp47 || 'en-IN';
          window.BMeetNativeVoice.speak(text, bcp);
          setTimeout(() => { if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false); }, Math.min(6000, Math.max(1500, text.length * 75)));
          return true;
        }
      } catch (_) {}
      if (!('speechSynthesis' in window)) {
        if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false);
        if (forceSpeak && typeof showToast === 'function') {
          const msg = typeof tSite === 'function'
            ? tSite('errTtsUnsupported', { lang: VOICE_LANGS[normLang]?.name || normLang })
            : `Text-to-speech unavailable for ${normLang}`;
          showToast(`⚠️ ${msg}`);
        }
        return false;
      }
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        const bcp = VOICE_LANGS[normLang]?.bcp47 || 'en-IN';
        utter.lang = bcp;
        utter.rate = 1.0;

        const voices = window.speechSynthesis.getVoices();
        const match = voices.find((v) => v.lang.toLowerCase().startsWith(normLang)) ||
                      voices.find((v) => v.lang.toLowerCase().includes(bcp.toLowerCase()));
        if (match) utter.voice = match;

        utter.onstart = () => { if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(true); };
        utter.onend = () => { if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false); };
        utter.onerror = () => { if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false); };
        window.speechSynthesis.speak(utter);
        return true;
      } catch (_) {
        if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false);
        return false;
      }
    };

    // 1. If server returned Sarvam AI Neural TTS audio, play it directly with ducking!
    if (base64Audio) {
      if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(true);
      const audio = new Audio('data:audio/wav;base64,' + base64Audio);
      this._activeTtsAudio = audio;
      audio.onended = () => { this._activeTtsAudio = null; if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false); };
      audio.onerror = () => { this._activeTtsAudio = null; fallbackBrowserSpeech(); };
      audio.play().catch(() => { this._activeTtsAudio = null; fallbackBrowserSpeech(); });
      return true;
    }

    // 2. Real Server MP3 Neural TTS Proxy (/api/tts) — guarantees crystal-clear Bengali/Hindi/English/Indic voice on ALL Android phones!
    try {
      const cleanSnippet = String(text).trim().slice(0, 195);
      const rawUrl = `/api/tts?lang=${encodeURIComponent(normLang)}&text=${encodeURIComponent(cleanSnippet)}`;
      const resolvedUrl = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.resolveUrl === 'function')
        ? BMeetAndroid.resolveUrl(rawUrl)
        : rawUrl;
      if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(true);
      const audio = new Audio(resolvedUrl);
      this._activeTtsAudio = audio;
      audio.onended = () => {
        this._activeTtsAudio = null;
        if (typeof BMeetRTC !== 'undefined') BMeetRTC.setAudioDucking(false);
      };
      audio.onerror = () => {
        this._activeTtsAudio = null;
        fallbackBrowserSpeech();
      };
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          this._activeTtsAudio = null;
          fallbackBrowserSpeech();
        });
      }
      return true;
    } catch (_) {
      return fallbackBrowserSpeech();
    }
  },

  announceStatus(text, langCode = null, forceAudio = false) {
    if (!text) return;
    const normLang = String(langCode || (typeof getSiteLang === 'function' ? getSiteLang() : 'en')).toLowerCase();
    const srEl = document.getElementById('bimiSrLive');
    if (srEl) {
      srEl.textContent = '';
      setTimeout(() => { srEl.textContent = text; }, 20);
    }
    const voiceGuideOn = (typeof AppState !== 'undefined' && AppState.assistMode === 'voice-assist')
      || localStorage.getItem('btalk_assist_voice_guide') === '1';
    if (!forceAudio && !voiceGuideOn) return;
    const bcp = VOICE_LANGS[normLang]?.bcp47 || 'en-IN';
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.speak === 'function') {
        window.BMeetNativeVoice.speak(text, bcp);
        return;
      }
    } catch (_) {}
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = bcp;
      utter.rate = 1.0;
      const voices = window.speechSynthesis.getVoices();
      const match = voices.find((v) => v.lang.toLowerCase().startsWith(normLang));
      if (match) utter.voice = match;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  },

  repeatLastSpoken() {
    if (!this.lastSpokenText) {
      this.announceStatus('No previous speech to repeat yet.', 'en', true);
      return;
    }
    this.speakTranslated(this.lastSpokenText, this.lastSpokenLang, null, true);
  },

  startRecognition(getSpeakLangFn, onPhraseCapturedFn, onInterimCapturedFn = null) {
    this.stopRecognition();
    const bcp47 = VOICE_LANGS[getSpeakLangFn()]?.bcp47 || 'bn-IN';

    // 1. Native Android SpeechRecognizer Bridge (Works inside Capacitor Android APK where webkitSpeechRecognition is absent!)
    if (this.hasNativeSpeech()) {
      window.__onNativeSpeechFinal = (transcript) => {
        if (!this.listening) return;
        const clean = String(transcript || '').trim();
        if (clean) onPhraseCapturedFn(clean, getSpeakLangFn());
      };
      window.__onNativeSpeechPartial = (interim) => {
        if (!this.listening) return;
        const clean = String(interim || '').trim();
        if (clean && typeof onInterimCapturedFn === 'function') {
          const now = Date.now();
          if (now - this._lastInterimSentAt >= 280) {
            this._lastInterimSentAt = now;
            onInterimCapturedFn(clean, getSpeakLangFn());
          }
        }
      };
      window.__onNativeSpeechError = (errCode) => {
        if (errCode === 'permission-requested' && typeof showToast === 'function') {
          showToast('🎙️ Allow Microphone permission and tap Live Translate again.');
        }
      };
      try {
        this.listening = true;
        window.BMeetNativeVoice.startListen(bcp47, true);
        return true;
      } catch (_) {
        this.listening = false;
      }
    }

    // 2. Browser Web Speech API (Chrome / Edge / Desktop)
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if (typeof showToast === 'function') {
        showToast('🎙️ Speech recognition requires BTalk Android App or Chrome — or type below to speak translated!');
      }
      return false;
    }
    this.recognition = new SR();
    this.recognition.continuous = true;
    this.recognition.interimResults = true;
    this.recognition.lang = bcp47;

    this.recognition.onresult = (event) => {
      let interimBuf = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript?.trim();
        if (!transcript) continue;
        if (res.isFinal) {
          onPhraseCapturedFn(transcript, getSpeakLangFn());
        } else {
          interimBuf += (interimBuf ? ' ' : '') + transcript;
        }
      }
      if (interimBuf && typeof onInterimCapturedFn === 'function') {
        const now = Date.now();
        if (now - this._lastInterimSentAt >= 320) {
          this._lastInterimSentAt = now;
          onInterimCapturedFn(interimBuf, getSpeakLangFn());
        }
      }
    };

    this.recognition.onerror = () => {};
    this.recognition.onend = () => {
      if (this.listening) {
        try {
          this.recognition.lang = VOICE_LANGS[getSpeakLangFn()]?.bcp47 || 'bn-IN';
          this.recognition.start();
        } catch (_) {}
      }
    };

    try {
      this.recognition.start();
      this.listening = true;
      return true;
    } catch (_) {
      return false;
    }
  },

  stopRecognition() {
    this.listening = false;
    try {
      if (window.BMeetNativeVoice && typeof window.BMeetNativeVoice.stopListen === 'function') {
        window.BMeetNativeVoice.stopListen();
      }
    } catch (_) {}
    window.__onNativeSpeechFinal = null;
    window.__onNativeSpeechPartial = null;
    if (this.recognition) {
      try { this.recognition.stop(); } catch (_) {}
      this.recognition = null;
    }
  },

  async translateDirect(text, source, target, wantAudio = false) {
    if (!text) return { ok: false, translated: '', audioBase64: null, error: 'Empty text' };
    if (target && !this.isSupportedLang(target)) {
      return { ok: false, translated: '', audioBase64: null, error: `Unsupported language: ${target}` };
    }
    if (source && source !== 'auto' && source === target) return { ok: true, translated: text, audioBase64: null, engine: 'direct' };
    try {
      const url = (typeof BMeetAndroid !== 'undefined' && typeof BMeetAndroid.resolveUrl === 'function')
        ? BMeetAndroid.resolveUrl('/api/translate')
        : '/api/translate';
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, source, target, wantAudio })
      });
      if (r.ok) {
        const d = await r.json();
        return { ok: true, ...d };
      }
      const errData = await r.json().catch(() => ({}));
      return { ok: false, translated: '', audioBase64: null, error: errData.error || 'Translation request failed' };
    } catch (e) {
      return { ok: false, translated: '', audioBase64: null, error: e?.message || 'Network error' };
    }
  }
};
