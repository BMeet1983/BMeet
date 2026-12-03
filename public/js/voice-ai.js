/* BMeet Real-Time Many-to-Many Live Voice Translator Engine
   Supports Ram (EN), Shyam (BN), Jadu (HI), Madhu (TE), Tamil & Marathi + Dynamic Audio Ducking */

const VOICE_LANGS = {
  bn: { name: 'বাংলা', code: 'BN', bcp47: 'bn-IN' },
  en: { name: 'English', code: 'EN', bcp47: 'en-IN' },
  hi: { name: 'हिन्दी', code: 'HI', bcp47: 'hi-IN' },
  te: { name: 'తెలుగు', code: 'TE', bcp47: 'te-IN' },
  ta: { name: 'தமிழ்', code: 'TA', bcp47: 'ta-IN' },
  mr: { name: 'मराठी', code: 'MR', bcp47: 'mr-IN' }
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

  speakTranslated(text, langCode, base64Audio = null) {
    if (!this.ttsEnabled || !text) return;

    // If server returned Sarvam AI Neural TTS audio, play it directly with ducking!
    if (base64Audio) {
      BMeetRTC.setAudioDucking(true);
      const audio = new Audio('data:audio/wav;base64,' + base64Audio);
      audio.onended = () => BMeetRTC.setAudioDucking(false);
      audio.onerror = () => BMeetRTC.setAudioDucking(false);
      audio.play().catch(() => BMeetRTC.setAudioDucking(false));
      return;
    }

    // Built-in Browser SpeechSynthesis fallback (works immediately with zero API keys!)
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const bcp = VOICE_LANGS[langCode]?.bcp47 || 'en-IN';
      utter.lang = bcp;
      utter.rate = 1.02;

      const voices = window.speechSynthesis.getVoices();
      const match = voices.find((v) => v.lang.toLowerCase().startsWith(langCode)) ||
                    voices.find((v) => v.lang.toLowerCase().includes(bcp.toLowerCase()));
      if (match) utter.voice = match;

      utter.onstart = () => BMeetRTC.setAudioDucking(true);
      utter.onend = () => BMeetRTC.setAudioDucking(false);
      utter.onerror = () => BMeetRTC.setAudioDucking(false);
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  },

  startRecognition(getSpeakLangFn, onPhraseCapturedFn) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast('Use Chrome/Edge for live mic speech recognition — or type in the bar below to test translation!');
      return false;
    }
    this.stopRecognition();
    this.recognition = new SR();
    this.recognition.continuous = true;
    this.recognition.interimResults = false;
    this.recognition.lang = VOICE_LANGS[getSpeakLangFn()]?.bcp47 || 'bn-IN';

    this.recognition.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      if (last && last.isFinal) {
        const phrase = last[0]?.transcript?.trim();
        if (phrase) onPhraseCapturedFn(phrase, getSpeakLangFn());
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
    if (this.recognition) {
      try { this.recognition.stop(); } catch (_) {}
      this.recognition = null;
    }
  },

  async translateDirect(text, source, target, wantAudio = false) {
    if (!text || source === target) return { translated: text, audioBase64: null };
    try {
      const r = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, source, target, wantAudio })
      });
      if (r.ok) return await r.json();
    } catch (_) {}
    return { translated: text, audioBase64: null };
  }
};
