# Bimi Connect (BMeet + BTalk) — Stage 1 Audit & Stage 2 Technical Architecture

**Company:** Bright Career Technology Private Limited (BCT)  
**Platform:** Bimi Connect (`BMeet` + `BTalk` + `Bimi Language Bridge`)  
**Tagline:** *One App. Every Language. Every Connection.*

---

## 1. Stage 1 — Existing BMeet Codebase Audit

### Current Stack & Architecture
| Layer | Current Implementation | Notes |
|---|---|---|
| **Runtime** | Pure Node.js (`>=18`, verified on `v26.14.0`), **zero external npm dependencies** | Instant `npm start`, free-tier Render.com blueprint (`render.yaml`) |
| **HTTP / Real-time Server** | `server.js` (876 lines) | Native `http`/`https`, SSE (`/api/room/stream`), POST signaling (`/api/room/signal`, `/api/room/event`), `/health`, `/api/ice-config`, `/api/translate`, `/api/room/attendance` |
| **WebRTC Engine** | `public/js/webrtc.js` | Mesh `RTCPeerConnection`, dynamic STUN/TURN, automatic ICE restart, network quality monitor, screen share, local WebM recording, dynamic audio ducking |
| **Voice AI & Translation** | `public/js/voice-ai.js` + `server.js` | Curated Indic dictionary (`bn/en/hi/te/ta/mr`) + optional Gemini Flash (`GEMINI_API_KEY`) + MyMemory cloud fallback + optional Sarvam Neural TTS (`SARVAM_API_KEY`) + browser SpeechSynthesis |
| **Frontend** | `public/index.html`, `public/styles.css`, `public/js/app.js`, `public/js/i18n.js` | Vanilla HTML/CSS/JS SPA + PWA (`manifest.json`, `sw.js`), Dark & Light themes, English / বাংলা / हिन्दी UI |
| **Persistence** | In-memory `Map` for active rooms | Zero database setup required locally; ready to upgrade to PostgreSQL/Redis later |

### Existing BMeet Routes & Flows (Protected — Zero Regression Guarantee)
- `GET /`, `/room/:code`, `/?room=:code` — Home & Direct Meeting Join SPA routing
- `GET /health`, `/api/health`, `/api/ice-config` — Render health check & dynamic STUN/TURN
- `GET /api/room/stream` — Live SSE room signaling & state sync
- `POST /api/room/signal` — WebRTC SDP Offer/Answer & ICE relay
- `POST /api/room/event` — Media state, chat, reactions, many-to-many voice speech, polls, notes, host controls, breakout rooms
- `POST /api/translate` — Direct translation & optional Sarvam TTS
- `GET /api/room/attendance` — Attendance CSV download

### Rollback Strategy
- Git baseline commit: `0bd9713` (`main`).
- All new backend modules live in isolated files under `src/` (`src/store.js`, `src/btalk.js`) and hook into `server.js` via a clean route dispatcher (`handleBTalkRequest`) without altering any existing `/api/room/*` or `/health` handlers.
- All new frontend modules live in isolated files (`public/css/btalk.css`, `public/js/btalk.js`) with scoped `#btalkView` / `.bt-*` selectors so existing BMeet views (`#homeView`, `#greenRoomView`, `#meetingView`) remain untouched.
- Any rollback simply reverts `server.js` / `index.html` hooks or runs `git checkout 0bd9713`.

---

## 2. Stage 2 — Unified Technical Architecture (Bimi Connect)

### Navigation Design (Revised per Spec)
- **Top Navigation Bar (`#mainTopbar`)**:
  - Left: **Bimi Connect** brand identity (using combined BIMI + BTalk logo)
  - Center: Clean two-module switcher — **BMeet** (Meetings & Video) and **BTalk** (Chat & Calling). No Shop, Work, or unrelated shortcuts.
  - Top Right: **Profile** avatar/account button (plus existing UI Language selector & Theme toggle).
- Switching between `BMeet` and `BTalk` is instant within the same application and shares **one unified user identity**.

