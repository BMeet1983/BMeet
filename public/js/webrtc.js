/* BMeet Multi-Peer WebRTC Engine — Phase 3 Production Reliability
   Dynamic STUN/TURN Config • Automatic ICE Reconnection • Candidate Queuing • Live Network Quality Monitor • Screen Share & Recording */

const DEFAULT_ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    {
      urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turns:openrelay.metered.ca:443?transport=tcp'],
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ],
  iceTransportPolicy: 'all',
  iceCandidatePoolSize: 4
};

const BMeetRTC = {
  iceConfig: DEFAULT_ICE_CONFIG,
  turnConfigured: false,
  localStream: null,
  screenStream: null,
  peers: new Map(),             // remotePeerId -> RTCPeerConnection
  remoteStreams: new Map(),     // remotePeerId -> MediaStream
  pendingCandidates: new Map(), // remotePeerId -> RTCIceCandidateInit[]
  reconnectTimers: new Map(),   // remotePeerId -> timeoutId
  reconnectCounts: new Map(),   // remotePeerId -> number
  peerQuality: new Map(),       // remotePeerId -> { level, rttMs }
  qualityInterval: null,
  lastSelfQuality: 'good',
  onConnectionStatusFn: null,
  mediaRecorder: null,
  recordedChunks: [],
  micOn: true,
  camOn: true,
  studioLight: false,
  bgBlur: false,
  isScreenSharing: false,
  isRecording: false,
  recSeconds: 0,
  recTimer: null,

  async loadIceConfig() {
    try {
      const res = await fetch('/api/ice-config', { cache: 'no-store' });
      if (res.ok) {
        const cfg = await res.json();
        if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
          this.iceConfig = {
            iceServers: cfg.iceServers,
            iceTransportPolicy: cfg.iceTransportPolicy || 'all'
          };
          this.turnConfigured = Boolean(cfg.turnConfigured);
        }
      }
    } catch (_) {
      this.iceConfig = DEFAULT_ICE_CONFIG;
    }
    return this.iceConfig;
  },

  async acquireLocalMedia(audioOnly = false) {
    if (this.localStream) {
      const hasVideo = this.localStream.getVideoTracks().length > 0;
      if (!audioOnly && hasVideo) return this.localStream;
      if (audioOnly && !hasVideo) return this.localStream;
      this.stopLocalMedia();
    }
    const audioConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    };
    try {
      if (audioOnly) {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: audioConstraints
        });
        this.micOn = true;
        this.camOn = false;
        return this.localStream;
      }
      this.localStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640, max: 960 },
          height: { ideal: 360, max: 540 },
          frameRate: { ideal: 20, max: 24 },
          facingMode: 'user'
        },
        audio: audioConstraints
      });
      this.micOn = true;
      this.camOn = true;
      return this.localStream;
    } catch (_) {
      // Fallback to audio-only if camera fails on low-end device
      try {
        this.localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: audioConstraints });
        this.micOn = true;
        this.camOn = false;
        return this.localStream;
      } catch (_e2) {
        this.localStream = null;
        this.micOn = false;
        this.camOn = false;
        return null;
      }
    }
  },

  stopLocalMedia() {
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.stopScreenShare();
  },

  _audioReleasedForVoiceChange: false,

  // Release raw WebRTC mic track while Live Voice Change is active on Android so:
  // (1) Android SpeechRecognizer NEVER hits a microphone lock conflict, and
  // (2) Raw untranslated voice NEVER leaks to the other caller — they hear ONLY the translated voice!
  releaseRawMicForVoiceChange() {
    this._audioReleasedForVoiceChange = true;
    if (!this.localStream) return;
    const audioTracks = this.localStream.getAudioTracks();
    for (const track of audioTracks) {
      try {
        track.enabled = false;
        track.stop();
        this.localStream.removeTrack(track);
      } catch (_) {}
    }
    for (const pc of this.peers.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track && sender.track.kind === 'audio') {
          sender.replaceTrack(null).catch(() => {});
        }
      }
    }
  },

  async restoreRawMicAfterVoiceChange() {
    if (!this._audioReleasedForVoiceChange) return;
    this._audioReleasedForVoiceChange = false;
    try {
      const aStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      const newTrack = aStream.getAudioTracks()[0];
      if (!newTrack) return;
      newTrack.enabled = this.micOn;
      if (this.localStream) {
        this.localStream.addTrack(newTrack);
      }
      for (const pc of this.peers.values()) {
        const sender = pc.getSenders().find((s) => !s.track || s.track.kind === 'audio');
        if (sender) {
          sender.replaceTrack(newTrack).catch(() => {});
        } else if (this.localStream) {
          pc.addTrack(newTrack, this.localStream);
        }
      }
    } catch (_) {}
  },

  setMic(enabled) {
    this.micOn = enabled;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => (t.enabled = enabled));
    }
  },

  setCam(enabled) {
    this.camOn = enabled;
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach((t) => (t.enabled = enabled));
    }
  },

  createPeerConnection(remotePeerId, sendSignalFn, onRemoteStreamFn) {
    if (this.peers.has(remotePeerId)) return this.peers.get(remotePeerId);

    const pc = new RTCPeerConnection(this.iceConfig);
    this.peers.set(remotePeerId, pc);
    if (!this.pendingCandidates.has(remotePeerId)) {
      this.pendingCandidates.set(remotePeerId, []);
    }

    // Attach active tracks (screen share takes priority over webcam video if active)
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        if (this.isScreenSharing && track.kind === 'video' && this.screenStream) return;
        pc.addTrack(track, this.localStream);
      });
    }
    if (this.isScreenSharing && this.screenStream) {
      const screenTrack = this.screenStream.getVideoTracks()[0];
      if (screenTrack) pc.addTrack(screenTrack, this.screenStream);
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignalFn(remotePeerId, 'ice-candidate', e.candidate);
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      this.remoteStreams.set(remotePeerId, stream);
      onRemoteStreamFn(remotePeerId, stream);
    };

    const handleState = () => {
      const state = pc.connectionState || pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        this.clearReconnectTimer(remotePeerId);
        this.reconnectCounts.set(remotePeerId, 0);
        this.onConnectionStatusFn?.(remotePeerId, 'connected');
      } else if (state === 'disconnected' || state === 'failed') {
        this.scheduleIceRestart(remotePeerId, sendSignalFn, onRemoteStreamFn);
      } else if (state === 'closed') {
        this.clearReconnectTimer(remotePeerId);
      }
    };

    pc.onconnectionstatechange = handleState;
    pc.oniceconnectionstatechange = handleState;

    return pc;
  },

  clearReconnectTimer(remotePeerId) {
    const t = this.reconnectTimers.get(remotePeerId);
    if (t) {
      clearTimeout(t);
      this.reconnectTimers.delete(remotePeerId);
    }
  },

  scheduleIceRestart(remotePeerId, sendSignalFn, onRemoteStreamFn) {
    if (this.reconnectTimers.has(remotePeerId)) return;
    const attempts = this.reconnectCounts.get(remotePeerId) || 0;
    if (attempts >= 4) {
      this.onConnectionStatusFn?.(remotePeerId, 'failed');
      return;
    }

    this.reconnectCounts.set(remotePeerId, attempts + 1);
    const delay = Math.min(10000, 1500 * Math.pow(2, attempts));
    this.onConnectionStatusFn?.(remotePeerId, 'reconnecting', attempts + 1);

    const timer = setTimeout(async () => {
      this.reconnectTimers.delete(remotePeerId);
      const pc = this.peers.get(remotePeerId);
      if (!pc || pc.connectionState === 'connected' || pc.connectionState === 'closed') return;
      try {
        const offer = await pc.createOffer({ iceRestart: true, offerToReceiveAudio: true, offerToReceiveVideo: true });
        await pc.setLocalDescription(offer);
        sendSignalFn(remotePeerId, 'offer', pc.localDescription);
      } catch (_) {
        this.closePeer(remotePeerId);
        this.createOfferFor(remotePeerId, sendSignalFn, onRemoteStreamFn);
      }
    }, delay);

    this.reconnectTimers.set(remotePeerId, timer);
  },

  async createOfferFor(remotePeerId, sendSignalFn, onRemoteStreamFn) {
    const pc = this.createPeerConnection(remotePeerId, sendSignalFn, onRemoteStreamFn);
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
      await pc.setLocalDescription(offer);
      sendSignalFn(remotePeerId, 'offer', pc.localDescription);
    } catch (_) {}
  },

  async flushPendingCandidates(remotePeerId, pc) {
    const queue = this.pendingCandidates.get(remotePeerId) || [];
    this.pendingCandidates.set(remotePeerId, []);
    for (const c of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch (_) {}
    }
  },

  async handleSignal(fromPeerId, signalType, payload, sendSignalFn, onRemoteStreamFn) {
    const pc = this.createPeerConnection(fromPeerId, sendSignalFn, onRemoteStreamFn);
    try {
      if (signalType === 'offer') {
        if (pc.signalingState !== 'stable') {
          try { await pc.setLocalDescription({ type: 'rollback' }); } catch (_) {}
        }
        await pc.setRemoteDescription(new RTCSessionDescription(payload));
        await this.flushPendingCandidates(fromPeerId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignalFn(fromPeerId, 'answer', pc.localDescription);
      } else if (signalType === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload));
          await this.flushPendingCandidates(fromPeerId, pc);
        }
      } else if (signalType === 'ice-candidate' && payload) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(payload));
        } else {
          const q = this.pendingCandidates.get(fromPeerId) || [];
          q.push(payload);
          this.pendingCandidates.set(fromPeerId, q);
        }
      }
    } catch (_) {}
  },

  closePeer(remotePeerId) {
    this.clearReconnectTimer(remotePeerId);
    this.reconnectCounts.delete(remotePeerId);
    this.pendingCandidates.delete(remotePeerId);
    this.peerQuality.delete(remotePeerId);
    const pc = this.peers.get(remotePeerId);
    if (pc) {
      try { pc.close(); } catch (_) {}
      this.peers.delete(remotePeerId);
    }
    this.remoteStreams.delete(remotePeerId);
  },

  closeAllPeers() {
    for (const id of Array.from(this.peers.keys())) {
      this.closePeer(id);
    }
  },

  // Live Network Quality Monitoring (WebRTC getStats + API ping fallback)
  startQualityMonitor(onQualityUpdateFn) {
    this.stopQualityMonitor();
    const check = async () => {
      if (!navigator.onLine) {
        this.lastSelfQuality = 'weak';
        onQualityUpdateFn({ level: 'weak', rttMs: null, offline: true, peers: this.peerQuality });
        return;
      }

      let worstLevel = 'good';
      let avgRtt = null;
      const rtts = [];

      for (const [peerId, pc] of this.peers.entries()) {
        if (pc.connectionState !== 'connected') {
          this.peerQuality.set(peerId, { level: 'weak', rttMs: null });
          worstLevel = 'weak';
          continue;
        }
        try {
          const stats = await pc.getStats();
          let rttMs = null;
          let lost = 0;
          let recv = 0;
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
            if (report.type === 'inbound-rtp') {
              lost += report.packetsLost || 0;
              recv += report.packetsReceived || 0;
            }
          });
          const lossRate = recv > 0 ? lost / (recv + lost) : 0;
          let level = 'good';
          if ((rttMs !== null && rttMs > 380) || lossRate > 0.08) level = 'weak';
          else if ((rttMs !== null && rttMs > 170) || lossRate > 0.03) level = 'fair';

          this.peerQuality.set(peerId, { level, rttMs });
          if (rttMs !== null) rtts.push(rttMs);
          if (level === 'weak') worstLevel = 'weak';
          else if (level === 'fair' && worstLevel === 'good') worstLevel = 'fair';
        } catch (_) {}
      }

      if (rtts.length > 0) {
        avgRtt = Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length);
      } else {
        // Lightweight solo health ping to gauge server RTT accurately
        const t0 = performance.now();
        try {
          const resp = await fetch('/api/health', { cache: 'no-store' });
          if (resp.ok) {
            avgRtt = Math.max(1, Math.round(performance.now() - t0));
            worstLevel = avgRtt > 420 ? 'weak' : (avgRtt > 180 ? 'fair' : 'good');
          } else {
            worstLevel = 'weak';
          }
        } catch (_) {
          worstLevel = 'weak';
        }
      }

      this.lastSelfQuality = worstLevel;
      onQualityUpdateFn({ level: worstLevel, rttMs: avgRtt, offline: false, peers: this.peerQuality });
    };

    check();
    this.qualityInterval = setInterval(check, 5000);
  },

  stopQualityMonitor() {
    if (this.qualityInterval) {
      clearInterval(this.qualityInterval);
      this.qualityInterval = null;
    }
  },

  async startScreenShare() {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      this.screenStream = stream;
      this.isScreenSharing = true;
      const screenTrack = stream.getVideoTracks()[0];

      // Replace outgoing video track on every active WebRTC peer connection (or add if camera was off)
      for (const pc of this.peers.values()) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (sender && screenTrack) {
          sender.replaceTrack(screenTrack);
        } else if (screenTrack) {
          pc.addTrack(screenTrack, stream);
        }
      }

      screenTrack.onended = () => {
        if (typeof toggleScreenShare === 'function' && this.isScreenSharing) {
          toggleScreenShare(true);
        }
      };
      return stream;
    } catch (_) {
      return null;
    }
  },

  stopScreenShare() {
    if (!this.isScreenSharing) return;
    this.isScreenSharing = false;
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
    }
    const camTrack = this.localStream?.getVideoTracks()?.[0] || null;
    for (const pc of this.peers.values()) {
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender && camTrack) sender.replaceTrack(camTrack);
    }
  },

  // Dynamic Audio Ducking & Cross-Language Raw Voice Suppression so translated voice plays crystal-clear!
  _duckedNow: false,
  setAudioDucking(isDucked) {
    this._duckedNow = Boolean(isDucked);
    document.querySelectorAll('#btRemoteAudioSink audio').forEach((aud) => {
      const isCrossLang = aud.dataset.crossLangMuted === '1';
      if (isDucked) {
        aud.volume = 0.06;
      } else if (isCrossLang) {
        aud.volume = 0.15;
      } else {
        aud.volume = 1.0;
      }
    });
    const badge = document.getElementById('duckingStatus');
    if (badge) badge.classList.toggle('hidden', !isDucked);
  },

  syncCrossLanguageVolumes(participants = [], myPeerId = '', myListenLang = 'en', translateEnabled = true) {
    const voiceChangeOn = Boolean(typeof VoiceAI !== 'undefined' && VoiceAI.listening);
    document.querySelectorAll('#btRemoteAudioSink audio').forEach((aud) => {
      const peerId = String(aud.id || '').replace(/^remote-audio-/, '');
      const p = (participants || []).find((x) => x.id === peerId);
      // ONLY lower raw voice when Live Voice Translation is actually active for different languages — otherwise ALWAYS 100% loud & clear!
      const shouldSuppressRaw = Boolean(
        voiceChangeOn &&
        translateEnabled &&
        p &&
        p.id !== myPeerId &&
        p.speakLang &&
        myListenLang &&
        p.speakLang !== myListenLang
      );
      aud.dataset.crossLangMuted = shouldSuppressRaw ? '1' : '0';
      if (this._duckedNow) {
        aud.volume = 0.06;
      } else {
        aud.volume = shouldSuppressRaw ? 0.15 : 1.0;
      }
    });
  },

  // Local Meeting Recording (WebM video + audio saved directly to device)
  async startRecording(roomCode) {
    const stream = this.screenStream || this.localStream;
    if (!stream) return false;
    try {
      this.recordedChunks = [];
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      this.mediaRecorder = new MediaRecorder(stream, { mimeType: mime });
      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
      };
      this.mediaRecorder.onstop = () => {
        const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `BMeet_${roomCode}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      };
      this.mediaRecorder.start(1000);
      this.isRecording = true;
      this.recSeconds = 0;
      this.recTimer = setInterval(() => {
        this.recSeconds++;
        const m = String(Math.floor(this.recSeconds / 60)).padStart(2, '0');
        const s = String(this.recSeconds % 60).padStart(2, '0');
        const el = document.getElementById('recTimer');
        if (el) el.textContent = `${m}:${s}`;
      }, 1000);
      return true;
    } catch (_) {
      return false;
    }
  },

  stopRecording() {
    if (!this.isRecording) return;
    this.isRecording = false;
    clearInterval(this.recTimer);
    try { this.mediaRecorder?.stop(); } catch (_) {}
  }
};
