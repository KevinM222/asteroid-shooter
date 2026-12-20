// Asteroid Shooter – Web Audio API retro-arcade sound effects & optional ambient space loop.
// Zero external dependencies, self-hosted, CSP-safe, unlocks cleanly on first user gesture.
(() => {
  'use strict';
  const MUTE_KEY = 'ast:audio:muted';
  const MUSIC_KEY = 'ast:audio:music';

  let ctx = null;
  let noiseBuf = null;
  let muted = localStorage.getItem(MUTE_KEY) === '1';
  let musicOn = localStorage.getItem(MUSIC_KEY) === '1'; // off by default so SFX stay crisp
  let lastLaserAt = 0;
  let activeLasers = 0;
  let activeExplosions = 0;
  let musicNodes = null;

  function getCtx() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    return ctx;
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
    if (c.state === 'suspended') {
      c.resume().then(() => { if (musicOn && !muted) startMusic(); }).catch(() => {});
    } else if (musicOn && !muted && !musicNodes) {
      startMusic();
    }
  }

  // Unlock on first user interaction (respects iOS/Chrome autoplay policies)
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => {
    window.addEventListener(ev, unlock, { passive: true });
  });

  function jitter(base, pct) {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  // Short punchy sci-fi blaster (85 ms), overlap-capped during rapid fire
  function laser() {
    if (muted) return;
    const nowMs = performance.now();
    if (nowMs - lastLaserAt < 55 || activeLasers >= 3) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    lastLaserAt = nowMs;
    activeLasers++;
    const t = c.currentTime;
    const dur = 0.085;

    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'triangle';
    const f0 = jitter(1120, 0.08);
    const f1 = jitter(230, 0.08);
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);

    const vol = jitter(0.11, 0.12);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + dur);

    osc.connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.01);
    osc.onended = () => { activeLasers = Math.max(0, activeLasers - 1); };
  }

  // Crisp rocky impact + satisfying retro explosion (280 ms) with low-end thump
  function explosion() {
    if (muted || activeExplosions >= 3) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    activeExplosions++;
    const t = c.currentTime;
    const dur = 0.29;

    // Low-end sub thump
    const sub = c.createOscillator();
    const subGain = c.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(jitter(125, 0.1), t);
    sub.frequency.exponentialRampToValueAtTime(34, t + dur);
    subGain.gain.setValueAtTime(jitter(0.24, 0.1), t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    sub.connect(subGain).connect(c.destination);
    sub.start(t);
    sub.stop(t + dur + 0.02);

    // Filtered noise crackle burst
    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const filt = c.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(jitter(900, 0.15), t);
    filt.frequency.exponentialRampToValueAtTime(180, t + dur);
    filt.Q.value = 1.2;
    const nGain = c.createGain();
    nGain.gain.setValueAtTime(jitter(0.18, 0.1), t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.9);
    src.connect(filt).connect(nGain).connect(c.destination);
    src.start(t);
    src.stop(t + dur);

    // Crisp cyan hit ping (first 55 ms)
    const ping = c.createOscillator();
    const pGain = c.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(jitter(660, 0.12), t);
    ping.frequency.exponentialRampToValueAtTime(220, t + 0.06);
    pGain.gain.setValueAtTime(0.09, t);
    pGain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    ping.connect(pGain).connect(c.destination);
    ping.start(t);
    ping.stop(t + 0.07);

    sub.onended = () => { activeExplosions = Math.max(0, activeExplosions - 1); };
  }

  // Distinct heavy ship-damage / shield-impact crunch (330 ms)
  function shipDamage() {
    if (muted) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const dur = 0.33;

    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(260, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + dur);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + dur);
    gain.gain.setValueAtTime(0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(lp).connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);

    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.16, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(ng).connect(c.destination);
    src.start(t);
    src.stop(t + 0.17);
  }

  // Positive rising cyan energy chime (shield / GO / tutorial step)
  function chime() {
    if (muted) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    [523.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      const st = t + i * 0.055;
      osc.frequency.setValueAtTime(freq, st);
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.11, st + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.18);
      osc.connect(g).connect(c.destination);
      osc.start(st);
      osc.stop(st + 0.2);
    });
  }

  // Low-energy atmospheric space pad (optional, off by default)
  function startMusic() {
    if (muted || !musicOn || musicNodes) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const master = c.createGain();
    master.gain.setValueAtTime(0.0001, t);
    master.gain.linearRampToValueAtTime(0.045, t + 1.2); // subtle background level

    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, t);
    filter.Q.value = 1.5;

    // Slow LFO sweeps the pad filter every ~14 seconds
    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start(t);

    // Warm space fifth chord (D2, A2, F3)
    const oscs = [73.42, 110.0, 174.61].map((f, idx) => {
      const o = c.createOscillator();
      o.type = idx === 0 ? 'sine' : 'triangle';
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
    isMuted: () => muted,
    setMuted,
    isMusicEnabled: () => musicOn,
    setMusicEnabled,
  };
})();
