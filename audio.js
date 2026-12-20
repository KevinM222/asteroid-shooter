// Asteroid Shooter – Web Audio API retro-arcade sound effects, themed sound packs & optional ambient space loop.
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
  let soundPackId = 0; // 0 = Default, 301-305 = Serious, 306-310 = Silly, 311-314 = Holiday
  let nutcrackerStep = 0;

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

  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => {
    window.addEventListener(ev, unlock, { passive: true });
  });

  function jitter(base, pct) {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  // Helpers to build compact Web Audio synth voices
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

  function formantHo(c, pitch, dur, vol, delay = 0) {
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(pitch, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.86, t + dur);
    const f1 = c.createBiquadFilter();
    f1.type = 'bandpass'; f1.frequency.setValueAtTime(480, t); f1.Q.value = 4.2;
    const f2 = c.createBiquadFilter();
    f2.type = 'bandpass'; f2.frequency.setValueAtTime(920, t); f2.Q.value = 5.0;
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(f1).connect(g);
    osc.connect(f2).connect(g);
    g.connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.015);
    return osc;
  }

  function playLaserByPack(c, pack) {
    const t = c.currentTime;
    switch (pack) {
      // --- 5 Serious ---
      case 301: { // Pulse Blaster: tight FM sci-fi pew
        const car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), g = c.createGain();
        car.type = 'sine'; mod.type = 'sine';
        car.frequency.setValueAtTime(jitter(1480, 0.07), t);
        car.frequency.exponentialRampToValueAtTime(jitter(310, 0.07), t + 0.08);
        mod.frequency.setValueAtTime(420, t);
        mg.gain.setValueAtTime(260, t); mg.gain.exponentialRampToValueAtTime(10, t + 0.08);
        g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.11, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.085);
        mod.connect(mg).connect(car.frequency); car.connect(g).connect(c.destination);
        mod.start(t); car.start(t); mod.stop(t + 0.09); car.stop(t + 0.095);
        return car;
      }
      case 302: { // Railgun: high-velocity electromagnetic crack
        noise(c, 'highpass', 2400, 900, 1.5, 0.045, 0.11);
        return tone(c, 'sawtooth', jitter(2100, 0.06), jitter(150, 0.06), 0.075, 0.09);
      }
      case 303: { // Plasma Cannon: resonant lowpass-swept pulse
        const osc = c.createOscillator(), filt = c.createBiquadFilter(), g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(jitter(540, 0.07), t);
        osc.frequency.exponentialRampToValueAtTime(jitter(145, 0.07), t + 0.11);
        filt.type = 'lowpass'; filt.Q.value = 6.5;
        filt.frequency.setValueAtTime(2200, t); filt.frequency.exponentialRampToValueAtTime(260, t + 0.11);
        g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.115);
        osc.connect(filt).connect(g).connect(c.destination);
        osc.start(t); osc.stop(t + 0.125);
        return osc;
      }
      case 304: { // Starfighter: crisp detuned twin pew-pew
        tone(c, 'square', jitter(1360, 0.05), jitter(290, 0.05), 0.075, 0.055);
        return tone(c, 'triangle', jitter(1290, 0.05), jitter(260, 0.05), 0.085, 0.08);
      }
      case 305: { // Hyperion Heavy: deep bass-cannon volley
        tone(c, 'triangle', jitter(640, 0.06), jitter(140, 0.06), 0.09, 0.07);
        return tone(c, 'sawtooth', jitter(340, 0.06), jitter(78, 0.06), 0.115, 0.11);
      }
      // --- 5 Silly ---
      case 306: { // Rubber Duck: squeaky toy chirp
        const osc = c.createOscillator(), g = c.createGain();
        osc.type = 'triangle';
        const f = jitter(760, 0.08);
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 1.9, t + 0.042);
        osc.frequency.exponentialRampToValueAtTime(f * 1.15, t + 0.095);
        g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.12, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.1);
        osc.connect(g).connect(c.destination); osc.start(t); osc.stop(t + 0.11);
        return osc;
      }
      case 307: { // Cartoon Boing: springy slide-whistle pew
        return tone(c, 'sine', jitter(440, 0.08), jitter(1380, 0.08), 0.095, 0.11);
      }
      case 308: { // Kazoo Choir: buzzy kazoo toot
        const osc = c.createOscillator(), filt = c.createBiquadFilter(), g = c.createGain();
        osc.type = 'sawtooth';
        const f = jitter(490, 0.09);
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.linearRampToValueAtTime(f * 1.28, t + 0.085);
        filt.type = 'bandpass'; filt.frequency.value = 1350; filt.Q.value = 3.2;
        g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.13, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.095);
        osc.connect(filt).connect(g).connect(c.destination); osc.start(t); osc.stop(t + 0.105);
        return osc;
      }
      case 309: { // Cat Meow: synthesized "mew!"
        const osc = c.createOscillator(), filt = c.createBiquadFilter(), g = c.createGain();
        osc.type = 'triangle';
        const f = jitter(680, 0.08);
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 1.55, t + 0.04);
        osc.frequency.exponentialRampToValueAtTime(f * 0.85, t + 0.115);
        filt.type = 'bandpass'; filt.frequency.setValueAtTime(1600, t); filt.frequency.exponentialRampToValueAtTime(950, t + 0.115); filt.Q.value = 2.4;
        g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.14, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.12);
        osc.connect(filt).connect(g).connect(c.destination); osc.start(t); osc.stop(t + 0.13);
        return osc;
      }
      case 310: { // Disco Funk: synth-wah zap
        const osc = c.createOscillator(), filt = c.createBiquadFilter(), g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(jitter(330, 0.07), t);
        osc.frequency.exponentialRampToValueAtTime(jitter(660, 0.07), t + 0.05);
        osc.frequency.exponentialRampToValueAtTime(jitter(240, 0.07), t + 0.095);
        filt.type = 'bandpass'; filt.Q.value = 4.5;
        filt.frequency.setValueAtTime(500, t); filt.frequency.exponentialRampToValueAtTime(2400, t + 0.05); filt.frequency.exponentialRampToValueAtTime(600, t + 0.095);
        g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.13, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.1);
        osc.connect(filt).connect(g).connect(c.destination); osc.start(t); osc.stop(t + 0.11);
        return osc;
      }
      // --- 4 Holiday ---
      case 311: { // Sleigh Bells: crisp jingle-bell laser
        noise(c, 'bandpass', 5800, 4200, 3.5, 0.08, 0.08);
        tone(c, 'sine', jitter(2637, 0.03), jitter(2637, 0.03), 0.09, 0.065);
        return tone(c, 'sine', jitter(3136, 0.03), jitter(3136, 0.03), 0.085, 0.055);
      }
      case 312: { // Snowball Pop: frosty ice-chime shot
        tone(c, 'sine', jitter(1568, 0.06), jitter(2093, 0.06), 0.07, 0.085);
        return noise(c, 'bandpass', 1800, 900, 1.8, 0.06, 0.07);
      }
      case 313: { // Nutcracker: celesta music-box chime
        const notes = [1318.5, 1661.2, 1975.5, 1568.0];
        const f = notes[nutcrackerStep++ % notes.length];
        tone(c, 'sine', f * 2, f * 2, 0.055, 0.04);
        return tone(c, 'sine', f, f * 0.995, 0.11, 0.095);
      }
      case 314: { // Santa Ho-Ho-Ho: quick cheerful "Ho!" + tiny bell glint
        tone(c, 'sine', 2637, 2637, 0.05, 0.035);
        return formantHo(c, jitter(220, 0.07), 0.095, 0.16);
      }
      default: { // 0: Default Arcade blaster (85 ms)
        return tone(c, 'triangle', jitter(1120, 0.08), jitter(230, 0.08), 0.085, jitter(0.11, 0.12));
      }
    }
  }

  function playExplosionByPack(c, pack) {
    switch (pack) {
      // --- 5 Serious ---
      case 301: { // Pulse Blaster
        noise(c, 'bandpass', 1100, 220, 1.4, 0.24, 0.16);
        tone(c, 'sine', 780, 240, 0.06, 0.09);
        return tone(c, 'sine', jitter(140, 0.08), 38, 0.25, 0.24);
      }
      case 302: { // Railgun: sharp metallic shatter
        noise(c, 'highpass', 1600, 320, 1.0, 0.24, 0.19);
        tone(c, 'sawtooth', jitter(420, 0.1), 70, 0.16, 0.12);
        return tone(c, 'sine', jitter(150, 0.08), 32, 0.26, 0.24);
      }
      case 303: { // Plasma Cannon: sizzling plasma burst
        noise(c, 'bandpass', 1800, 340, 2.2, 0.28, 0.17);
        tone(c, 'sawtooth', jitter(320, 0.08), 65, 0.22, 0.11);
        return tone(c, 'sine', jitter(110, 0.08), 30, 0.29, 0.24);
      }
      case 304: { // Starfighter: booming space detonation
        noise(c, 'lowpass', 1400, 140, 1.0, 0.31, 0.2);
        tone(c, 'triangle', 540, 120, 0.09, 0.1);
        return tone(c, 'sine', jitter(130, 0.08), 28, 0.32, 0.26);
      }
      case 305: { // Hyperion Heavy: seismic shockwave
        noise(c, 'lowpass', 900, 95, 0.9, 0.36, 0.22);
        tone(c, 'sawtooth', 160, 36, 0.3, 0.12);
        return tone(c, 'sine', jitter(95, 0.08), 24, 0.36, 0.28);
      }
      // --- 5 Silly ---
      case 306: { // Rubber Duck: comical boing-pop shatter
        tone(c, 'triangle', 620, 1320, 0.06, 0.12);
        tone(c, 'sine', 420, 160, 0.16, 0.16, 0.04);
        return tone(c, 'sine', 240, 520, 0.18, 0.14, 0.06);
      }
      case 307: { // Cartoon Boing: spring + splat pop
        noise(c, 'bandpass', 700, 1800, 2.5, 0.12, 0.14);
        tone(c, 'sine', 190, 620, 0.12, 0.16);
        return tone(c, 'sine', 620, 220, 0.14, 0.14, 0.1);
      }
      case 308: { // Kazoo Choir: party-horn confetti pop
        noise(c, 'highpass', 1200, 400, 1.0, 0.1, 0.15);
        tone(c, 'sawtooth', 523, 659, 0.12, 0.09, 0.03);
        return tone(c, 'sawtooth', 659, 784, 0.14, 0.09, 0.09);
      }
      case 309: { // Cat Meow: playful purr-pop
        tone(c, 'triangle', 880, 1320, 0.07, 0.1);
        tone(c, 'sine', 520, 260, 0.12, 0.12, 0.04);
        return tone(c, 'triangle', 320, 180, 0.16, 0.12, 0.06);
      }
      case 310: { // Disco Funk: shimmering disco-ball shatter
        [1568, 2093, 2637, 3136].forEach((f, idx) => tone(c, 'sine', jitter(f, 0.04), f * 0.9, 0.12, 0.065, idx * 0.025));
        noise(c, 'highpass', 3200, 1400, 1.2, 0.18, 0.11);
        return tone(c, 'sine', 140, 52, 0.22, 0.18);
      }
      // --- 4 Holiday ---
      case 311: { // Sleigh Bells: chime-burst shatter
        noise(c, 'bandpass', 5200, 3200, 3.0, 0.2, 0.11);
        [2093, 2637, 3136].forEach((f, i) => tone(c, 'sine', f, f, 0.16, 0.065, i * 0.03));
        return tone(c, 'sine', 140, 48, 0.22, 0.18);
      }
      case 312: { // Snowball Pop: crunchy snow-poof
        noise(c, 'lowpass', 1500, 280, 0.9, 0.22, 0.18);
        tone(c, 'sine', 1320, 1760, 0.07, 0.07);
        return tone(c, 'sine', 160, 55, 0.2, 0.18);
      }
      case 313: { // Nutcracker: toy-drum + music-box chord
        tone(c, 'sine', 1046.5, 1046.5, 0.14, 0.07);
        tone(c, 'sine', 1318.5, 1318.5, 0.14, 0.07, 0.035);
        tone(c, 'sine', 1568.0, 1568.0, 0.16, 0.07, 0.07);
        return tone(c, 'sine', 180, 62, 0.2, 0.22);
      }
      case 314: { // Santa Ho-Ho-Ho: cheerful "Ho-Ho-Ho!" + sleigh sparkle
        formantHo(c, 220, 0.08, 0.15, 0);
        formantHo(c, 196, 0.08, 0.15, 0.085);
        tone(c, 'sine', 2637, 2637, 0.12, 0.055, 0.04);
        return formantHo(c, 174, 0.11, 0.16, 0.17);
      }
      default: { // 0: Default Arcade explosion (290 ms)
        noise(c, 'bandpass', jitter(900, 0.15), 180, 1.2, 0.29 * 0.9, jitter(0.18, 0.1));
        tone(c, 'sine', jitter(660, 0.12), 220, 0.06, 0.09);
        return tone(c, 'sine', jitter(125, 0.1), 34, 0.29, jitter(0.24, 0.1));
      }
    }
  }

  function playShipDamageByPack(c, pack) {
    switch (pack) {
      // --- 5 Serious ---
      case 301:
        tone(c, 'sawtooth', 260, 64, 0.3, 0.18);
        noise(c, 'bandpass', 600, 150, 1.4, 0.25, 0.18);
        return;
      case 302:
        tone(c, 'square', 340, 58, 0.32, 0.16);
        noise(c, 'highpass', 1200, 240, 1.0, 0.28, 0.2);
        return;
      case 303:
        tone(c, 'sawtooth', 190, 42, 0.34, 0.2);
        noise(c, 'bandpass', 1400, 180, 2.0, 0.28, 0.18);
        return;
      case 304: // klaxon impact
        tone(c, 'square', 440, 320, 0.14, 0.14);
        tone(c, 'square', 320, 180, 0.18, 0.14, 0.13);
        noise(c, 'lowpass', 700, 120, 1.0, 0.28, 0.18);
        return;
      case 305: // reactor alarm + seismic thud
        tone(c, 'sawtooth', 140, 32, 0.38, 0.24);
        tone(c, 'square', 380, 220, 0.28, 0.12);
        noise(c, 'lowpass', 550, 90, 0.9, 0.34, 0.2);
        return;
      // --- 5 Silly ---
      case 306: // deflated rubber-duck squeak
        tone(c, 'triangle', 1100, 240, 0.32, 0.18);
        tone(c, 'sine', 220, 75, 0.22, 0.16, 0.08);
        return;
      case 307: // cartoon bonk
        tone(c, 'sine', 340, 95, 0.18, 0.24);
        tone(c, 'triangle', 520, 180, 0.16, 0.14, 0.07);
        return;
      case 308: // sad trombone wah-wah-wah
        tone(c, 'sawtooth', 311, 293, 0.12, 0.12, 0);
        tone(c, 'sawtooth', 293, 277, 0.12, 0.12, 0.11);
        tone(c, 'sawtooth', 261, 210, 0.2, 0.14, 0.22);
        return;
      case 309: // startled cat hiss-yowl
        noise(c, 'highpass', 2600, 1800, 1.5, 0.22, 0.16);
        tone(c, 'sawtooth', 920, 380, 0.28, 0.13, 0.04);
        return;
      case 310: // vinyl record scratch
        noise(c, 'bandpass', 2400, 420, 3.0, 0.2, 0.18);
        tone(c, 'sawtooth', 680, 110, 0.14, 0.15);
        tone(c, 'sawtooth', 140, 520, 0.12, 0.14, 0.12);
        return;
      // --- 4 Holiday ---
      case 311: // heavy sleigh-bell jolt
        tone(c, 'sawtooth', 190, 55, 0.3, 0.19);
        noise(c, 'bandpass', 4800, 1800, 2.5, 0.26, 0.14);
        return;
      case 312: // icy shiver crunch
        noise(c, 'bandpass', 2200, 360, 1.5, 0.28, 0.2);
        tone(c, 'triangle', 740, 180, 0.24, 0.14);
        return;
      case 313: // timpani + dissonant toy chime
        tone(c, 'sine', 165, 58, 0.32, 0.25);
        tone(c, 'sine', 1175, 1108, 0.22, 0.09);
        tone(c, 'sine', 830, 784, 0.22, 0.09, 0.04);
        return;
      case 314: // chimney thump + deep "Oh-ho!"
        tone(c, 'sine', 130, 38, 0.34, 0.25);
        formantHo(c, 155, 0.22, 0.17, 0.04);
        noise(c, 'bandpass', 4200, 1600, 2.5, 0.18, 0.1, 0.06);
        return;
      default: { // 0: Default heavy ship-damage / shield-impact crunch (330 ms)
        const t = c.currentTime;
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(210, t);
        osc.frequency.exponentialRampToValueAtTime(48, t + 0.33);
        g.gain.setValueAtTime(0.2, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.33);
        osc.connect(g).connect(c.destination);
        osc.start(t);
        osc.stop(t + 0.35);
        noise(c, 'lowpass', 720, 140, 1.0, 0.28, 0.22);
      }
    }
  }

  function laser() {
    if (muted) return;
    const nowMs = performance.now();
    if (nowMs - lastLaserAt < 55 || activeLasers >= 3) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    lastLaserAt = nowMs;
    activeLasers++;
    const node = playLaserByPack(c, soundPackId);
    if (node) node.onended = () => { activeLasers = Math.max(0, activeLasers - 1); };
    else setTimeout(() => { activeLasers = Math.max(0, activeLasers - 1); }, 130);
  }

  function explosion() {
    if (muted || activeExplosions >= 3) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    activeExplosions++;
    const node = playExplosionByPack(c, soundPackId);
    if (node) node.onended = () => { activeExplosions = Math.max(0, activeExplosions - 1); };
    else setTimeout(() => { activeExplosions = Math.max(0, activeExplosions - 1); }, 340);
  }

  function shipDamage() {
    if (muted) return;
    const c = getCtx();
    if (!c || c.state !== 'running') return;
    playShipDamageByPack(c, soundPackId);
  }

  // Preview a specific sound pack in the Hangar (laser -> hit -> ship damage)
  function previewPack(packId) {
    if (muted) return;
    unlock();
    const c = getCtx();
    if (!c) return;
    const run = () => {
      const id = Number(packId) || 0;
      playLaserByPack(c, id);
      setTimeout(() => { if (!muted && c.state === 'running') playExplosionByPack(c, id); }, 200);
      setTimeout(() => { if (!muted && c.state === 'running') playShipDamageByPack(c, id); }, 560);
    };
    if (c.state === 'suspended') c.resume().then(run).catch(() => {});
    else run();
  }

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
    soundPackId = Number(id) || 0;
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
    getSoundPack: () => soundPackId,
    previewPack,
    isMuted: () => muted,
    setMuted,
    isMusicEnabled: () => musicOn,
    setMusicEnabled,
  };
})();