### Unified Data Model (`data/bimi-connect.json` -> PostgreSQL-ready schema)
All tables map 1:1 to the target PostgreSQL schema when scaling beyond single-instance storage:
1. **`users`**: `id`, `btalkId` (`BT-XXXXXX`), `username` (`@handle`), `displayName`, `countryCode`, `phone`, `phoneVisible` (boolean), `email` (optional), `bio`, `speakLang`, `listenLang`, `role` (`user` | `admin`), `plan` (`free` | `plus` | `business`), `translationCredits`, `translationUsedChars`, `translationConsent`, `smartNotesConsent`, `dpdpConsentAt`, `status`, `createdAt`, `lastSeenAt`.
2. **`sessions`**: `token` (256-bit random hex), `userId`, `createdAt`, `expiresAt`.
3. **`contacts`**: `id`, `userA`, `userB`, `status` (`pending` | `accepted` | `rejected`), `requestedBy`, `createdAt`, `updatedAt`.
4. **`blocks`**: `blockerId`, `blockedId`, `createdAt`.
5. **`invitations`**: `token`, `creatorId`, `type` (`contact` | `meeting`), `roomCode`, `maxUses`, `uses`, `expiresAt`, `createdAt`.
6. **`conversations`**: `id`, `type` (`direct` | `group`), `title`, `memberIds[]`, `adminIds[]`, `createdBy`, `createdAt`, `updatedAt`.
7. **`messages`**: `id`, `conversationId`, `senderId`, `kind` (`text` | `voice` | `image` | `file` | `meet-invite` | `call-log`), `text`, `lang`, `attachment` (validated data URL / metadata), `replyToId`, `forwardedFrom`, `editedAt`, `deletedAt`, `readBy[]`, `createdAt`.
8. **`callSessions`**: `id`, `conversationId`, `callerId`, `calleeIds[]`, `mode` (`voice` | `video` | `group-meet`), `roomCode`, `status` (`ringing` | `active` | `ended` | `declined` | `missed`), `startedAt`, `endedAt`.
9. **`scheduledMeetings`**: `id`, `roomCode`, `title`, `hostUserId`, `hostName`, `scheduledFor`, `waitingRoom`, `createdAt`.
10. **`translationUsage`**: `id`, `userId`, `feature` (`btalk-msg` | `bmeet-live` | `smart-notes`), `sourceLang`, `targetLang`, `chars`, `engine`, `estimatedUsd`, `createdAt`.
11. **`reports`**: `id`, `reporterId`, `targetUserId`, `conversationId`, `messageId`, `category`, `reason`, `status` (`open` | `reviewed` | `resolved`), `createdAt`.
12. **`auditLogs`**: Security & compliance event trail (login, consent updates, deletion requests, admin actions — never storing private chat bodies).

### Chat-to-Meet Architecture (One-Tap Escalation)
- **BTalk 1-to-1 / Group Chat** → click **Voice Call**, **Video Call**, or **Group BMeet**:
  1. Server creates a linked `callSession` with a dedicated BMeet room code (`BCT-TALK-...`).
  2. Server notifies target participant(s) in real time via their persistent BTalk SSE stream (`/api/btalk/stream`) with an incoming call ring event.
  3. A clickable **Join Call / Meeting Card** is posted into the chat conversation so participants can join or upgrade seamlessly.
  4. Clicking **Voice Call** opens BMeet in audio-first mode (`cam=off`); tapping Camera or inviting more people seamlessly upgrades to **Video Call** or **Group Meeting** in the exact same room with zero new links required.

### Bimi Language Bridge & Privacy Compliance (India-First: DPDP / IT Rules / CERT-In)
- **Explicit Consent**: AI Translation and Smart Notes require explicit user opt-in consent stored with timestamp (`translationConsent`, `smartNotesConsent`, `dpdpConsentAt`).
- **Transparency**: UI explicitly discloses when text/audio is sent to a server-side AI translation provider (never claiming full E2EE during server-side AI processing).
- **Cost & Quota Controls**: Provider-independent translation gateway (`server.js` -> Indic Dict / Gemini Flash / OpenAI / MyMemory). Every translation call is metered against user plan quotas (`Free`, `Plus`, `Business`) so API spend is bounded.
- **No PSTN Interconnect**: Strictly Internet-to-Internet (app-to-app) WebRTC communication. No PSTN/SIM/telecom network interconnection.
- **DPDP User Rights**: Built-in Profile controls for **Data Export (JSON)**, **Consent Management**, **Account & Data Deletion**, **Block & Report**, and **Grievance Officer** contact details.
- **Admin Privacy Boundary**: Admin Dashboard exposes aggregate metrics, verification, plan/credit controls, and user-submitted abuse reports — never raw private conversations.

### Deployment & Budget Compatibility
- Continues to run on **zero external npm dependencies** (`node server.js`).
- Works immediately on Render Free Tier (`render.yaml`), Google Cloud Run, or local LAN/Wi-Fi.
- Upgrade path to PostgreSQL + Redis + LiveKit SFU + Coturn TURN + S3/GCS Object Storage is clean because all storage and signaling are isolated behind `src/store.js` and `src/btalk.js`.
