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
    const chip = connect && connect.classList.contains('wallet-chip') ? connect.textContent.trim() : '';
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
})();
