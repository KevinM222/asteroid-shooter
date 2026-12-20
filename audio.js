// Asteroid Shooter – real recorded sound samples (CC0) for laser, asteroid explosion & ship damage,
// themed sound sets, plus the optional synthesized ambient space loop.
// Samples are small mono MP3s in /assets/sfx/, preloaded & decoded once, played through Web Audio for low latency.
// If a sample hasn't loaded (or fails), the original synthesized effect plays instead, so sound never goes silent.
(() => {
  'use strict';
  const MUTE_KEY = 'ast:audio:muted';
  const MUSIC_KEY = 'ast:audio:music';
  const SFX_BASE = '/assets/sfx/';

  let ctx = null;
  let noiseBuf = null;
  let muted = localStorage.getItem(MUTE_KEY) === '1';
  let musicOn = localStorage.getItem(MUSIC_KEY) === '1'; // off by default so SFX stay crisp
  let lastLaserAt = 0;
  let activeLasers = 0;
  let activeExplosions = 0;
  let musicNodes = null;
  let laserPackId = 0; // 0 = Default, 301-305 realistic, 306-310 silly, 311-315 holiday (also picks the paired ship-damage sound)
  let boomPackId = 0;  // 0 = Default, 501-505 realistic, 506-510 silly, 511-515 holiday

  const LASER_IDS = [301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313, 314, 315];
  const BOOM_IDS = [501, 502, 503, 504, 505, 506, 507, 508, 509, 510, 511, 512, 513, 514, 515];
  const SAMPLE_FILES = ['laser_0', 'boom_0', 'damage_0']
    .concat(LASER_IDS.map((id) => 'laser_' + id), LASER_IDS.map((id) => 'damage_' + id), BOOM_IDS.map((id) => 'boom_' + id));
  const buffers = new Map();   // name -> AudioBuffer
  const loading = new Map();   // name -> Promise
  let master = null;           // master gain for samples (headroom so overlapping sounds don't clip)

  function getCtx() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    try {
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    } catch (e) { master = null; }
    return ctx;
  }

  function decode(c, data) {
    return new Promise((resolve, reject) => {
      let p;
      try { p = c.decodeAudioData(data, resolve, reject); } catch (e) { reject(e); return; }
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    });
  }

  function loadSample(name) {
    if (buffers.has(name)) return Promise.resolve(buffers.get(name));
    if (loading.has(name)) return loading.get(name);
    const c = getCtx();
    if (!c || typeof fetch !== 'function') return Promise.resolve(null);
    const p = fetch(SFX_BASE + name + '.mp3', { credentials: 'same-origin' })
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then((ab) => decode(c, ab))
      .then((buf) => { buffers.set(name, buf); loading.delete(name); return buf; })
      .catch(() => { loading.delete(name); return null; });
    loading.set(name, p);
    return p;
  }

  let preloadStarted = false;
  function preloadAll() {
    if (preloadStarted) return;
    preloadStarted = true;
    // Small files (~2-18 KB each, ~0.4 MB total). Load a few at a time to stay mobile friendly.
    const queue = SAMPLE_FILES.slice();
    const worker = async () => { while (queue.length) { await loadSample(queue.shift()); } };
    for (let i = 0; i < 4; i++) worker();
  }
  // Start fetching early (download doesn't need a user gesture); decoding waits for the AudioContext.
  if (typeof window !== 'undefined') {
    if (document.readyState === 'complete') setTimeout(preloadAll, 300);
    else window.addEventListener('load', () => setTimeout(preloadAll, 300), { once: true });
  }

  function getNoiseBuffer(c) {
    if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
    const len = Math.floor(c.sampleRate * 0.5);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
  }

  function unlock() {
    const c = getCtx();
    if (!c) return;
    preloadAll();
    if (c.state === 'suspended') {
      c.resume().then(() => { if (musicOn && !muted) startMusic(); }).catch(() => {});
    } else if (musicOn && !muted && !musicNodes) {
      startMusic();
    }
  }

  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => {
    window.addEventListener(ev, unlock, { passive: true });
  });

  function jitter(base, pct) {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  // ---- Synthesized fallback voices (used only while a sample is unavailable) ----
  function tone(c, type, f0, f1, dur, vol, delay = 0) {
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0008, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.012, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(g).connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.015);
    return osc;
  }

  function noise(c, filterType, f0, f1, q, dur, vol, delay = 0) {
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const filt = c.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.setValueAtTime(Math.max(40, f0), t);
    if (f1 !== f0) filt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    filt.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(filt).connect(g).connect(c.destination);
    src.start(t);
    src.stop(t + dur + 0.01);
    return src;
  }

  function synthLaser(c) { return tone(c, 'sawtooth', jitter(880, 0.04), 220, 0.11, 0.16); }
  function synthExplosion(c) { noise(c, 'lowpass', 900, 120, 0.8, 0.32, 0.28); return tone(c, 'triangle', 160, 50, 0.28, 0.18); }
  function synthDamage(c) { noise(c, 'bandpass', 600, 200, 1.2, 0.22, 0.24); return tone(c, 'square', 220, 90, 0.2, 0.12); }

  // ---- Sample playback ----
  function playBuffer(c, buf, vol, rateJitter) {
    const src = c.createBufferSource();
    src.buffer = buf;
    if (rateJitter) src.playbackRate.value = jitter(1, rateJitter);
    const g = c.createGain();
    g.gain.value = vol;
    src.connect(g).connect(master || c.destination);
    src.start(0);
    return src;
  }

  // Plays a sample if decoded; otherwise starts loading it and plays the synth fallback.
  function playSample(c, name, vol, rateJitter, fallback) {
    const buf = buffers.get(name);
    if (buf) return playBuffer(c, buf, vol, rateJitter);
    loadSample(name);
    return fallback ? fallback(c) : null;
  }

  const laserName = (id) => (LASER_IDS.includes(id) ? 'laser_' + id : 'laser_0');
  const damageName = (id) => (LASER_IDS.includes(id) ? 'damage_' + id : 'damage_0');
  const boomName = (id) => (BOOM_IDS.includes(id) ? 'boom_' + id : 'boom_0');

  function laser() {
    if (muted) return;
    const nowMs = performance.now();
    if (nowMs - lastLaserAt < 55 || activeLasers >= 3) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    lastLaserAt = nowMs;
    activeLasers++;
    const node = playSample(c, laserName(laserPackId), 0.85, 0.03, synthLaser);
    if (node) node.onended = () => { activeLasers = Math.max(0, activeLasers - 1); };
    else setTimeout(() => { activeLasers = Math.max(0, activeLasers - 1); }, 130);
  }

  function explosion() {
    if (muted || activeExplosions >= 3) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    activeExplosions++;
    const node = playSample(c, boomName(boomPackId), 1.0, 0.04, synthExplosion);
    if (node) node.onended = () => { activeExplosions = Math.max(0, activeExplosions - 1); };
    else setTimeout(() => { activeExplosions = Math.max(0, activeExplosions - 1); }, 340);
  }

  function shipDamage() {
    if (muted) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    playSample(c, damageName(laserPackId), 1.0, 0, synthDamage);
  }

  // Hangar preview. kind: 'laser' (laser + paired ship damage), 'boom' (asteroid explosion), or omitted = laser set.
  function previewPack(packId, kind) {
    if (muted) return;
    unlock();
    const c = getCtx();
    if (!c) return;
    const id = Number(packId) || 0;
    const run = () => {
      if (kind === 'boom') { playSample(c, boomName(id), 1.0, 0, synthExplosion); return; }
      playSample(c, laserName(id), 0.85, 0, synthLaser);
      setTimeout(() => { if (!muted && c.state === 'running') playSample(c, damageName(id), 1.0, 0, synthDamage); }, 650);
    };
    if (c.state === 'suspended') c.resume().then(run).catch(() => {});
    else run();
  }

  function previewBoom(id) { previewPack(id, 'boom'); }

  // Bright positive pickup / shield / milestone chime
  function chime() {
    if (muted) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.055);
      g.gain.setValueAtTime(0.001, t + i * 0.055);
      g.gain.linearRampToValueAtTime(0.11, t + i * 0.055 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.055 + 0.2);
      osc.connect(g).connect(c.destination);
      osc.start(t + i * 0.055);
      osc.stop(t + i * 0.055 + 0.22);
    });
  }

  // Low-energy ambient space pad (gentle evolving fifth drone, quiet so SFX always lead)
  function startMusic() {
    if (muted || !musicOn || musicNodes) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const master = c.createGain();
    master.gain.setValueAtTime(0.0001, t);
    master.gain.linearRampToValueAtTime(0.045, t + 1.4);

    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, t);
    filter.Q.value = 1.5;

    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 130;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start(t);

    const freqs = [65.41, 98.0, 130.81];
    const oscs = freqs.map((f, idx) => {
      const o = c.createOscillator();
      o.type = idx === 2 ? 'triangle' : 'sine';
      o.frequency.value = f;
      o.detune.value = idx === 1 ? -4 : idx === 2 ? 5 : 0;
      o.connect(filter);
      o.start(t);
      return o;
    });
    filter.connect(master).connect(c.destination);
    musicNodes = { master, filter, lfo, oscs };
  }

  function stopMusic() {
    if (!musicNodes || !ctx) { musicNodes = null; return; }
    const nodes = musicNodes;
    musicNodes = null;
    try {
      const t = ctx.currentTime;
      nodes.master.gain.cancelScheduledValues(t);
      nodes.master.gain.setValueAtTime(Math.max(0.0001, nodes.master.gain.value), t);
      nodes.master.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      setTimeout(() => {
        try {
          nodes.lfo.stop();
          nodes.oscs.forEach((o) => o.stop());
          nodes.master.disconnect();
        } catch (e) {}
      }, 300);
    } catch (e) {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopMusic();
    else if (musicOn && !muted) startMusic();
  });

  function setMuted(v) {
    muted = !!v;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) {}
    if (muted) stopMusic();
    else { unlock(); if (musicOn) startMusic(); }
    window.dispatchEvent(new CustomEvent('ast:audio-change', { detail: { muted, musicOn } }));
  }

  function setMusicEnabled(v) {
    musicOn = !!v;
    try { localStorage.setItem(MUSIC_KEY, musicOn ? '1' : '0'); } catch (e) {}
    if (musicOn && !muted) { unlock(); startMusic(); }
    else stopMusic();
    window.dispatchEvent(new CustomEvent('ast:audio-change', { detail: { muted, musicOn } }));
  }


  function setSoundPack(id) {
    laserPackId = Number(id) || 0;
  }

  function setExplosionPack(id) {
    boomPackId = Number(id) || 0;
  }

  function haptic(pattern) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
  }

  window.AstAudio = {
    unlock,
    laser,
    explosion,
    shipDamage,
    chime,
    haptic,
    setSoundPack,
    getSoundPack: () => laserPackId,
    setExplosionPack,
    getExplosionPack: () => boomPackId,
    previewPack,
    previewBoom,
    isMuted: () => muted,
    setMuted,
    isMusicEnabled: () => musicOn,
    setMusicEnabled,
    loadedCount: () => buffers.size,
    sampleCount: () => SAMPLE_FILES.length,
    sampleNames: () => SAMPLE_FILES.slice(),
  };
})();
