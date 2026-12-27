// Asteroid Shooter – UI upgrade helpers (presentation only: no game rules, scoring or contract calls change).
// Loaded with defer after game.js.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const LB_V2 = '0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca';
  const AST = '0xcEFB2484932595ffFC809a27B8A5b106A8E1715A';
  const RPC = 'https://mainnet.base.org';

  // ---------- In-game HUD: mirrors the existing score/missed text and the top-bar shields/lives ----------
  const sd = $('score-display');
  let hud = null;
  if (sd) {
    hud = document.createElement('div');
    hud.id = 'hud';
    hud.setAttribute('aria-hidden', 'true');
    hud.setAttribute('aria-live', 'polite');
    const item = (cls, label) => {
      const d = document.createElement('div'); d.className = 'hud-item ' + cls;
      const l = document.createElement('span'); l.className = 'hud-label'; l.textContent = label;
      const v = document.createElement('span'); v.className = 'hud-value';
      d.append(l, v); return d;
    };
    hud.append(item('hud-score', 'Score'), item('hud-shields', 'Shields'), item('hud-misses', 'Missed'), item('hud-lives', 'Lives'));
    const sr = document.createElement('span'); // keep the original text for assistive tech / other scripts
    sr.className = 'hud-sr'; sr.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;';
    sd.replaceChildren(hud, sr);
    sd._sr = sr;
  }
  const num = (s) => { const m = String(s || '').match(/-?\d+/); return m ? m[0] : null; };
  const setT = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
  function syncHud() {
    if (!hud) return;
    const txt = sd._sr.textContent || '';
    const m = txt.match(/Score:\s*(\d+)\s*\|\s*Missed:\s*(\d+)\s*\/\s*(\d+)/);
    const score = m ? m[1] : '0', missed = m ? +m[2] : 0, allowed = m ? m[3] : '3';
    setT(hud.querySelector('.hud-score .hud-value'), score);
    const mv = hud.querySelector('.hud-misses .hud-value');
    setT(mv, missed + '/' + allowed);
    mv.classList.toggle('danger', missed >= +allowed - 1 && missed > 0);
    const sh = num($('shields')?.textContent), shMax = (String($('shields')?.textContent || '').match(/\/\s*(\d+)/) || [])[1] || '3';
    const sv = hud.querySelector('.hud-shields .hud-value');
    const n = sh === null ? +shMax : +sh;
    setT(sv, '◆'.repeat(Math.max(0, n)) + '◇'.repeat(Math.max(0, +shMax - n)));
    sv.setAttribute('aria-label', n + ' of ' + shMax + ' shields');
    const lv = $('lives')?.textContent || '';
    setT(hud.querySelector('.hud-lives .hud-value'), /:\s*–/.test(lv) ? '–' : (num(lv) ?? '–'));
  }
  if (sd) {
    // game.js writes score-display via innerText, which replaces our children: rebuild, then mirror.
    const rebuild = () => {
      if (sd.firstChild !== hud || sd.childNodes.length > 2 || !sd.contains(hud)) {
        const txt = sd.textContent;
        sd.replaceChildren(hud, sd._sr);
        setT(sd._sr, txt);
      }
      syncHud();
    };
    new MutationObserver(rebuild).observe(sd, { childList: true, characterData: true, subtree: true });
    for (const id of ['shields', 'lives']) { const el = $(id); if (el) new MutationObserver(syncHud).observe(el, { childList: true, characterData: true, subtree: true }); }
    sd._sr.textContent = 'Score: 0 | Missed: 0/3';
    syncHud();
  }

  // ---------- Home: explain the disabled Start button to guests ----------
  const start = $('start-game'), connect = $('connect-wallet');
  if (start && start.parentElement) {
    const hint = document.createElement('div');
    hint.id = 'start-hint';
    hint.textContent = 'Tap Connect Wallet to sign in and play';
    start.parentElement.insertAdjacentElement('afterend', hint);
    const upd = () => { hint.hidden = !(start.disabled && connect && !connect.classList.contains('wallet-chip')); };
    new MutationObserver(upd).observe(start, { attributes: true, attributeFilter: ['disabled'] });
    if (connect) new MutationObserver(upd).observe(connect, { attributes: true, attributeFilter: ['class'] });
    upd();
  }

  // ---------- Leaderboard + AST facts: ranked rows, "You" highlight, and loading for guests ----------
  const ul = $('leaderboard-list');
  const short = (a) => a ? a.slice(0, 6) + '…' : '';
  const cleanName = (name, fb) => {
    const n = String(name ?? '').replace(/[\u0000-\u001F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
    return Array.from(n).slice(0, 32).join('') || fb;
  };
  function me() {
    const full = connect && connect.classList.contains('wallet-chip') ? (connect.dataset.wallet || '') : '';
    const chip = /^0x[0-9a-fA-F]{40}$/.test(full)
      ? full.slice(0, 6) + '...' + full.slice(-4)
      : (connect && connect.classList.contains('wallet-chip') ? connect.textContent.trim() : '');
    const m = chip.match(/^(0x[0-9a-fA-F]{4})\.\.\.([0-9a-fA-F]{4})$/);
    return m ? { pre: m[1].toLowerCase(), post: m[2].toLowerCase() } : null;
  }
  function msg(text) {
    const li = document.createElement('li'); li.className = 'lb-msg'; li.textContent = text; return li;
  }
  let busy = false;
  function decorate() {
    if (!ul || busy) return;
    const items = [...ul.children];
    if (!items.length || items.some((li) => li.classList.contains('lb-row') || li.classList.contains('lb-msg'))) return;
    busy = true;
    try {
      if (items.length === 1 && /error/i.test(items[0].textContent)) { ul.replaceChildren(msg('Leaderboard unavailable right now. Try again later.')); return; }
      const mine = me();
      const rows = items.map((li, i) => {
        const t = li.textContent;
        const mm = t.match(/^(.*)\s\((0x[0-9a-fA-F]{4,6}(?:…|\.\.\.)?)\):\s*(\d+)\s*$/);
        const row = document.createElement('li'); row.className = 'lb-row';
        if (li.dataset.addr) row.dataset.addr = li.dataset.addr;
        const rank = document.createElement('span'); rank.className = 'lb-rank'; rank.textContent = (i + 1) + '';
        const name = document.createElement('span'); name.className = 'lb-name';
        const score = document.createElement('span'); score.className = 'lb-score';
        if (mm) {
          name.textContent = mm[1];
          if (!mm[1].toLowerCase().startsWith(mm[2].slice(0, 6).toLowerCase())) { const ad = document.createElement('span'); ad.className = 'lb-addr'; ad.textContent = mm[2]; name.append(ad); }
          score.textContent = Number(mm[3]).toLocaleString();
          const pre = mm[2].slice(0, 6).toLowerCase();
          if (mine && pre === mine.pre) { row.classList.add('lb-you'); const y = document.createElement('span'); y.className = 'lb-you-tag'; y.textContent = 'You'; name.append(y); }
        } else { name.textContent = t; }
        row.append(rank, name, score);
        return row;
      });
      ul.replaceChildren(...rows);
    } finally { busy = false; }
  }
  function renderTop(top) {
    if (!ul) return;
    if (!top.length) { ul.replaceChildren(msg('No scores yet. Be the first on the board!')); return; }
    busy = true;
    ul.replaceChildren(...top.map((s) => {
      const li = document.createElement('li');
      const addr = String(s.player || '');
      if (/^0x[0-9a-fA-F]{40}$/.test(addr)) li.dataset.addr = addr.toLowerCase();
      li.textContent = cleanName(s.playerName, 'Anonymous') + ' (' + addr.slice(0, 6) + '…): ' + String(s.score);
      return li;
    }));
    busy = false;
    decorate();
  }
  if (ul) {
    new MutationObserver(decorate).observe(ul, { childList: true });
    decorate();
  }

  // Guests never connect, so game.js (which only reads after sign-in) leaves the board empty and
  // "AST Facts: Loading…" forever. Read the same public views over the public Base RPC instead.
  async function guestReads() {
    if (!window.ethers) return;
    const signedIn = connect && connect.classList.contains('wallet-chip');
    try {
      const p = new ethers.JsonRpcProvider(RPC, 8453, { staticNetwork: true });
      if (ul && !ul.children.length && !signedIn) {
        ul.replaceChildren(msg('Loading leaderboard…'));
        try {
          const c = new ethers.Contract(LB_V2, ['function getTopScores(uint256 count) view returns (tuple(address player, uint256 score, string playerName)[])'], p);
          const top = await c.getTopScores(5);
          if (ul.children.length === 1 && ul.firstChild.classList?.contains('lb-msg')) renderTop([...top]);
        } catch (e) { if (ul.firstChild?.classList?.contains('lb-msg')) ul.replaceChildren(msg('Leaderboard unavailable right now.')); }
      }
      const facts = $('ast-facts');
      if (facts && /Loading/.test(facts.textContent) && !signedIn) {
        try {
          const t = new ethers.Contract(AST, ['function totalSupply() view returns (uint256)'], p);
          const total = Number(ethers.formatEther(await t.totalSupply()));
          if (/Loading/.test(facts.textContent)) {
            const left = 1e9 - total;
            facts.textContent = 'AST Facts: ' + total.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' minted so far – ' + (left > 0 ? left.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' left to grind!' : 'Unlimited potential!') + ' 🚀';
          }
        } catch (e) { if (/Loading/.test(facts.textContent)) facts.textContent = 'AST Facts: unavailable right now'; }
      }
      // prize pot for guests
      const pot = $('pot-balance');
      if (pot && !signedIn && pot.textContent.trim() === '0') {
        try {
          const c = new ethers.Contract(LB_V2, ['function prizePot() view returns (uint256)'], p);
          const v = ethers.formatUnits(await c.prizePot(), 6);
          if (!connect.classList.contains('wallet-chip') && pot.textContent.trim() === '0') pot.textContent = v;
        } catch (e) {}
      }
    } catch (e) {}
  }
  // If the guest read fails before it starts, don't leave "Loading leaderboard…" behind.
  setTimeout(guestReads, 1200);
  if (ul) setTimeout(() => { if (ul.children.length === 1 && ul.firstChild.classList?.contains('lb-msg') && /Loading/.test(ul.textContent)) ul.replaceChildren(msg('Leaderboard unavailable right now.')); }, 15000);
  if (ul) setTimeout(() => { if (!ul.children.length) ul.replaceChildren(msg('Sign in to load the leaderboard.')); }, 20000);

  // ---------- Audio mute button, ambient music toggle & HUD shield-hit pulse ----------
  const muteBtn = $('mute-btn');
  const musicBox = $('music-setting');
  function syncAudioUi() {
    if (!window.AstAudio) return;
    const m = window.AstAudio.isMuted();
    if (muteBtn) {
      muteBtn.setAttribute('aria-pressed', String(m));
      muteBtn.setAttribute('aria-label', m ? 'Unmute sound' : 'Mute sound');
      muteBtn.title = m ? 'Sound muted (tap to unmute)' : 'Sound on (tap to mute)';
      muteBtn.textContent = m ? '🔇' : '🔊';
    }
    if (musicBox) musicBox.checked = window.AstAudio.isMusicEnabled();
  }
  if (muteBtn) {
    muteBtn.addEventListener('click', () => {
      if (!window.AstAudio) return;
      window.AstAudio.setMuted(!window.AstAudio.isMuted());
      syncAudioUi();
    });
  }
  if (musicBox) {
    musicBox.addEventListener('change', () => {
      if (!window.AstAudio) return;
      window.AstAudio.setMusicEnabled(musicBox.checked);
      syncAudioUi();
    });
  }
  window.addEventListener('ast:audio-change', syncAudioUi);
  syncAudioUi();

  window.addEventListener('ast:shield-hit', () => {
    const sh = hud?.querySelector('.hud-shields');
    if (!sh) return;
    sh.classList.remove('hit');
    void sh.offsetWidth;
    sh.classList.add('hit');
    setTimeout(() => sh.classList.remove('hit'), 320);
  });

  // ---------- First-run contextual onboarding tutorial (runs before startGame; never affects score checks) ----------
  const TUT_KEY = 'ast:tutorial:done';
  const STEPS = [
    {
      title: 'Move your ship',
      body: 'Drag on the game screen, tilt your phone, or use ← → arrow keys. Try moving left and right.',
      kind: 'move',
    },
    {
      title: 'Destroy asteroids',
      body: 'During a round your ship auto-fires. Tap Fire below (or press Space) to blast the practice target!',
      kind: 'shoot',
    },
    {
      title: 'Watch your shields',
      body: 'Shields absorb 3 hits before your round ends. Missing 3 asteroids also ends the round.',
      kind: 'shields',
    },
    {
      title: 'Save scores & earn AST',
      body: 'Sign in to save your high score on the Base leaderboard and earn AST tokens. Optional — you can sign in anytime.',
      kind: 'signin',
    },
  ];

  let tutEl = null;
  let tutStep = 0;
  let tutOpen = false;
  let tutHighlightEl = null;

  function clearHighlight() {
    if (tutHighlightEl) { tutHighlightEl.classList.remove('tut-highlight'); tutHighlightEl = null; }
  }

  function closeTutorial(markDone = true) {
    tutOpen = false;
    clearHighlight();
    window.__astTutorial?.stop();
    if (tutEl) tutEl.hidden = true;
    if (markDone) {
      try { localStorage.setItem(TUT_KEY, '1'); } catch (e) {}
    }
  }

  function renderStep() {
    if (!tutEl) return;
    clearHighlight();
    const s = STEPS[tutStep];
    const dots = STEPS.map((_, i) => '<span class="tut-dot ' + (i < tutStep ? 'done' : i === tutStep ? 'active' : '') + '"></span>').join('');
    const signedIn = !!(connect && connect.classList.contains('wallet-chip'));

    let actionsHtml = '';
    if (s.kind === 'shoot') {
      actionsHtml = '<button type="button" class="tut-btn-secondary" id="tut-fire">Fire laser</button>' +
                    '<button type="button" class="tut-btn-primary" id="tut-next">Next</button>';
    } else if (s.kind === 'signin') {
      actionsHtml = (!signedIn ? '<button type="button" class="tut-btn-connect" id="tut-connect">Connect Wallet</button>' : '') +
                    '<button type="button" class="tut-btn-primary" id="tut-done">' + (signedIn ? 'Start Playing' : 'Got it') + '</button>';
    } else {
      actionsHtml = '<button type="button" class="tut-btn-primary" id="tut-next">Next</button>';
    }

    tutEl.innerHTML =
      '<div class="tut-top">' +
        '<div><span class="tut-step">Step ' + (tutStep + 1) + ' of ' + STEPS.length + '</span><span class="tut-dots">' + dots + '</span></div>' +
        '<button type="button" class="tut-skip" id="tut-skip" aria-label="Skip tutorial">Skip</button>' +
      '</div>' +
      '<h3 class="tut-title">' + s.title + '</h3>' +
      '<p class="tut-body">' + s.body + '</p>' +
      '<div class="tut-status" id="tut-status" aria-live="polite"></div>' +
      '<div class="tut-actions">' + actionsHtml + '</div>';

    $('tut-skip')?.addEventListener('click', () => closeTutorial(true));
    $('tut-next')?.addEventListener('click', () => {
      window.AstAudio?.chime();
      tutStep++;
      if (tutStep >= STEPS.length) closeTutorial(true);
      else renderStep();
    });
    $('tut-done')?.addEventListener('click', () => {
      window.AstAudio?.chime();
      closeTutorial(true);
    });
    $('tut-fire')?.addEventListener('click', () => {
      window.AstAudio?.unlock();
      window.__astTutorial?.firePractice();
    });
    $('tut-connect')?.addEventListener('click', () => {
      closeTutorial(true);
      connect?.click();
    });

    if (s.kind === 'shoot') {
      window.__astTutorial?.spawnTarget();
    } else {
      window.__astTutorial?.clearTarget();
    }

    if (s.kind === 'shields') {
      const shEl = $('shields');
      if (shEl) {
        shEl.classList.add('tut-highlight');
        tutHighlightEl = shEl;
        try { shEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
      }
    }
  }

  function openTutorial(stepIndex = 0) {
    if (document.body.classList.contains('game-mode')) return;
    if (!tutEl) {
      tutEl = document.createElement('div');
      tutEl.id = 'tutorial-overlay';
      tutEl.setAttribute('role', 'dialog');
      tutEl.setAttribute('aria-label', 'How to play Asteroid Shooter');
      document.body.appendChild(tutEl);
    }
    tutStep = Math.max(0, Math.min(STEPS.length - 1, stepIndex));
    tutOpen = true;
    tutEl.hidden = false;
    window.__astTutorial?.start();
    renderStep();
  }

  window.addEventListener('ast:tut-moved', () => {
    if (!tutOpen || STEPS[tutStep]?.kind !== 'move') return;
    const st = $('tut-status');
    if (st && !st.textContent) {
      st.textContent = 'Nice! Ship movement ready.';
      window.AstAudio?.chime();
    }
  });
  window.addEventListener('ast:tut-shot', () => {
    if (!tutOpen || STEPS[tutStep]?.kind !== 'shoot') return;
    const st = $('tut-status');
    if (st) st.textContent = 'Direct hit! Tap Next to continue.';
  });
  window.addEventListener('keydown', (e) => {
    if (tutOpen && e.key === 'Escape') closeTutorial(true);
  });

  // Replay tutorial button in Settings
  const replayBtn = $('replay-tutorial');
  if (replayBtn) {
    replayBtn.addEventListener('click', () => {
      const panel = $('settings-panel');
      const gear = $('settings-btn');
      if (panel) panel.hidden = true;
      if (gear) gear.setAttribute('aria-expanded', 'false');
      openTutorial(0);
    });
  }

  // Expose helper for debugging/screenshots (no secrets)
  window.__astOpenTutorial = openTutorial;
  window.__astCloseTutorial = closeTutorial;

  // Show once on first visit after Phaser boots (unless already completed or dismissed)
  setTimeout(() => {
    try {
      if (localStorage.getItem(TUT_KEY) !== '1' && !document.body.classList.contains('game-mode')) {
        openTutorial(0);
      }
    } catch (e) {}
  }, 900);


  // ---------- Ship Hangar modal (Ship Skins, Lasers, Shields — 100% cosmetic, gated on /api/cosmetics-config) ----------
  const hexCss = (n) => '#' + Number(n).toString(16).padStart(6, '0');
  let hangarModal = null;
  let hangarTab = 'ship';
  let hangarNotice = null; // { kind: 'ok'|'err'|'info', text: string }
  let hangarBuyingId = null;
  let hangarSelected = null; // item id whose needs-message is shown
  let hangarScrollToNeeds = false;

  // What blocks buying this item, as plain sentences. Empty array = affordable.
  function buyBlockers(st, item) {
    const out = [];
    if (!st.connected) { out.push('Sign in to buy with your earned AST.'); return out; }
    const a = st.afford || {};
    if (a.chainId !== null && a.chainId !== undefined && Number(a.chainId) !== 8453) out.push('Your wallet is not on Base. Switch your wallet to the Base network.');
    if (a.astWei !== null && a.astWei !== undefined) {
      const price = BigInt(Math.round(item.priceAst)) * 10n ** 18n;
      const have = BigInt(a.astWei);
      if (have < price) {
        const missing = price - have;
        const whole = (missing + 10n ** 18n - 1n) / 10n ** 18n; // round up so "need" is never short
        out.push('You need ' + whole.toString() + ' more AST. Play and submit scores to earn AST.');
      }
    }
    // Gas: only matters when it isn't sponsored. ETH is read on Base for the signed-in address
    // (for CDP / Base smart accounts that is the smart-account address that pays the operation).
    if (!a.sponsored && a.ethWei !== null && a.ethWei !== undefined) {
      const eth = BigInt(a.ethWei);
      const low = BigInt(a.lowGasWei || '100000000000000');
      if (a.smart ? eth === 0n : eth < low) out.push('You need a little ETH on Base for gas (~$0.01). Tap "+ Add funds" and choose "$3 ETH for gas".');
    }
    return out;
  }
  function affordState(st, item) {
    if (!st.connected || !st.afford || st.afford.astWei === null || st.afford.astWei === undefined) return 'unknown';
    return buyBlockers(st, item).length ? 'no' : 'ok';
  }
  function shortNeed(st, item) {
    const a = st.afford || {};
    const bits = [];
    if (a.chainId !== null && a.chainId !== undefined && Number(a.chainId) !== 8453) bits.push('Switch to Base');
    if (a.astWei !== null && a.astWei !== undefined) {
      const price = BigInt(Math.round(item.priceAst)) * 10n ** 18n, have = BigInt(a.astWei);
      if (have < price) bits.push('Need ' + ((price - have + 10n ** 18n - 1n) / 10n ** 18n).toString() + ' AST');
    }
    if (!a.sponsored && a.ethWei !== null && a.ethWei !== undefined) {
      const eth = BigInt(a.ethWei), low = BigInt(a.lowGasWei || '100000000000000');
      if (a.smart ? eth === 0n : eth < low) bits.push('Need ETH for gas');
    }
    return bits.join(' · ') || 'Can\'t buy yet';
  }

  function drawPreviewCanvas(canvas, catKey, item) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = 192, H = 192;
    canvas.width = W; canvas.height = H;
    // Mini nebula backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0a0e27');
    bg.addColorStop(1, '#1a0a3a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // Tiny stars
    ctx.fillStyle = 'rgba(226,232,240,0.45)';
    [[26,30,1.5],[152,44,1.8],[44,148,1.3],[160,136,1.5],[98,24,1.2],[134,92,1.2]].forEach(([x,y,r]) => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    });

    ctx.save();
    ctx.translate(W / 2, H / 2);

    const drawFighter = (sk, sc) => {
      ctx.save();
      ctx.scale(sc, sc);
      // Thruster glow
      const tg = ctx.createRadialGradient(0, 32, 2, 0, 32, 24);
      tg.addColorStop(0, hexCss(sk.thruster) + '88');
      tg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = tg;
      ctx.beginPath(); ctx.arc(0, 32, 24, 0, Math.PI * 2); ctx.fill();

      // Main silhouette
      ctx.beginPath();
      [[0,-32],[10,-8],[26,16],[16,24],[8,19],[0,23],[-8,19],[-16,24],[-26,16],[-10,-8]].forEach(([x,y], i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
      ctx.closePath();
      ctx.fillStyle = hexCss(sk.primary);
      ctx.fill();
      ctx.strokeStyle = hexCss(sk.trim);
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Wing panels
      ctx.fillStyle = hexCss(sk.panel);
      ctx.beginPath(); ctx.moveTo(5,-2); ctx.lineTo(20,15); ctx.lineTo(9,16); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-5,-2); ctx.lineTo(-20,15); ctx.lineTo(-9,16); ctx.closePath(); ctx.fill();

      // Themed motif accents (inside identical fighter silhouette)
      if (sk.motif === 'candycane') {
        ctx.fillStyle = '#EF4444';
        ctx.fillRect(-13, 2, 26, 4);
        ctx.fillRect(-18, 11, 36, 4);
      } else if (sk.motif === 'santa') {
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(-18, 18, 36, 3);
      } else if (sk.motif === 'disco') {
        ctx.fillStyle = '#00E5FF'; ctx.fillRect(-10, 3, 5, 5);
        ctx.fillStyle = '#EC4899'; ctx.fillRect(5, 3, 5, 5);
        ctx.fillStyle = '#FACC15'; ctx.fillRect(-2.5, 11, 5, 5);
      } else if (sk.motif === 'duck') {
        ctx.fillStyle = '#FF6B35';
        ctx.beginPath(); ctx.moveTo(0, -32); ctx.lineTo(6, -19); ctx.lineTo(-6, -19); ctx.closePath(); ctx.fill();
      }

      // Cockpit
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.ellipse(0, -10, 4.2, 7.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hexCss(sk.glow) + '77';
      ctx.beginPath(); ctx.ellipse(0, -8, 2.3, 4.2, 0, 0, Math.PI * 2); ctx.fill();

      // Thrusters
      ctx.fillStyle = hexCss(sk.thruster);
      ctx.beginPath(); ctx.moveTo(-11,21); ctx.lineTo(-4,21); ctx.lineTo(-7.5,33); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(4,21); ctx.lineTo(11,21); ctx.lineTo(7.5,33); ctx.closePath(); ctx.fill();
      ctx.restore();
    };

    const drawSleigh = (sc) => {
      ctx.save();
      ctx.scale(sc, sc);
      const gold = '#FACC15';
      // thruster glow behind
      const tg = ctx.createRadialGradient(0, 30, 2, 0, 30, 18);
      tg.addColorStop(0, 'rgba(250,204,21,0.55)'); tg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(0, 30, 18, 0, Math.PI * 2); ctx.fill();
      // runners with curled fronts
      ctx.strokeStyle = gold; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      [-18, 18].forEach((rx) => {
        ctx.beginPath(); ctx.moveTo(rx, 27); ctx.lineTo(rx, -20);
        ctx.arc(rx < 0 ? rx + 5 : rx - 5, -20, 5, rx < 0 ? Math.PI : 0, rx < 0 ? Math.PI * 1.85 : -Math.PI * 0.85, rx < 0);
        ctx.stroke();
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(rx, -8); ctx.lineTo(rx < 0 ? rx + 5 : rx - 5, -8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(rx, 16); ctx.lineTo(rx < 0 ? rx + 5 : rx - 5, 16); ctx.stroke();
        ctx.lineWidth = 2.6;
      });
      // body
      ctx.beginPath();
      ctx.moveTo(-13, 24); ctx.lineTo(-13, -18); ctx.arc(0, -18, 13, Math.PI, Math.PI * 2, false);
      ctx.lineTo(13, 24); ctx.arc(0, 24, 13, 0, Math.PI, false); ctx.closePath();
      ctx.fillStyle = '#DC2626'; ctx.fill(); ctx.strokeStyle = gold; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(0, -27, 5, Math.PI * 0.15, Math.PI * 1.6, false); ctx.stroke();
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-11, -12); ctx.lineTo(11, -12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-12, 21); ctx.lineTo(12, 21); ctx.stroke();
      // gift sack
      ctx.fillStyle = '#166534'; ctx.beginPath(); ctx.ellipse(0, 12, 8.5, 6.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.ellipse(0, 7, 8.5, 2.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#EF4444'; ctx.beginPath(); ctx.arc(-4, 13, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = gold; ctx.beginPath(); ctx.arc(3, 15, 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#00E5FF'; ctx.beginPath(); ctx.arc(0, 10, 2, 0, Math.PI * 2); ctx.fill();
      // seat + Santa hat from above
      ctx.fillStyle = '#7F1D1D'; ctx.beginPath(); ctx.roundRect(-9, -9, 18, 11, 3); ctx.fill();
      ctx.fillStyle = '#DC2626'; ctx.beginPath(); ctx.arc(0, -4, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(0, -4, 2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };

    if (catKey === 'ship') {
      if (item.motif === 'santa') drawSleigh(1.75); else drawFighter(item, 1.95);
    } else if (catKey === 'laser') {
      // Draw mini ship at bottom + styled laser bolt firing upward
      const baseShip = window.__astHangar?.catalog?.ship?.[0] || { primary: 0x00E5FF, trim: 0xE0FBFF, panel: 0x0A1636, thruster: 0xFF6B35, glow: 0x00E5FF };
      ctx.save(); ctx.translate(0, 46); drawFighter(baseShip, 0.95); ctx.restore();
      ctx.save(); ctx.translate(0, -24);
      if (item.style === 'twin') {
        [-10, 10].forEach((ox) => {
          ctx.fillStyle = hexCss(item.trail) + 'AA'; ctx.fillRect(ox - 3, 20, 6, 26);
          ctx.fillStyle = hexCss(item.outer);        ctx.fillRect(ox - 4.5, -28, 9, 52);
          ctx.fillStyle = hexCss(item.core);         ctx.fillRect(ox - 2, -24, 4, 40);
        });
      } else if (item.style === 'bubble') {
        ctx.fillStyle = hexCss(item.trail) + 'AA'; ctx.beginPath(); ctx.arc(0, 24, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = hexCss(item.outer); ctx.beginPath(); ctx.arc(0, -8, 13, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(-4, -12, 4, 0, Math.PI * 2); ctx.fill();
      } else if (item.style === 'rainbow') {
        ['#EF4444','#FACC15','#22C55E','#00E5FF','#EC4899'].forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(-6, -34 + i * 11, 12, 12); });
        ctx.fillStyle = '#FFFFFF'; ctx.fillRect(-2.5, -30, 5, 48);
      } else if (item.style === 'candycane') {
        for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 === 0 ? '#EF4444' : '#FFFFFF'; ctx.fillRect(-6, -34 + i * 9, 12, 9.5); }
        ctx.fillStyle = '#22C55E'; ctx.fillRect(-4, 20, 8, 22);
      } else if (item.style === 'snowflake') {
        ctx.fillStyle = hexCss(item.trail) + 'CC'; ctx.fillRect(-4, 8, 8, 30);
        ctx.fillStyle = hexCss(item.outer); ctx.beginPath(); ctx.arc(0, -14, 13, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3;
        for (let i = 0; i < 3; i++) { const a = (Math.PI / 3) * i; ctx.beginPath(); ctx.moveTo(-Math.cos(a)*15, -14-Math.sin(a)*15); ctx.lineTo(Math.cos(a)*15, -14+Math.sin(a)*15); ctx.stroke(); }
      } else {
        ctx.fillStyle = hexCss(item.trail2) + '88'; ctx.fillRect(-5, 22, 10, 28);
        ctx.fillStyle = hexCss(item.trail) + 'DD';  ctx.fillRect(-4, 8, 8, 30);
        ctx.fillStyle = hexCss(item.outer);         ctx.fillRect(-6, -34, 12, 52);
        ctx.fillStyle = hexCss(item.core);          ctx.fillRect(-2.8, -30, 5.6, 40);
      }
      ctx.restore();
    } else if (catKey === 'shield') {
      const baseShip = window.__astHangar?.catalog?.ship?.[0] || { primary: 0x00E5FF, trim: 0xE0FBFF, panel: 0x0A1636, thruster: 0xFF6B35, glow: 0x00E5FF };
      drawFighter(baseShip, 1.35);
      const col = hexCss(item.color), acc = hexCss(item.accent);
      // Matches in-game shield rendering: soft glow + crisp bright line in the style's own color.
      ctx.save();
      ctx.shadowColor = col; ctx.shadowBlur = 12;
      if (item.style === 'pulse') {
        ctx.strokeStyle = col; ctx.lineWidth = 5.5; ctx.beginPath(); ctx.arc(0, -2, 58, 0, Math.PI * 2); ctx.stroke();
        ctx.shadowBlur = 6;
        ctx.strokeStyle = acc; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(0, -2, 69, 0, Math.PI * 2); ctx.stroke();
      } else if (item.style === 'hex') {
        const hex = (r, lw, c) => {
          ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const ang = -Math.PI / 6 + (Math.PI / 3) * i;
            const px = Math.cos(ang) * r, py = -2 + Math.sin(ang) * r;
            i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
          }
          ctx.closePath(); ctx.stroke();
        };
        hex(66, 6, col);
        ctx.shadowBlur = 5;
        hex(54, 3.2, acc);
      } else if (item.style === 'flame') {
        ctx.strokeStyle = col; ctx.lineWidth = 6.5; ctx.beginPath(); ctx.arc(0, -2, 60, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = acc; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(0, -2, 52, 0, Math.PI * 2); ctx.stroke();
        for (let i = 0; i < 8; i++) {
          const ang = (Math.PI / 4) * i + 0.3;
          ctx.strokeStyle = i % 2 ? acc : col; ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * 61, -2 + Math.sin(ang) * 61);
          ctx.lineTo(Math.cos(ang) * (69 + (i % 3) * 3), -2 + Math.sin(ang) * (69 + (i % 3) * 3));
          ctx.stroke();
        }
      } else if (item.style === 'bubble') {
        ctx.fillStyle = col + '28'; ctx.beginPath(); ctx.arc(0, -2, 60, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(0, -2, 60, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = acc; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, -2, 54, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#FFFFFFCC'; ctx.beginPath(); ctx.ellipse(-22, -26, 12, 6, -0.5, 0, Math.PI * 2); ctx.fill();
      } else if (item.style === 'disco') {
        ctx.strokeStyle = '#EC4899'; ctx.lineWidth = 5.5; ctx.beginPath(); ctx.arc(0, -2, 58, 0, Math.PI * 2); ctx.stroke();
        const cols = ['#00E5FF','#FACC15','#EC4899','#A855F7'];
        for (let i = 0; i < 8; i++) { const a = (Math.PI / 4) * i; ctx.fillStyle = cols[i % 4]; ctx.fillRect(Math.cos(a)*58 - 4.5, -2 + Math.sin(a)*58 - 4.5, 9, 9); }
      } else if (item.style === 'holly') {
        ctx.strokeStyle = col; ctx.lineWidth = 6.5; ctx.beginPath(); ctx.arc(0, -2, 58, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, -2, 51, 0, Math.PI * 2); ctx.stroke();
        for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i; ctx.fillStyle = acc; ctx.beginPath(); ctx.arc(Math.cos(a)*58, -2 + Math.sin(a)*58, 5.5, 0, Math.PI * 2); ctx.fill(); }
      } else if (item.style === 'snowglobe') {
        ctx.fillStyle = col + '26'; ctx.beginPath(); ctx.arc(0, -2, 60, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(0, -2, 60, 0, Math.PI * 2); ctx.stroke();
        for (let i = 0; i < 8; i++) { const a = (Math.PI / 4) * i; const rr = i % 2 ? 48 : 66; ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(Math.cos(a)*rr, -2 + Math.sin(a)*rr, 3.5, 0, Math.PI * 2); ctx.fill(); }
      } else {
        ctx.strokeStyle = col; ctx.lineWidth = 5.5; ctx.beginPath(); ctx.arc(0, -2, 58, 0, Math.PI * 2); ctx.stroke();
        ctx.shadowBlur = 4;
        ctx.strokeStyle = acc; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.arc(0, -2, 52, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    } else if (catKey === 'sound' || catKey === 'boom') {
      const col = hexCss(item.color || 0x00E5FF);
      // Equalizer waveform bars
      const heights = [26, 48, 66, 40, 74, 52, 30];
      heights.forEach((h, idx) => {
        const bx = -60 + idx * 18;
        ctx.fillStyle = col + (idx % 2 ? 'CC' : '88');
        ctx.fillRect(bx, 10 - h / 2, 10, h);
      });
      // Center badge circle + icon
      ctx.fillStyle = 'rgba(10,14,39,0.88)';
      ctx.strokeStyle = col; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 6, 30, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = '32px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(item.icon || '🔊', 0, 8);
      if (item.theme && item.theme !== 'default') {
        ctx.font = 'bold 12px system-ui, sans-serif';
        ctx.fillStyle = col;
        ctx.fillText(item.theme.toUpperCase(), 0, -64);
      }
    } else if (catKey === 'asteroid') {
      ctx.save(); ctx.scale(1.35, 1.35);
      if (item.style === 'duck') {
        ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#FEF08A'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(-2, 12, 36, 26, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#EAB308'; ctx.beginPath(); ctx.ellipse(-8, 14, 18, 11, -0.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FACC15'; ctx.beginPath(); ctx.arc(10, -16, 20, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#FF6B35'; ctx.beginPath(); ctx.moveTo(26, -20); ctx.lineTo(44, -14); ctx.lineTo(26, -8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#0A0E27'; ctx.beginPath(); ctx.arc(16, -20, 4, 0, Math.PI * 2); ctx.fill();
      } else if (item.style === 'disco') {
        ctx.save(); ctx.beginPath(); ctx.arc(0, 0, 41, 0, Math.PI * 2); ctx.clip();
        ctx.fillStyle = '#475569'; ctx.fillRect(-44, -44, 88, 88);
        for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
          const p = (r * 3 + c * 5) % 6;
          ctx.fillStyle = p === 0 ? '#00E5FF' : p === 1 ? '#EC4899' : p % 2 ? '#E2E8F0' : '#94A3B8';
          ctx.fillRect(-43 + c * 12.5, -43 + r * 12.5, 11, 11);
        }
        ctx.restore();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 41, 0, Math.PI * 2); ctx.stroke();
      } else if (item.style === 'ginger') {
        ctx.fillStyle = '#B46931'; ctx.strokeStyle = '#F5CBA7'; ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(-34, -8, 68, 15, 7); ctx.roundRect(-22, 12, 15, 28, 7); ctx.roundRect(7, 12, 15, 28, 7); ctx.roundRect(-16, -12, 32, 34, 10);
        ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -24, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(-5, -27, 2.6, 0, Math.PI * 2); ctx.arc(5, -27, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(0, -23, 6, 0.2, Math.PI - 0.2); ctx.stroke();
        ctx.fillStyle = '#EF4444'; ctx.beginPath(); ctx.arc(0, -2, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#22C55E'; ctx.beginPath(); ctx.arc(0, 10, 4, 0, Math.PI * 2); ctx.fill();
      } else if (item.style === 'snowman') {
        ctx.fillStyle = '#F0F9FF'; ctx.strokeStyle = '#7DD3FC'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 15, 26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -14, 17, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#EF4444'; ctx.fillRect(-16, -2, 32, 7); ctx.fillRect(6, 2, 7, 13);
        ctx.fillStyle = '#1E293B'; ctx.fillRect(-15, -34, 30, 5); ctx.fillRect(-10, -47, 20, 14);
        ctx.fillStyle = '#FF6B35'; ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(14, -11); ctx.lineTo(0, -9); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#0F172A'; ctx.beginPath(); ctx.arc(-5, -18, 2.5, 0, Math.PI * 2); ctx.arc(5, -18, 2.5, 0, Math.PI * 2); ctx.fill();
      } else if (['ice','lava','iron','geode','donut','smiley','pizza','ornament','present','tree'].includes(item.style)) {
        const rp = () => { const pts = [[-10,-42],[18,-38],[40,-16],[44,12],[22,38],[-8,42],[-36,24],[-42,-8],[-28,-32]]; ctx.beginPath(); pts.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y)); ctx.closePath(); };
        const st = item.style;
        if (st === 'ice') {
          rp(); const g = ctx.createLinearGradient(-40,-40,40,40); g.addColorStop(0,'#F0F9FF'); g.addColorStop(0.55,'#BAE6FD'); g.addColorStop(1,'#38BDF8');
          ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#E0F2FE'; ctx.lineWidth = 3.5; ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(-22,-10); ctx.lineTo(-4,2); ctx.lineTo(6,-8); ctx.lineTo(24,10); ctx.stroke();
        } else if (st === 'lava') {
          rp(); ctx.fillStyle = '#2A1510'; ctx.fill(); ctx.strokeStyle = '#7C2D12'; ctx.lineWidth = 3.5; ctx.stroke();
          ctx.save(); rp(); ctx.clip(); ctx.strokeStyle = '#FF6B35'; ctx.lineWidth = 4; ctx.shadowColor = '#FF6B35'; ctx.shadowBlur = 12;
          ctx.beginPath(); ctx.moveTo(-30,-18); ctx.lineTo(-10,-4); ctx.lineTo(-16,16); ctx.lineTo(4,30); ctx.moveTo(-10,-4); ctx.lineTo(12,-14); ctx.lineTo(30,-2); ctx.moveTo(12,-14); ctx.lineTo(18,-32); ctx.stroke(); ctx.restore();
        } else if (st === 'iron') {
          rp(); const g = ctx.createLinearGradient(-40,-40,40,40); g.addColorStop(0,'#E2E8F0'); g.addColorStop(0.5,'#94A3B8'); g.addColorStop(1,'#475569');
          ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 3.5; ctx.stroke();
          [[-16,-14,8],[12,-18,6],[18,10,9],[-10,18,7]].forEach(([px,py,pr],i) => { ctx.fillStyle = i % 2 ? '#64748B' : '#6B4A3A'; ctx.beginPath(); ctx.ellipse(px,py,pr,pr*0.75,0.3*i,0,Math.PI*2); ctx.fill(); });
        } else if (st === 'geode') {
          rp(); ctx.fillStyle = '#4a3c31'; ctx.fill(); ctx.strokeStyle = '#8a7560'; ctx.lineWidth = 3.5; ctx.stroke();
          ctx.beginPath(); [[0,-24],[16,-12],[20,8],[6,22],[-14,18],[-22,-2],[-12,-18]].forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y)); ctx.closePath(); ctx.fillStyle = '#1E1B4B'; ctx.fill();
          const shards = [['#00E5FF',[-10,-14],[0,-22],[2,-4]],['#A5F3FC',[-18,-2],[-8,-8],[-4,12]],['#A855F7',[-2,-2],[12,-12],[14,8]],['#67E8F9',[0,4],[14,10],[4,20]]];
          shards.forEach(([c,a,b,d]) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); ctx.lineTo(d[0],d[1]); ctx.closePath(); ctx.fill(); });
        } else if (st === 'donut') {
          ctx.fillStyle = '#D9A066'; ctx.beginPath(); ctx.arc(0,0,42,0,Math.PI*2); ctx.fill();
          ctx.fillStyle = '#F9A8D4'; ctx.beginPath(); ctx.arc(0,-2,40,0,Math.PI*2); ctx.arc(0,-2,13,0,Math.PI*2,true); ctx.fill('evenodd');
          const spr = ['#00E5FF','#FACC15','#FFFFFF','#32FF9A','#A855F7'];
          for (let i = 0; i < 14; i++) { const a = (i/14)*Math.PI*2, rr = 26 + (i%2)*5; ctx.save(); ctx.translate(Math.cos(a)*rr, -2+Math.sin(a)*rr); ctx.rotate(a+0.8); ctx.fillStyle = spr[i%spr.length]; ctx.fillRect(-4.5,-1.6,9,3.2); ctx.restore(); }
        } else if (st === 'smiley') {
          ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#CA8A04'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(0,0,41,0,Math.PI*2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#0A0E27'; ctx.beginPath(); ctx.arc(-13,-10,5,0,Math.PI*2); ctx.arc(13,-10,5,0,Math.PI*2); ctx.fill();
          ctx.strokeStyle = '#0A0E27'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(0,4,22,0.2*Math.PI,0.8*Math.PI); ctx.stroke();
        } else if (st === 'pizza') {
          ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#D97706'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0,40); ctx.lineTo(-34,-26); ctx.quadraticCurveTo(0,-42,34,-26); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#D97706'; ctx.beginPath(); ctx.moveTo(-34,-26); ctx.quadraticCurveTo(0,-42,34,-26); ctx.quadraticCurveTo(0,-32,-34,-26); ctx.fill();
          ctx.fillStyle = '#DC2626'; [[-10,-14,7],[12,-10,6.5],[0,12,7.5]].forEach(([px,py,pr]) => { ctx.beginPath(); ctx.arc(px,py,pr,0,Math.PI*2); ctx.fill(); });
        } else if (st === 'ornament') {
          ctx.fillStyle = '#FACC15'; ctx.fillRect(-8,-50,16,12);
          const g = ctx.createRadialGradient(-12,-12,4,0,0,42); g.addColorStop(0,'#FCA5A5'); g.addColorStop(1,'#DC2626');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0,0,40,0,Math.PI*2); ctx.fill();
          ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-38,4); ctx.quadraticCurveTo(-10,16,38,-2); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.ellipse(-15,-18,9,5,-0.7,0,Math.PI*2); ctx.fill();
        } else if (st === 'present') {
          ctx.fillStyle = '#DC2626'; ctx.beginPath(); ctx.roundRect(-38,-30,76,68,6); ctx.fill();
          ctx.fillStyle = '#FACC15'; ctx.fillRect(-6,-30,12,68); ctx.fillRect(-38,-4,76,12);
          ctx.beginPath(); ctx.ellipse(-13,-38,13,8,-0.4,0,Math.PI*2); ctx.fill(); ctx.beginPath(); ctx.ellipse(13,-38,13,8,0.4,0,Math.PI*2); ctx.fill();
        } else if (st === 'tree') {
          ctx.fillStyle = '#7C4A21'; ctx.fillRect(-6,30,12,14);
          ctx.fillStyle = '#15803D'; ctx.strokeStyle = '#86EFAC'; ctx.lineWidth = 2.5;
          [[-30,32,30,6],[-25,10,25,-16],[-18,-12,18,-36]].forEach(([lx,by,rx,ty]) => { ctx.beginPath(); ctx.moveTo(0,ty); ctx.lineTo(rx,by); ctx.lineTo(lx,by); ctx.closePath(); ctx.fill(); ctx.stroke(); });
          ctx.fillStyle = '#F0F9FF'; ctx.fillRect(-22,4,44,4);
          ctx.fillStyle = '#EF4444'; ctx.beginPath(); ctx.arc(-12,22,4,0,Math.PI*2); ctx.fill(); ctx.fillStyle = '#FACC15'; ctx.beginPath(); ctx.arc(10,20,4,0,Math.PI*2); ctx.fill();
          ctx.fillStyle = '#FACC15'; ctx.beginPath(); ctx.arc(0,-44,6,0,Math.PI*2); ctx.fill();
        }
      } else {
        const pts = [[-10,-42],[18,-38],[40,-16],[44,12],[22,38],[-8,42],[-36,24],[-42,-8],[-28,-32]];
        ctx.beginPath(); pts.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y)); ctx.closePath();
        ctx.fillStyle = '#4a3c31'; ctx.fill(); ctx.strokeStyle = '#8a7560'; ctx.lineWidth = 3.5; ctx.stroke();
        ctx.fillStyle = '#00E5FF'; ctx.beginPath(); ctx.moveTo(6,-18); ctx.lineTo(18,-10); ctx.lineTo(10,-2); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // The Hangar is rebuilt with innerHTML on every state change (buy tapped, confirming, purchase done,
  // balance / ownership refresh, equip). That throws away the scrolling .hangar-body, so the list used to
  // jump back to the top mid-purchase. Remember where each tab was scrolled and put it back after a rebuild.
  const hangarScrollByTab = {};
  let hangarResetScroll = false; // set when the Hangar opens or the tab changes: those start at the top
  function restoreHangarScroll(body, top) {
    if (!body) return;
    body.scrollTop = top;
    // iOS Safari can apply its own scroll adjustment a frame later; re-apply if it moved.
    if (top > 0) requestAnimationFrame(() => { if (body.isConnected && Math.abs(body.scrollTop - top) > 1) body.scrollTop = top; });
  }

  function renderHangar() {
    if (!hangarModal || !window.__astHangar) return;
    const prevBody = hangarModal.querySelector('.hangar-body');
    if (prevBody && !hangarResetScroll) hangarScrollByTab[prevBody.dataset.tab] = prevBody.scrollTop;
    const wantScroll = hangarResetScroll ? 0 : (hangarScrollByTab[hangarTab] || 0);
    hangarResetScroll = false;
    const prevWinX = window.scrollX, prevWinY = window.scrollY;
    const api = window.__astHangar;
    const st = api.getState();
    const cat = api.catalog[hangarTab] || [];
    const ownedSet = new Set(st.ownedIds || [0]);
    const live = !!st.shopAddress;

    const balText = st.connected
      ? (st.astBalanceFmt !== null ? st.astBalanceFmt + ' AST' : 'Wallet connected')
      : 'Guest';

    const bannerKind = hangarNotice ? hangarNotice.kind : 'info';
    const selItem = hangarSelected === null ? null : (api.catalog[hangarTab] || []).find((x) => x.id === hangarSelected);
    const selNeeds = !hangarNotice && selItem && live && affordState(st, selItem) === 'no' ? buyBlockers(st, selItem) : null;
    const bannerText = selNeeds
      ? selItem.name + ': ' + selNeeds.join(' ')
      : hangarNotice
      ? hangarNotice.text
      : live
        ? 'Buy cosmetics with earned AST · 50% burned, 50% treasury · Equipping is free (0 gas).'
        : 'Cosmetic shop launching soon — preview all Ship Skins, Lasers & Shields below. Paid items unlock once CosmeticShop deploys on Base.';

    const tabLabel = (k, name) =>
      '<button type="button" class="hangar-tab" role="tab" data-tab="' + k + '" aria-selected="' + (hangarTab === k) + '">' +
      name + ' (' + (api.catalog[k]?.length || 0) + ')</button>';

    hangarModal.innerHTML =
      '<div class="hangar-sheet" role="dialog" aria-modal="true" aria-label="Ship Hangar">' +
        '<div class="hangar-head">' +
          '<h2>🚀 Ship Hangar</h2>' +
          '<div class="hangar-head-right">' +
            '<span class="hangar-bal">' + balText + '</span>' +
            '<button type="button" class="hangar-close" id="hangar-close" aria-label="Close Hangar">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="hangar-tabs" role="tablist">' +
          tabLabel('ship', 'Ships') +
          tabLabel('laser', 'Lasers') +
          tabLabel('shield', 'Shields') +
          tabLabel('sound', 'Laser Sounds') +
          tabLabel('boom', 'Explosions') +
          tabLabel('asteroid', 'Asteroids') +
        '</div>' +
        '<div class="hangar-banner ' + (selNeeds ? 'err' : bannerKind) + '" role="status" aria-live="polite">' + bannerText + '</div>' +
        '<div class="hangar-body"><div class="hangar-grid" id="hangar-grid"></div></div>' +
      '</div>';

    $('hangar-close')?.addEventListener('click', closeHangar);
    hangarModal.querySelectorAll('.hangar-tab').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.tab !== hangarTab) hangarResetScroll = true;
        hangarTab = b.dataset.tab;
        hangarNotice = null;
        hangarSelected = null;
        renderHangar();
      });
    });

    const body = hangarModal.querySelector('.hangar-body');
    if (body) body.dataset.tab = hangarTab;
    const grid = $('hangar-grid');
    cat.forEach((item) => {
      const isEq = (st.equipped[hangarTab] || 0) === item.id;
      const isOwned = item.id === 0 || (live && ownedSet.has(item.id));
      const isBuying = hangarBuyingId === item.id;

      const card = document.createElement('div');
      card.className = 'skin-card' + (isEq ? ' equipped' : '');

      const cv = document.createElement('canvas');
      cv.className = 'skin-preview';
      cv.setAttribute('aria-label', item.name + ' preview');
      drawPreviewCanvas(cv, hangarTab, item);

      const nm = document.createElement('h3'); nm.className = 'skin-name'; nm.textContent = item.name;
      const tg = document.createElement('p'); tg.className = 'skin-tag'; tg.textContent = item.tagline;
      const pr = document.createElement('div');
      if (item.priceAst === 0) {
        pr.className = 'skin-price free';
        pr.textContent = 'Free · Default';
      } else if (isOwned) {
        pr.className = 'skin-price owned';
        pr.textContent = '✓ Owned';
      } else {
        pr.className = 'skin-price';
        pr.textContent = item.priceAst + ' AST';
      }
      let afford = 'unknown';
      if (item.priceAst > 0 && live && !isOwned) {
        afford = affordState(st, item);
        if (afford === 'ok') {
          pr.classList.add('afford-ok');
          const tag = document.createElement('span'); tag.className = 'afford-tag'; tag.textContent = '✓ Can buy';
          pr.appendChild(tag);
        } else if (afford === 'no') {
          pr.classList.add('afford-no');
          const tag = document.createElement('span'); tag.className = 'afford-tag'; tag.textContent = '✕ ' + shortNeed(st, item);
          pr.appendChild(tag);
        }
      }
      const needs = document.createElement('div');
      needs.className = 'skin-needs';
      needs.setAttribute('role', 'status');
      const showNeeds = afford === 'no' && hangarSelected === item.id;
      needs.hidden = !showNeeds;
      if (showNeeds) {
        needs.hidden = true; // full explanation is shown in the Hangar banner (readable width)
        if (false) { hangarScrollToNeeds = false; requestAnimationFrame(() => needs.scrollIntoView({ block: 'nearest' })); }
        const ul = document.createElement('ul');
        buyBlockers(st, item).forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
        needs.appendChild(ul);
      }
      if (afford === 'no') {
        card.classList.add('is-unaffordable');
        card.tabIndex = 0;
        card.setAttribute('aria-label', item.name + ', ' + item.priceAst + ' AST, ' + shortNeed(st, item) + '. Select to see what you need.');
        const select = () => { hangarSelected = hangarSelected === item.id ? null : item.id; hangarScrollToNeeds = hangarSelected === item.id; renderHangar(); };
        card.addEventListener('click', (e) => { if (!e.target.closest('button')) select(); });
        card.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === card) { e.preventDefault(); select(); } });
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      if (isEq) {
        btn.className = 'skin-act equipped';
        btn.textContent = 'Equipped ✓';
        btn.disabled = true;
      } else if (isOwned) {
        btn.className = 'skin-act equip';
        btn.textContent = 'Equip';
        btn.addEventListener('click', () => {
          api.equip(hangarTab, item.id);
          hangarNotice = { kind: 'ok', text: 'Equipped ' + item.name + '!' };
          renderHangar();
        });
      } else if (!live) {
        btn.className = 'skin-act soon';
        btn.textContent = 'Coming soon';
        btn.disabled = true;
      } else if (!st.connected) {
        btn.className = 'skin-act signin';
        btn.textContent = 'Sign in to buy';
        btn.addEventListener('click', () => { closeHangar(); connect?.click(); });
      } else {
        btn.className = 'skin-act buy';
        btn.disabled = !!hangarBuyingId;
        if (isBuying) {
          btn.innerHTML = '<span class="hangar-spin" aria-hidden="true"></span> Confirming…';
        } else {
          btn.textContent = 'Buy · ' + item.priceAst + ' AST';
        }
        btn.addEventListener('click', async () => {
          if (affordState(api.getState(), item) === 'no') { hangarSelected = item.id; hangarScrollToNeeds = true; renderHangar(); return; }
          hangarBuyingId = item.id;
          hangarNotice = { kind: 'info', text: 'Confirm approve + buy for ' + item.name + ' in your wallet…' };
          renderHangar();
          try {
            await api.buy(hangarTab, item.id);
            hangarNotice = { kind: 'ok', text: 'Unlocked & equipped ' + item.name + '!' };
          } catch (e) {
            hangarNotice = { kind: 'err', text: e?.message || 'Purchase cancelled or failed.' };
          } finally {
            hangarBuyingId = null;
            renderHangar();
          }
        });
      }

      if (hangarTab === 'sound' || hangarTab === 'boom') {
        const pv = document.createElement('button');
        pv.type = 'button';
        pv.className = 'skin-preview-snd';
        pv.textContent = '▶ Preview';
        pv.setAttribute('aria-label', 'Preview ' + item.name + (hangarTab === 'boom' ? ' explosion sound' : ' laser sound'));
        const pvTab = hangarTab;
        pv.addEventListener('click', () => {
          if (pvTab === 'boom') window.AstAudio?.previewBoom?.(item.id);
          else window.AstAudio?.previewPack?.(item.id);
        });
        card.append(cv, nm, tg, pv, pr, needs, btn);
      } else {
        card.append(cv, nm, tg, pr, needs, btn);
      }
      grid.appendChild(card);
    });
    restoreHangarScroll(body, wantScroll);
    // Rebuilding removes the focused button; if the browser scrolled the page behind the modal, undo that.
    if (window.scrollX !== prevWinX || window.scrollY !== prevWinY) window.scrollTo(prevWinX, prevWinY);
  }

  function closeHangar() {
    if (hangarModal) hangarModal.hidden = true;
  }

  async function openHangar(tab = 'ship') {
    if (!window.__astHangar) return;
    hangarTab = tab;
    hangarNotice = null;
    hangarSelected = null;
    if (!hangarModal) {
      hangarModal = document.createElement('div');
      hangarModal.id = 'hangar-modal';
      hangarModal.addEventListener('click', (e) => { if (e.target === hangarModal) closeHangar(); });
      document.body.appendChild(hangarModal);
    }
    hangarModal.hidden = false;
    hangarResetScroll = true;
    renderHangar();
    await window.__astHangar.refresh().catch(() => {});
    if (hangarModal && !hangarModal.hidden) renderHangar();
  }

  $('hangar-btn')?.addEventListener('click', () => openHangar('ship'));
  // After a game ends, refresh balances in the background so the Hangar is current when opened.
  const resultsEl = $('results-overlay');
  if (resultsEl) new MutationObserver(() => {
    if (resultsEl.style.display && resultsEl.style.display !== 'none') window.__astHangar?.refresh?.().catch(() => {});
  }).observe(resultsEl, { attributes: true, attributeFilter: ['style'] });
  // If the wallet switches network while the Hangar is open, re-check.
  try { window.ethereum?.on?.('chainChanged', () => { if (hangarModal && !hangarModal.hidden) window.__astHangar?.refresh?.().then(() => renderHangar()).catch(() => {}); }); } catch (e) {}
  $('results-hangar')?.addEventListener('click', () => openHangar('ship'));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && hangarModal && !hangarModal.hidden) closeHangar(); });
  window.__astOpenHangar = openHangar;
  window.__astCloseHangar = closeHangar;

})();
