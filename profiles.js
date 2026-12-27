// Asteroid Shooter – leaderboard profiles (presentation only).
// Shows a custom nickname, else a Basename / ENS name, else the row exactly as today; plus an opt-in country flag.
// "Edit profile" lets the signed-in player pick a nickname and flag, confirmed with a free wallet signature (no gas).
// All text is written with textContent, never innerHTML.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const API = '/api/profile';
  const ul = $('leaderboard-list');
  const connect = $('connect-wallet');

  // ---------- helpers ----------
  const shortAddr = (a) => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
  function flagEmoji(cc) {
    if (!/^[A-Z]{2}$/.test(cc || '')) return '';
    return String.fromCodePoint(0x1F1E6 + cc.charCodeAt(0) - 65, 0x1F1E6 + cc.charCodeAt(1) - 65);
  }
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) {}
  const countryName = (cc) => { try { return regionNames?.of(cc) || cc; } catch (e) { return cc; } };
  const CODES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

  function wallet() {
    const w = window.__astWallet;
    return w && /^0x[0-9a-fA-F]{40}$/.test(w.address || '') && connect?.classList.contains('wallet-chip') ? w : null;
  }

  // ---------- profile cache ----------
  const profiles = new Map(); // lowercase addr -> { name, source, nickname, ensName, country }
  const fetchedAt = new Map();
  let fetching = null;

  function rowAddrs() {
    if (!ul) return [];
    return [...ul.querySelectorAll('li.lb-row[data-addr]')].map((li) => li.dataset.addr).filter((a) => /^0x[0-9a-f]{40}$/.test(a));
  }

  async function loadProfiles(extra = []) {
    const now = Date.now();
    const want = [...new Set([...rowAddrs(), ...extra.map((a) => a.toLowerCase())])].filter((a) => !fetchedAt.has(a) || now - fetchedAt.get(a) > 60_000);
    if (!want.length) return;
    if (fetching) { await fetching; return loadProfiles(extra); }
    fetching = (async () => {
      try {
        const r = await fetch(API + '?addresses=' + encodeURIComponent(want.slice(0, 25).join(',')), { headers: { accept: 'application/json' } });
        if (!r.ok) return;
        const j = await r.json();
        for (const a of want) {
          const p = j.profiles?.[a] || { name: null, source: 'address', nickname: null, ensName: null, country: null };
          profiles.set(a, p); fetchedAt.set(a, Date.now());
        }
      } catch (e) { /* leave rows as they are */ }
      finally { fetching = null; }
    })();
    await fetching;
    apply();
  }

  // ---------- decorate rows ----------
  let applying = false;
  function apply() {
    if (!ul || applying) return;
    applying = true;
    try {
      for (const li of ul.querySelectorAll('li.lb-row[data-addr]')) {
        const p = profiles.get(li.dataset.addr);
        if (!p) continue;
        const nameEl = li.querySelector('.lb-name');
        if (!nameEl) continue;
        const key = (p.name || '') + '|' + (p.source || '') + '|' + (p.country || '');
        if (li.dataset.prof === key) continue;
        // Undo an earlier decoration first (rows can be re-decorated when a profile changes).
        if (li.dataset.prof !== undefined && li._origNameNodes) nameEl.replaceChildren(...li._origNameNodes.map((n) => n.cloneNode(true)));
        if (li.dataset.prof === undefined) li._origNameNodes = [...nameEl.childNodes].map((n) => n.cloneNode(true));
        li.dataset.prof = key;
        li.classList.remove('lb-named');
        li.querySelector('.lb-flag')?.remove();
        const hasName = typeof p.name === 'string' && !!p.name && (p.source === 'nickname' || p.source === 'ens');
        if (hasName) {
          li.classList.add('lb-named');
          // Keep the "You" tag and the existing short address; replace only the leading name text.
          const keep = [...nameEl.childNodes].filter((n) => n.nodeType === 1 && (n.classList.contains('lb-you-tag') || n.classList.contains('lb-addr')));
          const hadAddr = keep.some((n) => n.classList.contains('lb-addr'));
          const first = nameEl.firstChild;
          const origText = first && first.nodeType === 3 ? first.textContent : '';
          const nm = document.createElement('span'); nm.className = 'lb-pname'; nm.textContent = String(p.name).slice(0, 64);
          if (p.source === 'ens') nm.title = 'Basename / ENS name';
          const nodes = [nm];
          if (!hadAddr) {
            const ad = document.createElement('span'); ad.className = 'lb-addr';
            const m = origText.match(/\((0x[0-9a-fA-F]{4,6}(?:…|\.\.\.)?)\)/);
            ad.textContent = m ? m[1] : li.dataset.addr.slice(0, 6) + '…';
            nodes.push(ad);
          }
          nameEl.replaceChildren(...nodes, ...keep);
        }
        if (p.country && /^[A-Z]{2}$/.test(p.country)) {
          const f = document.createElement('span'); f.className = 'lb-flag';
          f.textContent = flagEmoji(p.country);
          f.title = countryName(p.country);
          f.setAttribute('role', 'img'); f.setAttribute('aria-label', countryName(p.country));
          li.insertBefore(f, nameEl);
        }
      }
    } finally { applying = false; }
    syncButton();
  }

  if (ul) {
    new MutationObserver(() => { apply(); loadProfiles(); }).observe(ul, { childList: true });
  }

  // ---------- "Edit profile" button under the leaderboard heading ----------
  let editBtn = null;
  function syncButton() {
    const lb = $('leaderboard');
    if (!lb) return;
    if (!editBtn) {
      editBtn = document.createElement('button');
      editBtn.type = 'button'; editBtn.id = 'profile-edit-btn';
      editBtn.setAttribute('aria-haspopup', 'dialog');
      editBtn.addEventListener('click', () => openSheet());
      const h2 = lb.querySelector('h2');
      const row = document.createElement('div'); row.className = 'profile-edit-row';
      row.append(editBtn);
      (h2 || lb).insertAdjacentElement(h2 ? 'afterend' : 'afterbegin', row);
    }
    const w = wallet();
    const mine = w && profiles.get(w.address.toLowerCase());
    editBtn.textContent = mine && (mine.nickname || mine.country) ? '✎ Edit profile' : '✎ Edit profile (name & flag)';
    editBtn.hidden = !w;
  }
  if (connect) new MutationObserver(syncButton).observe(connect, { attributes: true, childList: true, characterData: true, subtree: true });
  syncButton();
  // The wallet hook appears after sign-in; poll lightly for a while and on focus.
  let polls = 0;
  const poll = setInterval(() => { syncButton(); if (wallet()) loadProfiles([wallet().address]); if (++polls > 40) clearInterval(poll); }, 1500);
  window.addEventListener('focus', syncButton);

  // ---------- edit sheet ----------
  let sheet = null;
  function closeSheet() { if (sheet) { sheet.hidden = true; } }

  function buildSheet() {
    sheet = document.createElement('div');
    sheet.id = 'profile-modal'; sheet.hidden = true;
    const countries = CODES.map((c) => ({ c, n: countryName(c) })).sort((a, b) => a.n.localeCompare(b.n));
    const opts = countries.map((x) => '<option value="' + x.c + '">' + flagEmoji(x.c) + ' ' + x.n.replace(/[<>&"]/g, '') + '</option>').join('');
    sheet.innerHTML =
      '<div class="profile-sheet" role="dialog" aria-modal="true" aria-labelledby="profile-title">' +
        '<div class="profile-head"><h2 id="profile-title">✎ Edit profile</h2><button type="button" class="profile-close" aria-label="Close">✕</button></div>' +
        '<div class="profile-body">' +
          '<p class="profile-wallet">Wallet: <span id="profile-addr"></span></p>' +
          '<label class="profile-label" for="profile-nick">Leaderboard nickname</label>' +
          '<input id="profile-nick" type="text" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="3–16 letters or numbers" enterkeyhint="done">' +
          '<p class="profile-hint" id="profile-nick-hint">Leave empty to use your Basename / ENS name, or your short address.</p>' +
          '<fieldset class="profile-flag"><legend class="profile-label">Country flag <span class="profile-opt">(optional)</span></legend>' +
            '<div class="profile-suggest" id="profile-suggest" hidden><span id="profile-suggest-text"></span> <button type="button" id="profile-suggest-yes">Show this flag</button></div>' +
            '<select id="profile-country" aria-label="Country flag"><option value="">No flag</option>' + opts + '</select>' +
            '<p class="profile-hint">Only the country is shown, never your city or IP. Pick "No flag" to hide it.</p>' +
          '</fieldset>' +
          '<div class="profile-preview">Preview: <span id="profile-preview"></span></div>' +
          '<div class="profile-status" id="profile-status" role="status" aria-live="polite"></div>' +
          '<div class="profile-actions">' +
            '<button type="button" id="profile-save" class="profile-primary">Sign &amp; save (free)</button>' +
            '<button type="button" id="profile-clear">Clear profile</button>' +
          '</div>' +
          '<p class="profile-hint">Saving asks your wallet for a free signature. It is not a transaction and costs no gas.</p>' +
        '</div>' +
      '</div>';
    document.body.append(sheet);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
    sheet.querySelector('.profile-close').addEventListener('click', closeSheet);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet && !sheet.hidden) closeSheet(); });
    $('profile-nick').addEventListener('input', updatePreview);
    $('profile-country').addEventListener('change', () => { $('profile-suggest').hidden = true; updatePreview(); });
    $('profile-suggest-yes').addEventListener('click', () => {
      const cc = $('profile-suggest').dataset.cc;
      if (cc) { $('profile-country').value = cc; $('profile-suggest').hidden = true; updatePreview(); }
    });
    $('profile-save').addEventListener('click', () => save(false));
    $('profile-clear').addEventListener('click', () => { $('profile-nick').value = ''; $('profile-country').value = ''; updatePreview(); save(true); });
  }

  let sheetAddr = null, suggested = null, ensForSheet = null;
  function setStatus(text, kind) {
    const s = $('profile-status'); if (!s) return;
    s.textContent = text || ''; s.className = 'profile-status' + (kind ? ' ' + kind : '');
  }
  function updatePreview() {
    const nick = $('profile-nick').value.replace(/\s+/g, ' ').trim();
    const cc = $('profile-country').value;
    const pv = $('profile-preview');
    const parts = [];
    if (cc) parts.push(flagEmoji(cc) + ' ');
    parts.push(nick || ensForSheet || shortAddr(sheetAddr));
    pv.textContent = parts.join('');
  }

  async function openSheet() {
    const w = wallet();
    if (!w) { connect?.click(); return; }
    if (!sheet) buildSheet();
    sheetAddr = w.address;
    sheet.hidden = false;
    $('profile-addr').textContent = shortAddr(sheetAddr);
    setStatus('Loading…');
    $('profile-suggest').hidden = true;
    try {
      const r = await fetch(API + '?nonce=1&address=' + encodeURIComponent(sheetAddr), { headers: { accept: 'application/json' } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not load your profile.');
      if (wallet()?.address !== sheetAddr) throw new Error('Wallet changed. Please reopen.');
      sheet._nonce = j;
      suggested = j.suggestedCountry || null;
      $('profile-nick').value = j.profile?.nickname || '';
      $('profile-country').value = j.profile?.country || '';
      await loadProfiles([sheetAddr]);
      ensForSheet = profiles.get(sheetAddr.toLowerCase())?.ensName || null;
      if (!j.profile?.country && suggested) {
        $('profile-suggest').dataset.cc = suggested;
        $('profile-suggest-text').textContent = 'Suggested from your connection: ' + flagEmoji(suggested) + ' ' + countryName(suggested) + '.';
        $('profile-suggest').hidden = false;
      }
      $('profile-nick-hint').textContent = ensForSheet
        ? 'Leave empty to show your name ' + ensForSheet + '.'
        : 'Leave empty to show your short address, as now. 3–16 characters: letters, numbers, spaces, _ and -.';
      setStatus('');
      updatePreview();
    } catch (e) { setStatus(e.message || 'Could not load your profile.', 'err'); }
  }

  function localNickCheck(n) {
    if (!n) return null;
    if (!/^[A-Za-z0-9 _-]+$/.test(n)) return 'Use only letters, numbers, spaces, _ and -.';
    if (n.length < 3 || n.length > 16) return 'Nickname must be 3–16 characters.';
    return null;
  }

  function utf8Hex(s) { return '0x' + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join(''); }

  function buildMessage({ address, nickname, country, nonce, issuedAt, expiresAt }) {
    return [
      'Asteroid Shooter: update leaderboard profile',
      '',
      'Wallet: ' + address,
      'Nickname: ' + (nickname ? nickname : '(none)'),
      'Country flag: ' + (country ? country : '(none)'),
      'Nonce: ' + nonce,
      'Issued: ' + new Date(issuedAt).toISOString(),
      'Expires: ' + new Date(expiresAt).toISOString(),
      '',
      'This is a free signature. It does not send a transaction or cost gas.',
      'Site: asteroidsshooter.app',
    ].join('\n');
  }

  let saving = false;
  async function save(clear) {
    if (saving) return;
    const w = wallet();
    if (!w || !sheetAddr || w.address.toLowerCase() !== sheetAddr.toLowerCase()) { setStatus('Your connected wallet changed. Close this and reopen Edit profile.', 'err'); return; }
    const nickname = clear ? '' : $('profile-nick').value.replace(/\s+/g, ' ').trim();
    const country = clear ? '' : $('profile-country').value;
    const bad = localNickCheck(nickname);
    if (bad) { setStatus(bad, 'err'); return; }
    saving = true;
    $('profile-save').disabled = true; $('profile-clear').disabled = true;
    try {
      // Fresh nonce right before signing.
      const nr = await fetch(API + '?nonce=1&address=' + encodeURIComponent(sheetAddr), { headers: { accept: 'application/json' } });
      const nonce = await nr.json().catch(() => ({}));
      if (!nr.ok) throw new Error(nonce.error || 'Could not start signing.');
      const checksum = window.ethers ? ethers.getAddress(sheetAddr) : sheetAddr;
      const message = buildMessage({ address: checksum, nickname, country, nonce: nonce.nonce, issuedAt: nonce.issuedAt, expiresAt: nonce.expiresAt });
      setStatus('Approve the free signature in your wallet…');
      let signature;
      try {
        signature = await w.request({ method: 'personal_sign', params: [utf8Hex(message), sheetAddr] });
      } catch (e1) {
        if (e1?.code === 4001 || /reject|denied|cancel/i.test(e1?.message || '')) throw new Error('Signature cancelled.');
        signature = await w.request({ method: 'personal_sign', params: [message, sheetAddr] });
      }
      // Make sure the wallet that signed is still the one being edited, and that it signed with that account.
      if (wallet()?.address.toLowerCase() !== sheetAddr.toLowerCase()) throw new Error('Your connected wallet changed. Nothing was saved.');
      try {
        const accts = await w.request({ method: 'eth_accounts' });
        if (Array.isArray(accts) && accts.length && !accts.some((a) => String(a).toLowerCase() === sheetAddr.toLowerCase())) throw new Error('The signature must come from ' + shortAddr(sheetAddr) + '. Switch back to that account and try again.');
      } catch (e) { if (/must come from/.test(e?.message || '')) throw e; }
      setStatus('Saving…');
      const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: sheetAddr, nickname, country, nonce: nonce.nonce, signature }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not save.');
      const a = sheetAddr.toLowerCase();
      fetchedAt.delete(a);
      await loadProfiles([a]);
      apply();
      setStatus(clear || (!nickname && !country) ? 'Profile cleared.' : 'Saved! Your leaderboard profile is updated.', 'ok');
      setTimeout(() => { if (sheet && /Saved|cleared/.test($('profile-status')?.textContent || '')) closeSheet(); }, 1400);
    } catch (e) {
      setStatus(e?.code === 4001 ? 'Signature cancelled.' : (e?.message || 'Could not save.'), 'err');
    } finally {
      saving = false;
      $('profile-save').disabled = false; $('profile-clear').disabled = false;
    }
  }

  // ---------- wallet bar: show the Basename (or ENS name) instead of the short address ----------
  // Order: Basename / ENS name, else a saved nickname, else the short address (also shown while loading).
  // The full address stays available in the tooltip (title). Display only: the name submitted with a score
  // keeps using the original identity text, saved in #whoami's data-base-identity.
  const ADDR_RE = /^0x[0-9a-fA-F]{4,6}(?:\.{3}|\u2026)[0-9a-fA-F]{4}$/;
  const whoami = $('whoami');
  const cleanLabel = (n) => String(n ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim().slice(0, 64);
  function barLabel(p) {
    if (!p) return null;
    const ens = cleanLabel(p.ensName);
    if (ens) return { text: ens, kind: 'ens' };
    const nick = cleanLabel(p.nickname);
    if (nick) return { text: nick, kind: 'nickname' };
    return null;
  }
  let syncingBar = false;
  function setChipText(label) {
    const dot = connect.querySelector('.chip-dot');
    let span = connect.querySelector('.chip-label');
    if (!span) {
      // Move the short-address text into a span so long names can end in an ellipsis instead of overflowing.
      span = document.createElement('span'); span.className = 'chip-label';
      const texts = [...connect.childNodes].filter((n) => n.nodeType === 3);
      span.textContent = texts.map((n) => n.textContent).join('');
      if (dot) connect.replaceChildren(dot, span); else connect.replaceChildren(span);
    } else {
      for (const n of [...connect.childNodes]) if (n.nodeType === 3) n.remove();
    }
    if (span.textContent !== label) span.textContent = label;
  }
  function syncWalletBar() {
    if (syncingBar) return;
    syncingBar = true;
    try {
      const w = wallet();
      if (!w) {
        // Signed out (or not yet connected): undo anything we changed.
        if (connect?.dataset.walletLabel) { delete connect.dataset.walletLabel; }
        return;
      }
      const addr = w.address;
      const shortA = addr.slice(0, 6) + '...' + addr.slice(-4);
      const lab = barLabel(profiles.get(addr.toLowerCase()));
      const text = lab ? lab.text : shortA;
      const tip = lab ? lab.text + ' \u00b7 ' + addr : addr;

      if (connect) {
        setChipText(text);
        connect.dataset.walletLabel = lab ? lab.kind : 'address';
        const aria = 'Connected as ' + text + '. Open settings';
        if (connect.getAttribute('aria-label') !== aria) connect.setAttribute('aria-label', aria);
        const title = 'Settings & sign out \u00b7 ' + tip;
        if (connect.title !== title) connect.title = title;
      }

      if (whoami) {
        const shown = whoami.textContent.trim();
        const ours = whoami.dataset.walletLabel && shown === whoami.dataset.walletLabel;
        if (ADDR_RE.test(shown)) {
          // Shows the short address: remember it for score submission, then show the name if we have one.
          whoami.dataset.baseIdentity = shown;
          if (lab) { whoami.textContent = lab.text; whoami.dataset.walletLabel = lab.text; whoami.title = tip; }
          else { delete whoami.dataset.walletLabel; whoami.title = addr; }
        } else if (ours) {
          // We wrote this name earlier; update it if the profile changed.
          if (lab) {
            if (shown !== lab.text) whoami.textContent = lab.text;
            whoami.dataset.walletLabel = lab.text; whoami.title = tip;
          } else {
            whoami.textContent = whoami.dataset.baseIdentity || shortA;
            delete whoami.dataset.walletLabel; whoami.title = addr;
          }
        } else {
          // Something else (e.g. a mini-app username) is shown: leave it alone.
          delete whoami.dataset.walletLabel;
        }
      }

      const pa = $('profile-addr');
      if (pa && sheetAddr && sheetAddr.toLowerCase() === addr.toLowerCase()) {
        const t = lab && lab.kind === 'ens' ? lab.text + ' (' + shortAddr(addr) + ')' : shortAddr(addr);
        if (pa.textContent !== t) pa.textContent = t;
        pa.title = addr;
      }
    } finally { syncingBar = false; }
  }
  const barObs = new MutationObserver(syncWalletBar);
  if (connect) barObs.observe(connect, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
  if (whoami) barObs.observe(whoami, { childList: true, characterData: true, subtree: true });
  const _apply = apply;
  apply = function () { _apply(); syncWalletBar(); };
  setInterval(syncWalletBar, 1500);
  syncWalletBar();

  // Debug/test hook (no secrets).
  window.__astProfiles = { syncWalletBar, reload: () => { fetchedAt.clear(); return loadProfiles(wallet() ? [wallet().address] : []); }, open: openSheet, profiles };
})();
