# BMeet — HD Video Conferencing & Many-to-Many Live Voice Translator
**Bright Career Technology Private Limited (BCT)**

BMeet is a zero-dependency, production-ready HD WebRTC video conferencing web app and Mobile PWA featuring real-time 6-language voice translation (`EN / বাংলা / हिन्दी / తెలుగు / தமிழ் / मराठी`), glassmorphism dark/light UI, screen sharing presentation mode, live `.txt` transcript export, Waiting Room host security, and STUN/TURN reliability.

---

## 1. Run Locally (Zero `npm install` needed!)
```bash
npm start
```
- **Desktop:** `http://localhost:3001`
- **Same Wi-Fi Mobile:** `http://<YOUR_LAN_IP>:3001`
- **Verify code syntax:** `npm run check`

---

## 2. Optional Environment Variables (`.env` or Render Dashboard)
Copy `.env.example` to `.env` locally (never commit `.env`), or add these keys in Render Dashboard:
- `STUN_URLS` — Comma-separated STUN servers (defaults to Google + Cloudflare STUN).
- `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` — Optional TURN relay for strict 4G/5G & corporate NATs (e.g., Metered.ca, Twilio, Coturn).
- `SARVAM_API_KEY` — Optional Sarvam AI key for neural Indic TTS.
- `GEMINI_API_KEY` — Optional Google Gemini key for context-aware multilingual translation.
- `ALLOWED_ORIGIN` — Optional CORS origin restriction (defaults to `*`).

---

## 3. Deploy Live 24/7 with HTTPS on Render (Free Tier)
WebRTC camera, mic, and Voice AI on Android/iOS require `https://`. `render.yaml` is already configured with `/health` check and automatic HTTPS!

### Step A — Push `d:\BMeet` to GitHub
```bash
cd d:\BMeet
git init
git add .
git commit -m "Initial production release of BMeet"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/bmeet.git
git push -u origin main
```

### Step B — Deploy on Render.com (1 Click via Blueprint)
1. Go to https://dashboard.render.com and sign in with GitHub.
2. Click **New + → Blueprint** (or **New + → Web Service**).
3. Select your **`bmeet`** repository — Render automatically detects `render.yaml` (`npm run check` → `npm start` → `/health`).
4. Click **Apply / Create Web Service** (optionally add `TURN_*` or AI keys if you have them, or leave blank to start immediately).
5. In ~1–2 minutes, Render gives you a permanent **`https://bmeet-bright-career-tech.onrender.com`** link — open it on any phone and tap **Add to Home Screen**!
