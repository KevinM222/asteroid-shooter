// Asteroid Shooter game script (moved out of index.html so it can load with `defer`;
// deferred scripts still run in order and before DOMContentLoaded, so every DOMContentLoaded hook below fires as before).
    // === v4.64 (front-end security pass) ===
    const ethers = window.ethers;
    let sdk, provider, signer, userAddress;
    let isConnecting = false;

    // === v5.0 economy config ===
    // Set LEADERBOARD_V2 to the deployed LeaderboardV2 address to switch the game to v2 (signed scores via
    // the /api backend, daily free lives, pack prices). While it is empty the page runs in "v1 legacy" mode
    // against 0xEFd9: reads still work, but score submits / purchases / free lives are disabled because the
    // v1 board cannot record scores and its USDC can't be withdrawn (see ISSUES.md).
    const ECONOMY = {
      LEADERBOARD_V2: "0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca",
      SCORE_API: "/api/score",
      SESSION_API: "/api/session",
      GRANT_API: "/api/grant",
      LEGACY_LEADERBOARD: "0xEFd9a0865306244d4F5227F0eBA2679Dd6d47E6A",
    };
    const useV2 = /^0x[a-fA-F0-9]{40}$/.test(ECONOMY.LEADERBOARD_V2);
    const leaderboardAddress = useV2 ? ECONOMY.LEADERBOARD_V2 : ECONOMY.LEGACY_LEADERBOARD;
    const LEGACY_MSG = 'The leaderboard is being upgraded. Scores, purchases and free lives are paused until the new contract is live.';
    let currentGame = null; // v2: { gameId, session }
    const tokenAddress = "0xcEFB2484932595ffFC809a27B8A5b106A8E1715A";
    const usdcAddress = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

    const isAddr = (a) => typeof a === "string" && /^0x[a-fA-F0-9]{40}$/.test(a);
    const contractsConfigured = isAddr(leaderboardAddress) && isAddr(tokenAddress) && isAddr(usdcAddress);

    const leaderboardAbi = [
      'function startGame(string calldata _playerName) external',
      'function submitScore(uint256 _score, string calldata _playerName) external',
      'function buyLives(uint256 amount) external',
      'function awardFreeLives(address player, uint256 amount) external',
      'function getTopScores(uint256 count) external view returns (tuple(address player, uint256 score, string playerName)[] memory)',
      'function hasFreeGame(address) external pure returns (bool)',
      'function playerLives(address) view returns (uint256)',
      'function playerHighScore(address) view returns (uint256)',
      'function allTimeHigh() view returns (uint256)',
      'function distributePrizes() external',
      'function lifePrice() view returns (uint256)',
      'function mintReward(address player, uint256 amount) external',
      'event LivesBought(address indexed player, uint256 amount)',
      'event ATHBeaten(address indexed player, uint256 score)'
    ];

    const leaderboardV2Abi = [
      'function startGame() returns (uint256)',
      'function submitScore(uint256 gameId, uint256 score, string name, uint256 deadline, bytes signature)',
      'function buyLives(uint256 lives)',
      'function claimDailyLives()',
      'function claimLifeGrant(uint256 amount, uint256 grantId, uint256 deadline, bytes signature)',
      'function grantUsed(address, uint256) view returns (bool)',
      'function packPrice(uint256 lives) view returns (uint256)',
      'function nextDailyClaimAt(address player) view returns (uint256)',
      'function lastDailyClaim(address) view returns (uint256)',
      'function dailyCooldown() view returns (uint256)',
      'function dailyLives() view returns (uint256)',
      'function prizePot() view returns (uint256)',
      'function getTopScores(uint256 count) view returns (tuple(address player, uint256 score, string playerName)[])',
      'function gamesStarted(address) view returns (uint256)',
      'function games(address, uint256) view returns (uint64 startedAt, bool submitted)',
      'function playerLives(address) view returns (uint256)',
      'function playerHighScore(address) view returns (uint256)',
      'function allTimeHigh() view returns (uint256)',
      'event GameStarted(address indexed player, uint256 indexed gameId, uint256 livesLeft)',
      'event ScoreSubmitted(address indexed player, uint256 indexed gameId, uint256 score, uint256 astReward, string name)'
    ];
    const lbAbi = useV2 ? leaderboardV2Abi : leaderboardAbi;

    const tokenAbi = [
      'function balanceOf(address) view returns (uint256)',
      'function totalSupply() view returns (uint256)',
      'function mint(address to, uint256 amount) external',
      'function grantMinterRole(address minter) external',
      'function hasRole(bytes32 role, address account) view returns (bool)',
      'function MINTER_ROLE() view returns (bytes32)'
    ];

    const usdcAbi = [
      'function approve(address,uint256) external returns (bool)',
      'function allowance(address,address) external view returns (uint256)',
      'function balanceOf(address) view returns (uint256)'
    ];

    // === v4.64: safe rendering helpers ===
    // Never interpolate on-chain / user-provided strings into innerHTML. Use these instead.
    function escapeHtml(value) {
      return String(value ?? '').replace(/[&<>"'`]/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
      }[c]));
    }
    const isTxHash = (h) => typeof h === 'string' && /^0x[0-9a-fA-F]{64}$/.test(h);

    // Trim, strip control chars, cap at 32 UTF-8 bytes (Leaderboard requires 1..32 bytes).
    function cleanPlayerName(name, fallback = 'Player') {
      let n = String(name ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
      const enc = new TextEncoder();
      while (n && enc.encode(n).length > 32) n = Array.from(n).slice(0, -1).join('');
      return n || fallback;
    }

    function safeHttpsUrl(u) {
      try { const url = new URL(String(u)); return url.protocol === 'https:' ? url.href : ''; }
      catch (e) { return ''; }
    }

    function shortError(err) { return friendlyTxMessage(err); }

    // Renders "<label><a href=basescan/tx/HASH>0x1234…abcd</a>" using DOM APIs only.
    function renderTxLink(container, txHash, label = 'Tx: ') {
      if (!container || !isTxHash(txHash)) return;
      const wrap = document.createElement('div');
      wrap.append(document.createTextNode(label));
      const a = document.createElement('a');
      a.href = `https://basescan.org/tx/${txHash}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.cssText = 'color:#32FF9A; text-decoration: underline;';
      a.textContent = `${txHash.slice(0, 10)}...${txHash.slice(-6)}`;
      wrap.appendChild(a);
      container.appendChild(wrap);
    }

    function setText(id, text) {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
      return el;
    }

    function showToast(text, isError = false) {
      const toast = document.createElement('div');
      toast.style.cssText = `position:fixed; bottom:90px; left:50%; transform:translateX(-50%); background:${isError ? '#FF5A5A' : '#32FF9A'}; color:#000; padding:14px 22px; border-radius:12px; font-weight:bold; z-index:999999; white-space:pre-line; text-align:center; max-width:90vw;`;
      toast.textContent = text;
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 7000);
    }

    async function waitForSuccess(tx) {
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error('Transaction reverted on-chain');
      return receipt;
    }

    // In-page dialogs. window.confirm()/alert() are silently unsupported in some in-app WebViews (the Base app:
    // confirm() returns false immediately), which made "Start Game" do nothing at all.
    function uiDialog(text, withCancel) {
      console.log('[ui]', text);
      return new Promise((resolve) => {
        const wrap = document.createElement('div');
        wrap.className = 'ui-dialog';
        wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:1000000;';
        const box = document.createElement('div');
        box.style.cssText = 'background:#111;color:#fff;border:2px solid #32FF9A;border-radius:14px;padding:20px;max-width:88vw;white-space:pre-line;text-align:center;font-size:16px;';
        const p = document.createElement('div'); p.textContent = text; p.style.marginBottom = '16px'; box.appendChild(p);
        const done = (v) => { wrap.remove(); resolve(v); };
        const mk = (label, v, bg) => { const b = document.createElement('button'); b.textContent = label; b.className = 'ui-dialog-' + (v ? 'ok' : 'cancel');
          b.style.cssText = `margin:0 8px;padding:10px 18px;border-radius:10px;border:0;font-weight:bold;background:${bg};color:#000;`; b.onclick = () => done(v); box.appendChild(b); };
        if (withCancel) mk('Cancel', false, '#888');
        mk('OK', true, '#32FF9A');
        wrap.appendChild(box); document.body.appendChild(wrap);
      });
    }
    const uiAlert = (text) => { uiDialog(String(text), false); };
    const uiConfirm = (text) => uiDialog(String(text), true);

    // ---- Wallet calls that work for smart wallets (CDP embedded smart account, Base Account, Base app / Coinbase Smart Wallet) ----
    // BEGIN tx-send
    // Smart accounts cannot use eth_sendTransaction (the CDP provider throws "eth_sendTransaction is not supported
    // with smart accounts"); they must use EIP-5792 wallet_sendCalls (+ wallet_getCallsStatus). Injected EOA wallets
    // (Coinbase Wallet extension, MetaMask, Farcaster) keep eth_sendTransaction. Never trust the returned id/hash
    // or a receipt: success = the expected on-chain state change, read back from the chain.
    let walletEip1193 = null;
    let sendCallsSupported = null;
    // v5.14: gas. CDP embedded smart accounts pay gas in ETH from the account itself unless a paymaster is configured.
    // v5.15: gas sponsorship is built but OFF. The server (/api/config) only returns paymasterUrl when the CDP_PAYMASTER_URL
    // env var is set (it is not: sponsorship costs actual gas x 1.07 and needs Kevin's approval). When it is set, smart
    // accounts send wallet_sendCalls with capabilities.paymasterService = { url }; if the sponsored send fails for any
    // reason except the player rejecting, the same calls are retried once unsponsored (the 0-ETH message still applies).
    let paymasterUrl = null;               // https URL from /api/config, or null (off)
    let lastSendSponsored = false;         // did the most recent wallet_sendCalls attempt carry the paymaster capability?
    let loadSponsor = async () => {};      // hook: fills paymasterUrl from /api/config; set below, no-op in tests
    let onSponsoredTx = () => {};          // hook: a sponsored transaction just confirmed (tick the free-gas countdown); no-op in tests
    // v5.16: the free-gas budget is spent only on the game's own actions (startGame, claimDailyLives, submitScore, claimLifeGrant).
    // Buying lives (approve + buyLives) is never sent to the paymaster: the player pays that gas, so it fails fast and clearly.
    const SPONSORED_SELECTORS = new Set(['0xd65ab5f2', '0xafb81dc2', '0xa807a1e0', '0x7172e21e']);
    const sponsorable = (calls) => calls.length > 0 && calls.every((c) => String(c.to).toLowerCase() === String(leaderboardAddress).toLowerCase()
      && SPONSORED_SELECTORS.has(String(c.data).slice(0, 10).toLowerCase()));
    const LOW_GAS_WEI = 100000000000000n; // 0.0001 ETH: below this a smart-account operation is likely to fail on fees
    let onNeedsGas = () => {};            // UI hook (reveals + Add funds / $3 ETH); set below, no-op in tests
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const isUnsupportedErr = (e) => e?.code === 4200 || e?.code === -32601 || /not supported|unsupported|does not exist|not implemented|unknown method/i.test(String(e?.message || ''));
    const isRejectedErr = (e) => e?.code === 4001 || e?.code === 'ACTION_REJECTED' || /user (rejected|denied|cancel)|rejected the request|request rejected/i.test(String(e?.message || ''));
    const isFinalErr = (e) => isRejectedErr(e) || e?.needsGas || /failed on-chain|not confirmed after/.test(String(e?.message || ''));
    const isSmartAccountMsg = (e) => /smart account|wallet_sendCalls instead/i.test(String(e?.message || ''));
    const GAS_LIKE = /insufficient|prefund|AA21|AA31|didn'?t pay|not enough (eth|funds)|exceeds (the )?balance|out of gas|gas required|max fee|fee cap|lack of funds/i; // + balance check
    const GAS_STRICT = /prefund|AA21|AA31|didn'?t pay|insufficient funds for gas|max fee per gas|lack of funds for gas|gas \* price/i; // unambiguous
    const GAS_MSG = 'Your wallet needs a little ETH to pay network fees (a few cents covers many games). Tap "+ Add funds" and choose "$3 ETH for gas", then try again.';
    const walletKind = () => walletEip1193?.__astKind || null;      // 'cdp' | 'base' | null (injected / mini-app)
    const isSmartOnly = () => walletKind() === 'cdp';               // CDP embedded wallet is always a smart account
    // Sponsor only smart accounts we know accept the paymasterService capability (CDP embedded + Base Account). Injected EOA
    // wallets never get it.
    const sponsorActive = (calls) => !!paymasterUrl && (walletKind() === 'cdp' || walletKind() === 'base') && sponsorable(calls);
    // Friendly text for anything that can go wrong sending; raw RPC / SDK noise is never shown.
    function friendlyTxMessage(err) {
      const raw = String(err?.shortMessage || err?.reason || err?.info?.error?.message || err?.message || err || '');
      if (err?.needsGas) return err.message;
      if (isRejectedErr(err)) return 'Transaction rejected in wallet.';
      if (GAS_STRICT.test(raw)) return GAS_MSG;
      if (/not supported with smart accounts|wallet_sendCalls instead|method .* not supported|unsupported method/i.test(raw)) return 'Your wallet could not send this transaction. Refresh the page and try again, or sign in another way.';
      if (/timed out/i.test(raw)) return 'Your wallet did not respond in time. Check your wallet, refresh the page, then try again.';
      if (/unauthori[sz]ed|http 401|status of 401|not signed in|session (expired|invalid)|refresh token/i.test(raw)) return 'Your sign-in expired. Tap the gear, sign out, and sign in again.';
      if (/failed to fetch|networkerror|network request failed|load failed/i.test(raw)) return 'Network problem. Check your connection and try again.';
      if (/execution reverted|user operation reverted|\brevert/i.test(raw)) return 'The game contract refused this action (it may already be used, or not available yet). Nothing was changed.';
      if (/user operation failed|could not be (sent|included)/i.test(raw)) return 'Your wallet could not complete this action. Nothing was changed. Please try again in a moment.';
      if (/internal (json-rpc )?error|-32\d{3}|json-?rpc/i.test(raw)) return 'The network had a hiccup. Please try again in a moment.';
      return raw.slice(0, 160);
    }
    async function ethBalanceWei() {
      try { return BigInt(await withTimeout(readProvider().getBalance(userAddress), 8000, 'ETH balance')); } catch (e) { return null; }
    }
    function needsGasError(cause) {
      const e = new Error(GAS_MSG); e.needsGas = true; e.cause = cause;
      try { onNeedsGas(); } catch (x) {}
      return e;
    }
    // Turn a failed send into the error the player sees. A wallet with (almost) no ETH gets the gas message.
    async function explainTxError(e) {
      if (!e || e.needsGas || isRejectedErr(e)) return e;
      const raw = String(e?.message || '');
      if (!lastSendSponsored && (isSmartOnly() || GAS_LIKE.test(raw) || /failed on-chain/.test(raw))) {
        const bal = await ethBalanceWei();
        if (bal !== null && bal < LOW_GAS_WEI) return needsGasError(e);
      }
      return e;
    }
    async function supportsSendCalls() {
      if (isSmartOnly() || walletKind() === 'base') return (sendCallsSupported = true);
      if (sendCallsSupported !== null) return sendCallsSupported;
      try {
        const caps = await withTimeout(walletEip1193.request({ method: 'wallet_getCapabilities', params: [userAddress, ['0x2105']] }), 5000, 'wallet_getCapabilities');
        // v5.12: a non-empty answer is NOT enough. EOA wallets (MetaMask, Coinbase Wallet extension, Rabby) answer
        // wallet_getCapabilities but then reject wallet_sendCalls (or ask to "upgrade" the account). Only use it when
        // Base (0x2105) reports atomic batching as already "supported" (Base app / Coinbase Smart Wallet).
        const c = caps && (caps['0x2105'] || caps['0x2105'.toLowerCase()] || caps[8453] || caps['8453']);
        sendCallsSupported = !!(c && c.atomic && c.atomic.status === 'supported');
      } catch (e) { sendCallsSupported = false; }
      console.log('[tx] wallet_sendCalls supported:', sendCallsSupported);
      return sendCallsSupported;
    }
    async function callsFailed(sent) {
      try {
        if (sent.kind === 'calls') {
          const st = await withTimeout(walletEip1193.request({ method: 'wallet_getCallsStatus', params: [sent.id] }), 5000, 'getCallsStatus');
          const code = Number(st?.status);
          if ((code >= 400 && code < 700) || /fail|revert/i.test(String(st?.status))) return true;
          if ((st?.receipts || []).some((r) => r.status === '0x0' || r.status === 0)) return true;
        } else if (/^0x[0-9a-fA-F]{64}$/.test(String(sent.id))) {
          const rc = await readProvider().getTransactionReceipt(sent.id).catch(() => null);
          if (rc && rc.status === 0) return true; // a real tx hash that reverted
        }
      } catch (e) { /* status unknown; keep reading the chain */ }
      return false;
    }
    async function pollConfirm(check, sent, label, timeoutMs = 180000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        try { if (await check()) { console.log('[tx]', label, 'confirmed on-chain'); return; } } catch (e) { /* RPC hiccup */ }
        if (sent && await callsFailed(sent)) throw new Error(`${label} failed on-chain (wallet reports failure). Nothing changed.`);
        await sleep(2000);
      }
      throw new Error(`${label}: not confirmed after ${Math.round(timeoutMs / 60000)} min. Check your wallet activity, then refresh this page before retrying.`);
    }
    // The real transaction hash for an ERC-5792 call batch (for the Basescan link); null if the wallet has none yet.
    async function callsTxHash(sent) {
      try {
        const st = await withTimeout(walletEip1193.request({ method: 'wallet_getCallsStatus', params: [sent.id] }), 5000, 'getCallsStatus');
        const h = st?.receipts?.[0]?.transactionHash;
        return /^0x[0-9a-fA-F]{64}$/.test(String(h)) ? h : null;
      } catch (e) { return null; }
    }
    // calls: [{ to, data, check?: async () => bool }]; finalCheck confirms the whole action.
    // Base Builder Code attribution (ERC-8021): bc_x7d37t77, encoded with ox Attribution.toDataSuffix.
    // Appended to each call's calldata (contracts ignore trailing bytes); also offered to ERC-5792 wallets
    // via the optional dataSuffix capability so smart-wallet userOps are attributed too.
    const BUILDER_CODE_SUFFIX = '0x62635f78376433377437370b0080218021802180218021802180218021';
    const withBuilderCode = (data) => (typeof data === 'string' && data.startsWith('0x') && !data.endsWith(BUILDER_CODE_SUFFIX.slice(2)))
      ? data + BUILDER_CODE_SUFFIX.slice(2) : data;
    // v5.12: browser wallets can be on another chain (or be switched after connect). Make sure every tx goes to
    // Base, adding the chain if the wallet doesn't know it (MetaMask 4902).
    async function ensureBase(eth) {
      const cur = await withTimeout(eth.request({ method: 'eth_chainId' }), 10000, 'eth_chainId').catch(() => null);
      if (cur !== null && Number(cur) === 8453) return;
      try {
        await withTimeout(eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] }), 60000, 'Switch to Base');
      } catch (e) {
        if (e?.code !== 4902 && !/unrecognized|not been added|unknown chain/i.test(String(e?.message))) throw e;
        await withTimeout(eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: '0x2105', chainName: 'Base',
          nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'],
          blockExplorerUrls: ['https://basescan.org'] }] }), 60000, 'Add Base');
      }
    }
    async function sendViaCalls(calls, finalCheck, label) {
      console.log('[tx]', label, 'via wallet_sendCalls', calls.length, 'call(s)');
      const base = { version: '2.0.0', chainId: '0x2105', from: userAddress, atomicRequired: false,
        calls: calls.map((c) => ({ to: c.to, data: c.data, value: '0x0' })) };
      const suffixCap = { dataSuffix: { value: BUILDER_CODE_SUFFIX, optional: true } };
      const ask = (capabilities) => withTimeout(walletEip1193.request({ method: 'wallet_sendCalls', params: [capabilities ? { ...base, capabilities } : base] }), 300000, label + ' (wallet approval)');
      let r;
      lastSendSponsored = false;
      if (sponsorActive(calls)) {
        try { lastSendSponsored = true; r = await ask({ ...suffixCap, paymasterService: { url: paymasterUrl } }); }
        catch (spErr) {
          lastSendSponsored = false;
          if (isRejectedErr(spErr) || spErr?.needsGas) throw spErr;
          console.warn('[tx] sponsored send failed, retrying without the paymaster', spErr?.code, spErr?.message);
        }
      }
      try {
        if (r === undefined) r = await ask(suffixCap);
      } catch (capErr) {
        if (!isUnsupportedErr(capErr) && !/capabilit|suffix/i.test(capErr?.message || '')) throw capErr;
        console.warn('[tx] dataSuffix capability rejected, retrying without it', capErr?.message);
        r = await ask(null);
      }
      const sent = { kind: 'calls', id: typeof r === 'string' ? r : r?.id };
      console.log('[tx]', label, 'calls id', sent.id);
      await pollConfirm(finalCheck, sent, label);
      sent.txHash = await callsTxHash(sent);
      if (lastSendSponsored) { try { onSponsoredTx(); } catch (e) { /* UI only */ } }
      return sent;
    }
    async function sendViaTransactions(calls, finalCheck, label) {
      await ensureBase(walletEip1193);
      let sent = null;
      for (let i = 0; i < calls.length; i++) {
        const c = calls[i];
        console.log('[tx]', label, `via eth_sendTransaction (${i + 1}/${calls.length})`);
        const id = await withTimeout(walletEip1193.request({ method: 'eth_sendTransaction', params: [{ from: userAddress, to: c.to, data: c.data, value: '0x0' }] }), 300000, label + ' (wallet approval)');
        sent = { kind: 'tx', id, txHash: id };
        console.log('[tx]', label, 'returned id', id, '(may be a smart-account operation id)');
        if (i < calls.length - 1) await pollConfirm(c.check || (async () => true), sent, label + ` step ${i + 1}`);
      }
      await pollConfirm(finalCheck, sent, label);
      return sent;
    }
    async function sendAndConfirm(calls, finalCheck, label) {
      if (!walletEip1193 || !userAddress) throw new Error('Connect your wallet first');
      calls = calls.map((c) => ({ ...c, data: withBuilderCode(c.data) }));
      const smartOnly = isSmartOnly();
      // A smart account with exactly 0 ETH cannot pay for the operation: say so before asking it to sign anything.
      lastSendSponsored = false;
      try { await loadSponsor(); } catch (e) { /* sponsorship stays off */ }
      if (smartOnly && !sponsorActive(calls) && (await ethBalanceWei()) === 0n) throw needsGasError(null);
      let callsErr = null, triedCalls = false;
      if (smartOnly || await supportsSendCalls()) {
        triedCalls = true;
        try { return await sendViaCalls(calls, finalCheck, label); }
        catch (e) {
          // Only a user rejection, a gas problem or an on-chain failure is final. Smart accounts have no other send
          // path. For other wallets any other wallet_sendCalls error (5700/5710/5750, -32602 bad params, ...) falls
          // back to a plain eth_sendTransaction that every EOA wallet supports.
          if (smartOnly || isFinalErr(e)) throw await explainTxError(e);
          if (isUnsupportedErr(e)) sendCallsSupported = false;
          console.warn('[tx] wallet_sendCalls failed, falling back to eth_sendTransaction', e?.code, e?.message);
          callsErr = e;
          const probe = await explainTxError(e); // a 0-ETH wallet fails the same way on either path
          if (probe?.needsGas) throw probe;
        }
      }
      try { return await sendViaTransactions(calls, finalCheck, label); }
      catch (e) {
        // A smart wallet that did not advertise batching: eth_sendTransaction says so, so use wallet_sendCalls.
        if (!triedCalls && isSmartAccountMsg(e)) {
          console.warn('[tx] wallet is a smart account; retrying with wallet_sendCalls');
          sendCallsSupported = true;
          try { return await sendViaCalls(calls, finalCheck, label); } catch (e2) { throw await explainTxError(e2); }
        }
        // Prefer the wallet_sendCalls failure over a follow-up "not supported" from the fallback path.
        throw await explainTxError(callsErr && (isSmartAccountMsg(e) || isUnsupportedErr(e)) ? callsErr : e);
      }
    }
    // END tx-send
    const lbIface = () => new ethers.Interface(lbAbi);
    // v5.12: reads that confirm a tx go to Base directly, never through the wallet's (possibly other-chain) RPC.
    let baseRead = null;
    const readProvider = () => (baseRead ||= new ethers.JsonRpcProvider('https://mainnet.base.org', { chainId: 8453, name: 'base' }, { staticNetwork: true }));
    const lbRead = () => new ethers.Contract(leaderboardAddress, lbAbi, readProvider());

    // v5.0: Farcaster / Base mini-app SDK. ready() hides the client's splash screen; without it the
    // app can hang on the splash inside Farcaster/Base clients. Outside a mini-app host sdk stays null.
    let fcProvider = null;
    // Every host call gets a timeout: in the Base app / Coinbase in-app browser window.ReactNativeWebView exists, so
    // SDK messages are posted to a "host" that never answers. An un-timed await there hung Connect forever.
    function withTimeout(p, ms, label) {
      return Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timed out after ' + ms + ' ms')), ms))]);
    }
    // Perf: the SDK bundle is ~780 KB, so it is only fetched inside something that can be a mini-app host
    // (an iframe or a ReactNativeWebView - the same test the SDK's own isInMiniApp() makes first), and it loads
    // async so it never delays the page or the game canvas.
    const MINIAPP_SDK_SRI = 'sha384-kneml2QskOvZYjSKuDfVPbF5Pf+tRd+bVBkKApQkUiNWQsnSnlxeghJY49fjc2pQ';
    function loadMiniAppSdk() {
      if (window.farcasterMiniAppSdk) return Promise.resolve(window.farcasterMiniAppSdk);
      if (!window.ReactNativeWebView && window === window.parent) return Promise.resolve(null);
      return new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = '/vendor/miniapp-sdk.js'; s.integrity = MINIAPP_SDK_SRI; s.async = true;
        s.onload = () => resolve(window.farcasterMiniAppSdk || null);
        s.onerror = () => { console.warn('[connect] mini-app SDK failed to load'); resolve(null); };
        document.head.appendChild(s);
      });
    }
    async function initSdk() {
      const fc = await loadMiniAppSdk();
      if (!fc) { console.log('[connect] mini-app SDK not loaded – browser wallet mode'); return; }
      let inMiniApp = false;
      try { inMiniApp = await withTimeout(fc.isInMiniApp(1500), 2000, 'isInMiniApp'); } catch (e) { console.warn('[connect]', e.message); }
      window.__inMiniApp = !!inMiniApp;
      if (!inMiniApp) { console.log('[connect] not inside a mini-app host – browser wallet mode'); return; }
      console.log('[connect] mini-app host detected');
      // Dismiss the host splash right away (the page and a "Loading game…" placeholder are already showing);
      // fire-and-forget with a timeout, never block on it. Context/provider lookups continue below.
      withTimeout(fc.actions.ready(), 3000, 'sdk.actions.ready').catch((e) => console.warn('[connect]', e.message));
      try {
        const context = await withTimeout(fc.context, 1500, 'sdk.context').catch(() => null);
        sdk = { actions: fc.actions, context: { user: context?.user ? { ...context.user, pfp_url: context.user.pfpUrl } : null } };
        fcProvider = await withTimeout(fc.wallet.getEthereumProvider(), 1500, 'getEthereumProvider').catch((e) => { console.warn('[connect]', e.message); return null; });
      } catch (e) {
        console.warn('[connect] mini-app SDK init failed', e);
      }
    }
    const sdkReady = initSdk();
    // v5.12: EIP-6963 wallet discovery for browsers where wallets don't set window.ethereum.
    const eip6963 = [];
    window.addEventListener('eip6963:announceProvider', (ev) => { if (ev.detail?.provider && !eip6963.some((w) => w.provider === ev.detail.provider)) eip6963.push(ev.detail); });
    window.dispatchEvent(new Event('eip6963:requestProvider'));

    let gameplayActive = false;
    let gameEnded = true;       // v5.9: gameOver/submit run once per game
    let resultsLocked = false;  // v5.9: a confirmed result can't be overwritten
    const MAX_SHIELDS = 3;
    const MISSES_ALLOWED = 3;
    let lives = null; // v4.64: unknown until read from the Leaderboard contract
    let shields = MAX_SHIELDS;
    let shieldAbsorbAt = -1; // scene time of the last absorbed shield hit (visual flash only)
    let misses = 0;
    let score = 0;
    let speedRampTimer = null;
    let speedMultiplier = 1.0;
    let canShoot = true;
    let ship, asteroids, lazerGroup, keys, spaceKey;
    let stars = [];
    // v5.4: starfield uniformly spread over the CURRENT world; count scales with area; per-star parallax speeds.
    function buildStars(scene) {
      const width = scene.scale.width, height = scene.scale.height;
      stars.forEach(st => st.destroy()); stars = [];
      if (!(width > 0 && height > 0)) return;
      const density = Phaser.Math.Clamp(width * height / (800 * 500), 0.3, 3); // 220 stars at 800x500
      const layers = [ { n: 115, speed: 0.45, alpha: 0.42, size: 1.0, color: 0xE2E8F0 },
                       { n: 60,  speed: 1.05, alpha: 0.65, size: 1.5, color: 0x7DD3FC },
                       { n: 35,  speed: 2.2,  alpha: 0.92, size: 2.1, color: 0x00E5FF } ];
      const sizeK = Math.max(0.6, baseScale);
      layers.forEach(L => {
        for (let i = 0, n = Math.round(L.n * density); i < n; i++) {
          const star = scene.add.graphics({ x: Math.random() * width, y: Math.random() * height });
          star.fillStyle(L.color, L.alpha);
          star.fillCircle(0, 0, L.size * sizeK);
          star.speedY = L.speed * (0.6 + Math.random() * 0.8);
          star.setDepth(-0.5);
          stars.push(star);
        }
      });
      if (scene.bgRect) scene.bgRect.setDepth(-1);
      scene._starW = width; scene._starH = height;
    }
    let baseScale = 1.0;
    // v5.3: clamp so a transiently tiny/zero canvas (iOS reports the parent size late) can never shrink sprites to a speck.
    function computeBaseScale(w, h) {
      const r = Math.min(w / 800, h / 500, 1.0);
      return Math.max(0.5, Number.isFinite(r) ? r : 1);
    }
    let personalHighScore = 0;

    // v4.64: results overlay reflects the real submission state:
    // 'submitting' -> 'confirmed' (on-chain receipt) | 'failed' | 'offline' | 'zero'
    function showResultsOverlay(finalScore) {
      const overlay = document.getElementById('results-overlay');
      setText('results-score', `Score: ${finalScore}`);
      setText('results-title', finalScore > personalHighScore ? 'NEW HIGH SCORE!' : 'GAME OVER');
      document.getElementById('results-ast').replaceChildren();
      document.getElementById('results-tx').replaceChildren();
      overlay.style.display = 'block';
    }

    function setResultsState(state, { txHash = null, astMinted = null, error = '' } = {}) {
      if (resultsLocked && state !== 'confirmed') { console.warn('[results] ignored', state, 'after confirmed:', error); return; }
      if (state === 'confirmed') resultsLocked = true;
      const astDiv = document.getElementById('results-ast');
      const txDiv = document.getElementById('results-tx');
      astDiv.replaceChildren();
      txDiv.replaceChildren();
      const line = (text) => { const d = document.createElement('div'); d.textContent = text; return d; };
      if (state === 'submitting') {
        astDiv.append(line('⏳ Submitting score on-chain…'));
        txDiv.append(line('Confirm the transaction in your wallet. AST rewards are minted only after it confirms.'));
      } else if (state === 'confirmed') {
        astDiv.append(line('✅ Score confirmed on-chain'));
        if (astMinted !== null) astDiv.append(line(astMinted > 0 ? `+${astMinted} AST minted` : 'No AST earned this round'));
        const btn = document.createElement('button');
        btn.id = 'add-ast-metamask';
        btn.textContent = 'Add AST to wallet';
        btn.style.cssText = 'margin-top:8px;padding:8px 16px;font-size:14px;background:#F7931A;color:#000;border:none;border-radius:8px;cursor:pointer;';
        btn.addEventListener('click', addASTToMetaMask);
        astDiv.append(btn);
        renderTxLink(txDiv, txHash);
      } else if (state === 'failed') {
        astDiv.append(line('❌ Score NOT saved'));
        txDiv.append(line(`On-chain submission failed: ${error || 'unknown error'}. No AST was minted and the score was not stored anywhere.`));
        renderTxLink(txDiv, txHash, 'Failed tx: ');
      } else if (state === 'offline') {
        astDiv.append(line('Score not saved'));
        txDiv.append(line('Connect a wallet to submit scores to the on-chain leaderboard and earn AST.'));
      } else if (state === 'zero') {
        astDiv.append(line('Score of 0 is not submitted'));
      }
    }

    function hideResultsOverlay() {
      document.getElementById('results-overlay').style.display = 'none';
    }

    function showNewHighBanner() {
      const banner = document.getElementById('new-high-banner');
      banner.style.display = 'block';
      setTimeout(() => { banner.style.display = 'none'; }, 3000);
    }

    // === UI upgrade: lightweight canvas polish (visual only; no rules, scoring or timing change) ===
    const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const FX_MAX_PARTICLES = 90; // hard cap so busy rounds stay at 60fps on mid-range phones
    function fxBurst(scene, x, y, colors, count, speed) {
      if (!scene || REDUCED_MOTION) return;
      scene._fxParts = scene._fxParts || [];
      const k = baseScale;
      for (let i = 0; i < count && scene._fxParts.length < FX_MAX_PARTICLES; i++) {
        const a = Math.random() * Math.PI * 2, v = speed * k * (0.35 + Math.random() * 0.65);
        const r = (1.4 + Math.random() * 2.2) * k;
        const g = scene.add.circle(x, y, r, colors[i % colors.length], 0.95).setDepth(6);
        scene._fxParts.push({ g, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 320 + Math.random() * 260, r });
      }
    }
    function fxStep(scene, dt) {
      const parts = scene._fxParts;
      if (!parts || !parts.length) return;
      const s = Math.min(dt, 50) / 1000;
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life += dt;
        if (p.life >= p.max) { p.g.destroy(); parts.splice(i, 1); continue; }
        p.vy += 60 * baseScale * s; // slight drift
        p.g.x += p.vx * s; p.g.y += p.vy * s;
        const t = 1 - p.life / p.max;
        p.g.setAlpha(t); p.g.setScale(0.4 + 0.6 * t);
      }
    }

    // === Retro-arcade art & feel helpers (visual only; hitboxes, scoring & timers unchanged) ===
    function buildNebulaTexture(scene) {
      if (scene.textures.exists('bg-nebula')) return;
      const tex = scene.textures.createCanvas('bg-nebula', 512, 512);
      const ctx = tex.getContext();
      const bg = ctx.createLinearGradient(0, 0, 0, 512);
      bg.addColorStop(0, '#0a0e27');
      bg.addColorStop(0.55, '#120d33');
      bg.addColorStop(1, '#1a0a3a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 512, 512);
      // Soft cyan & magenta nebula clouds (low alpha so gameplay stays crisp)
      const clouds = [
        [110, 145, 220, 'rgba(0, 229, 255, 0.11)', 'rgba(0, 229, 255, 0)'],
        [395, 210, 240, 'rgba(217, 70, 239, 0.12)', 'rgba(217, 70, 239, 0)'],
        [240, 410, 230, 'rgba(0, 229, 255, 0.08)', 'rgba(0, 229, 255, 0)'],
        [430, 430, 170, 'rgba(255, 107, 53, 0.06)', 'rgba(255, 107, 53, 0)'],
      ];
      clouds.forEach(([x, y, r, c0, c1]) => {
        const g = ctx.createRadialGradient(x, y, 8, x, y, r);
        g.addColorStop(0, c0);
        g.addColorStop(1, c1);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 512, 512);
      });
      tex.refresh();
    }

    function buildAsteroidTextures(scene) {
      if (scene.textures.exists('ast-0')) return;
      // 4 distinct irregular faceted rocky shapes (2x crisp at 128x128 for ~20-23px base radius)
      const variants = [
        { pts: [[-10,-42],[18,-38],[40,-16],[44,12],[22,38],[-8,42],[-36,24],[-42,-8],[-28,-32]], craters: [[-12,-10,9],[14,12,11],[-4,20,6]], ore: '#00e5ff', orePts: [[6,-18],[18,-10],[10,-2]] },
        { pts: [[0,-44],[26,-32],[42,-4],[34,26],[8,40],[-24,36],[-42,10],[-36,-22]], craters: [[10,-12,8],[-14,8,10],[4,22,5]], ore: '#ff6b35', orePts: [[-16,-14],[-4,-20],[-8,-4]] },
        { pts: [[-14,-38],[12,-42],[36,-22],[40,6],[24,34],[-4,38],[-32,26],[-40,-4],[-26,-26]], craters: [[-8,-6,8],[12,10,7]], ore: null, orePts: [] },
        { pts: [[4,-44],[30,-28],[44,2],[32,32],[2,44],[-28,30],[-44,0],[-30,-30]], craters: [[-14,-12,10],[16,6,9],[-2,18,7]], ore: '#00e5ff', orePts: [[14,-14],[24,-2],[12,2]] },
      ];
      variants.forEach((v, idx) => {
        const tex = scene.textures.createCanvas('ast-' + idx, 128, 128);
        const ctx = tex.getContext();
        ctx.translate(64, 64);

        // Main rocky polygon (#4a3c31)
        ctx.beginPath();
        v.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fillStyle = '#4a3c31';
        ctx.fill();

        // Shadow facet on lower-right half
        ctx.save();
        ctx.clip();
        ctx.fillStyle = '#2f251e';
        ctx.beginPath();
        ctx.moveTo(-50, 26);
        ctx.lineTo(28, -48);
        ctx.lineTo(60, 60);
        ctx.lineTo(-50, 60);
        ctx.closePath();
        ctx.fill();

        // Subtle top-left bevel highlight
        ctx.fillStyle = 'rgba(138, 117, 96, 0.35)';
        ctx.beginPath();
        ctx.moveTo(-50, -50);
        ctx.lineTo(44, -50);
        ctx.lineTo(-10, 6);
        ctx.lineTo(-50, 14);
        ctx.closePath();
        ctx.fill();

        // Craters
        v.craters.forEach(([cx, cy, cr]) => {
          ctx.beginPath();
          ctx.arc(cx, cy, cr, 0, Math.PI * 2);
          ctx.fillStyle = '#261d17';
          ctx.fill();
          ctx.strokeStyle = 'rgba(138, 117, 96, 0.55)';
          ctx.lineWidth = 2;
          ctx.stroke();
        });

        // Optional glowing ore vein
        if (v.ore && v.orePts.length) {
          ctx.beginPath();
          v.orePts.forEach(([ox, oy], i) => (i ? ctx.lineTo(ox, oy) : ctx.moveTo(ox, oy)));
          ctx.closePath();
          ctx.fillStyle = v.ore;
          ctx.shadowColor = v.ore;
          ctx.shadowBlur = 10;
          ctx.fill();
          ctx.shadowBlur = 0;
        }
        ctx.restore();

        // Crisp rocky edge highlight (#8a7560)
        ctx.beginPath();
        v.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.strokeStyle = '#8a7560';
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.stroke();

        tex.refresh();
      });

      // Themed asteroid skins (same 128x128 canvas & identical AST_R*2*k hitbox; purely visual)
      const makeAstTex = (key, drawFn) => {
        if (scene.textures.exists(key)) return;
        const tex = scene.textures.createCanvas(key, 128, 128);
        const ctx = tex.getContext();
        ctx.translate(64, 64);
        drawFn(ctx);
        tex.refresh();
      };
      // Rubber Ducks (401)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-duck-' + idx, (ctx) => {
        const tilt = (idx - 1.5) * 0.08;
        ctx.rotate(tilt);
        // Body
        ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#FEF08A'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(-2, 12, 36, 26, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        // Wing highlight
        ctx.fillStyle = '#EAB308';
        ctx.beginPath(); ctx.ellipse(-8, 14, 18, 11, -0.2, 0, Math.PI * 2); ctx.fill();
        // Head
        ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#FEF08A'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(10, -16, 20, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        // Orange beak
        ctx.fillStyle = '#FF6B35';
        ctx.beginPath(); ctx.moveTo(26, -20); ctx.lineTo(44, -14); ctx.lineTo(26, -8); ctx.closePath(); ctx.fill();
        // Eye
        ctx.fillStyle = '#0A0E27';
        ctx.beginPath(); ctx.arc(16, -20, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(17.5, -21.5, 1.5, 0, Math.PI * 2); ctx.fill();
      }));
      // Disco Balls (402)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-disco-' + idx, (ctx) => {
        const tints = [['#E2E8F0','#00E5FF','#EC4899'], ['#F8FAFC','#A855F7','#38BDF8'], ['#E2E8F0','#FACC15','#EC4899'], ['#F1F5F9','#00E5FF','#A855F7']][idx];
        ctx.save();
        ctx.beginPath(); ctx.arc(0, 0, 41, 0, Math.PI * 2); ctx.clip();
        ctx.fillStyle = '#475569'; ctx.fillRect(-44, -44, 88, 88);
        const cols = 7, rows = 7, sz = 12.5;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const pick = (r * 3 + c * 5 + idx) % 6;
            ctx.fillStyle = pick === 0 ? tints[1] : pick === 1 ? tints[2] : pick % 2 ? tints[0] : '#94A3B8';
            ctx.fillRect(-43 + c * sz, -43 + r * sz, sz - 1.5, sz - 1.5);
          }
        }
        ctx.restore();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, 41, 0, Math.PI * 2); ctx.stroke();
        // Sparkle glint
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(-18, -28); ctx.lineTo(-18, -14); ctx.moveTo(-25, -21); ctx.lineTo(-11, -21); ctx.stroke();
      }));
      // Gingerbread Men (403)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-ginger-' + idx, (ctx) => {
        ctx.fillStyle = '#B46931'; ctx.strokeStyle = '#F5CBA7'; ctx.lineWidth = 3;
        // Arms & legs
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.roundRect(-34, -8, 68, 15, 7);
        ctx.roundRect(-22, 12, 15, 28, 7);
        ctx.roundRect(7, 12, 15, 28, 7);
        ctx.roundRect(-16, -12, 32, 34, 10);
        ctx.fill(); ctx.stroke();
        // Head
        ctx.beginPath(); ctx.arc(0, -24, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        // Icing eyes & smile
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(-5, -27, 2.6, 0, Math.PI * 2); ctx.arc(5, -27, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(0, -23, 6, 0.2, Math.PI - 0.2); ctx.stroke();
        // Gumdrop buttons
        const btnCols = idx % 2 ? ['#EF4444', '#22C55E'] : ['#22C55E', '#EF4444'];
        ctx.fillStyle = btnCols[0]; ctx.beginPath(); ctx.arc(0, -2, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = btnCols[1]; ctx.beginPath(); ctx.arc(0, 10, 4, 0, Math.PI * 2); ctx.fill();
      }));
      // Snowmen (404)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-snowman-' + idx, (ctx) => {
        // Bottom & top snowballs
        ctx.fillStyle = '#F0F9FF'; ctx.strokeStyle = '#7DD3FC'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 15, 26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -14, 17, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        // Festive scarf
        ctx.fillStyle = idx % 2 ? '#EF4444' : '#22C55E';
        ctx.fillRect(-16, -2, 32, 7);
        ctx.fillRect(6, 2, 7, 13);
        // Top hat
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(-15, -34, 30, 5);
        ctx.fillRect(-10, -47, 20, 14);
        ctx.fillStyle = '#EF4444'; ctx.fillRect(-10, -37, 20, 3);
        // Eyes & carrot nose
        ctx.fillStyle = '#0F172A';
        ctx.beginPath(); ctx.arc(-5, -18, 2.5, 0, Math.PI * 2); ctx.arc(5, -18, 2.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FF6B35';
        ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(14, -11); ctx.lineTo(0, -9); ctx.closePath(); ctx.fill();
        // Coal buttons
        ctx.fillStyle = '#0F172A';
      }));
      // Helper: rocky polygon outline shared by the realistic skins (same footprint as Default Rocky)
      const rockPath = (ctx, idx, scale = 1) => {
        const variants = [
          [[-10,-42],[18,-38],[40,-16],[44,12],[22,38],[-8,42],[-36,24],[-42,-8],[-28,-32]],
          [[-16,-40],[22,-42],[42,-20],[38,18],[14,42],[-18,40],[-40,18],[-44,-12],[-30,-34]],
          [[-6,-44],[26,-34],[44,-6],[40,22],[10,42],[-22,38],[-42,10],[-38,-22],[-22,-40]],
          [[-20,-38],[14,-44],[40,-24],[44,6],[26,36],[-6,44],[-34,28],[-44,-4],[-34,-28]],
        ];
        const pts = variants[idx % 4];
        ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * scale, y * scale) : ctx.moveTo(x * scale, y * scale))); ctx.closePath();
      };
      // Ice Comets (405)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-ice-' + idx, (ctx) => {
        rockPath(ctx, idx);
        const g = ctx.createLinearGradient(-40, -40, 40, 40);
        g.addColorStop(0, '#F0F9FF'); g.addColorStop(0.55, '#BAE6FD'); g.addColorStop(1, '#38BDF8');
        ctx.fillStyle = g; ctx.fill();
        ctx.save(); rockPath(ctx, idx); ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(-22, -10 + idx * 3); ctx.lineTo(-4, 2); ctx.lineTo(6, -8); ctx.lineTo(24, 10); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-6, 2); ctx.lineTo(-14, 22); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.beginPath(); ctx.ellipse(-14, -22, 12, 5, -0.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        rockPath(ctx, idx); ctx.strokeStyle = '#E0F2FE'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.stroke();
        ctx.fillStyle = '#00E5FF'; ctx.shadowColor = '#00E5FF'; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.arc(8, 6, 4, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
      }));
      // Molten Lava Rocks (406)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-lava-' + idx, (ctx) => {
        rockPath(ctx, idx);
        ctx.fillStyle = '#2A1510'; ctx.fill();
        ctx.save(); rockPath(ctx, idx); ctx.clip();
        ctx.strokeStyle = '#FF6B35'; ctx.lineWidth = 4; ctx.shadowColor = '#FF6B35'; ctx.shadowBlur = 12; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(-30, -18 + idx * 2); ctx.lineTo(-10, -4); ctx.lineTo(-16, 16); ctx.lineTo(4, 30); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-10, -4); ctx.lineTo(12, -14); ctx.lineTo(30, -2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(12, -14); ctx.lineTo(18, -32); ctx.stroke();
        ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-28, -18 + idx * 2); ctx.lineTo(-10, -4); ctx.lineTo(12, -14); ctx.stroke();
        ctx.restore();
        rockPath(ctx, idx); ctx.strokeStyle = '#7C2D12'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.stroke();
      }));
      // Iron Meteors (407)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-iron-' + idx, (ctx) => {
        rockPath(ctx, idx);
        const g = ctx.createLinearGradient(-40, -40, 40, 40);
        g.addColorStop(0, '#E2E8F0'); g.addColorStop(0.5, '#94A3B8'); g.addColorStop(1, '#475569');
        ctx.fillStyle = g; ctx.fill();
        ctx.save(); rockPath(ctx, idx); ctx.clip();
        const pits = [[-16,-14,8],[12,-18,6],[18,10,9],[-10,18,7],[-24,6,5],[2,0,5]];
        pits.forEach(([px, py, pr], i) => {
          ctx.fillStyle = i % 2 ? '#64748B' : '#6B4A3A';
          ctx.beginPath(); ctx.ellipse(px + idx, py, pr, pr * 0.75, 0.3 * i, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.5; ctx.stroke();
        });
        ctx.restore();
        rockPath(ctx, idx); ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.stroke();
      }));
      // Crystal Geodes (408)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-geode-' + idx, (ctx) => {
        rockPath(ctx, idx);
        ctx.fillStyle = '#4a3c31'; ctx.fill();
        rockPath(ctx, idx); ctx.strokeStyle = '#8a7560'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.stroke();
        ctx.save(); ctx.rotate((idx - 1.5) * 0.2);
        ctx.beginPath();
        [[0,-24],[16,-12],[20,8],[6,22],[-14,18],[-22,-2],[-12,-18]].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath(); ctx.fillStyle = '#1E1B4B'; ctx.fill();
        const shards = [['#00E5FF',[-10,-14],[0,-22],[2,-4]], ['#A5F3FC',[-18,-2],[-8,-8],[-4,12]], ['#A855F7',[-2,-2],[12,-12],[14,8]], ['#67E8F9',[0,4],[14,10],[4,20]], ['#E0FBFF',[-12,4],[-2,8],[-6,17]]];
        ctx.shadowColor = '#00E5FF'; ctx.shadowBlur = 8;
        shards.forEach(([c, a, b, d]) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.fill(); });
        ctx.restore();
      }));
      // Frosted Donuts (409)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-donut-' + idx, (ctx) => {
        ctx.fillStyle = '#D9A066'; ctx.beginPath(); ctx.arc(0, 0, 42, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = idx % 2 ? '#F9A8D4' : '#FBCFE8';
        ctx.beginPath(); ctx.arc(0, -2, 40, 0, Math.PI * 2);
        ctx.arc(0, -2, 13, 0, Math.PI * 2, true); ctx.fill('evenodd');
        ctx.strokeStyle = '#F472B6'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, -2, 40, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#D9A066'; ctx.beginPath(); ctx.arc(0, -2, 13, 0, Math.PI * 2); ctx.stroke();
        const spr = ['#00E5FF', '#FACC15', '#FFFFFF', '#32FF9A', '#A855F7'];
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2 + idx * 0.3, rr = 26 + (i % 2) * 5;
          ctx.save(); ctx.translate(Math.cos(a) * rr, -2 + Math.sin(a) * rr); ctx.rotate(a + 0.8);
          ctx.fillStyle = spr[i % spr.length]; ctx.fillRect(-4.5, -1.6, 9, 3.2); ctx.restore();
        }
      }));
      // Smiley Faces (410)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-smiley-' + idx, (ctx) => {
        ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#CA8A04'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(0, 0, 41, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0A0E27';
        if (idx === 1) { // winking
          ctx.beginPath(); ctx.arc(-13, -10, 5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#0A0E27'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(7, -10); ctx.lineTo(19, -10); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(-13, -10, 5, 0, Math.PI * 2); ctx.arc(13, -10, 5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = '#0A0E27'; ctx.lineWidth = 4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(0, 4, 22, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
        if (idx === 3) { ctx.fillStyle = '#00E5FF'; ctx.beginPath(); ctx.arc(18, 14, 4, 0, Math.PI * 2); ctx.fill(); }
      }));
      // Pizza Slices (411)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-pizza-' + idx, (ctx) => {
        ctx.save(); ctx.rotate((idx - 1.5) * 0.35);
        ctx.fillStyle = '#FACC15'; ctx.strokeStyle = '#D97706'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(0, 40); ctx.lineTo(-34, -26); ctx.quadraticCurveTo(0, -42, 34, -26); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#D97706'; ctx.beginPath(); ctx.moveTo(-34, -26); ctx.quadraticCurveTo(0, -42, 34, -26); ctx.quadraticCurveTo(0, -32, -34, -26); ctx.fill();
        ctx.fillStyle = '#DC2626';
        [[-10, -14, 7], [12, -10, 6.5], [0, 12, 7.5]].forEach(([px, py, pr]) => { ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill(); });
        ctx.restore();
      }));
      // Christmas Ornaments (412)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-ornament-' + idx, (ctx) => {
        const cols = [['#DC2626', '#FCA5A5'], ['#00B8D4', '#A5F3FC'], ['#16A34A', '#86EFAC'], ['#A855F7', '#E9D5FF']][idx];
        ctx.fillStyle = '#FACC15'; ctx.fillRect(-8, -50, 16, 12);
        ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, -54, 5, Math.PI, 0); ctx.stroke();
        const g = ctx.createRadialGradient(-12, -12, 4, 0, 0, 42);
        g.addColorStop(0, cols[1]); g.addColorStop(1, cols[0]);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 40, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-38, 4); ctx.quadraticCurveTo(-10, 16, 38, -2); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.ellipse(-15, -18, 9, 5, -0.7, 0, Math.PI * 2); ctx.fill();
      }));
      // Wrapped Presents (413)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-present-' + idx, (ctx) => {
        const box = ['#DC2626', '#16A34A', '#0052FF', '#A855F7'][idx];
        ctx.fillStyle = box; ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.roundRect(-38, -30, 76, 68, 6); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#FACC15'; ctx.fillRect(-6, -30, 12, 68); ctx.fillRect(-38, -4, 76, 12);
        ctx.fillStyle = '#FACC15';
        ctx.beginPath(); ctx.ellipse(-13, -38, 13, 8, -0.4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(13, -38, 13, 8, 0.4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(0, -34, 5, 0, Math.PI * 2); ctx.fill();
      }));
      // Christmas Trees (414)
      [0, 1, 2, 3].forEach((idx) => makeAstTex('ast-tree-' + idx, (ctx) => {
        ctx.fillStyle = '#7C4A21'; ctx.fillRect(-6, 30, 12, 14);
        ctx.fillStyle = '#15803D'; ctx.strokeStyle = '#86EFAC'; ctx.lineWidth = 2.5;
        [[-30, 32, 30, 6], [-25, 10, 25, -16], [-18, -12, 18, -36]].forEach(([lx, by, rx, ty]) => {
          ctx.beginPath(); ctx.moveTo(0, ty); ctx.lineTo(rx, by); ctx.lineTo(lx, by); ctx.closePath(); ctx.fill(); ctx.stroke();
        });
        ctx.fillStyle = '#F0F9FF';
        ctx.fillRect(-22, 4, 44, 4); ctx.fillRect(-17, -18, 34, 3.5);
        const orn = ['#EF4444', '#FACC15', '#00E5FF'];
        [[-12, 22], [10, 20], [0, -2], [-6, -22]].forEach(([ox, oy], i) => { ctx.fillStyle = orn[(i + idx) % 3]; ctx.beginPath(); ctx.arc(ox, oy, 4, 0, Math.PI * 2); ctx.fill(); });
        ctx.fillStyle = '#FACC15'; ctx.shadowColor = '#FACC15'; ctx.shadowBlur = 8;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 3.5 : 8; ctx.lineTo(Math.cos(a) * rr, -44 + Math.sin(a) * rr); }
        ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0;
      }));
    }

    // === Cosmetic Hangar catalog (purely visual; identical hitboxes, speed, fire rate & shield rules) ===
    const COSMETIC_CATALOG = {
      ship: [
        { id: 0, category: 1, name: 'Default Cyan',          tagline: 'Standard issue arcade fighter',       priceAst: 0,    primary: 0x00E5FF, trim: 0xE0FBFF, panel: 0x0A1636, thruster: 0xFF6B35, glow: 0x00E5FF },
        { id: 1, category: 1, name: 'Solar Flare',           tagline: 'Molten orange & gold hull',           priceAst: 25,   primary: 0xFF6B35, trim: 0xFFD166, panel: 0x3D1206, thruster: 0xFFD166, glow: 0xFF6B35 },
        { id: 2, category: 1, name: 'Void Stalker',          tagline: 'Deep violet & neon magenta',          priceAst: 75,   primary: 0xA855F7, trim: 0xF472B6, panel: 0x1E0B36, thruster: 0xEC4899, glow: 0xC084FC },
        { id: 3, category: 1, name: 'Base Blue',             tagline: 'Iconic #0052FF Base tribute',         priceAst: 150,  primary: 0x0052FF, trim: 0x93C5FD, panel: 0x071A4B, thruster: 0x38BDF8, glow: 0x0052FF },
        { id: 4, category: 1, name: 'Emerald Classic',       tagline: 'Original #32FF9A arcade green',       priceAst: 300,  primary: 0x32FF9A, trim: 0xD1FAE5, panel: 0x062B1E, thruster: 0xF7931A, glow: 0x32FF9A },
        { id: 5, category: 1, name: 'Golden Ace',            tagline: 'Prestige champion gold hull',         priceAst: 600,  primary: 0xFACC15, trim: 0xFEF9C3, panel: 0x3B2604, thruster: 0xFF6B35, glow: 0xFDE047 },
        { id: 6, category: 1, name: 'Rubber Duck Fighter',   tagline: 'Squeaky yellow hull & orange beak',   priceAst: 450,  theme: 'silly',   motif: 'duck',      primary: 0xFACC15, trim: 0xFF6B35, panel: 0xCA8A04, thruster: 0x00E5FF, glow: 0xFEF08A },
        { id: 7, category: 1, name: 'Disco Cruiser',         tagline: 'Mirror-ball silver & neon magenta',   priceAst: 750,  theme: 'silly',   motif: 'disco',     primary: 0xE2E8F0, trim: 0xEC4899, panel: 0x581C87, thruster: 0x00E5FF, glow: 0xF472B6 },
        { id: 8, category: 1, name: "Santa's Sleigh",        tagline: 'Red sleigh, gold runners & curled front',priceAst: 1200, theme: 'holiday', motif: 'santa',     primary: 0xDC2626, trim: 0xFFFFFF, panel: 0x14532D, thruster: 0xFACC15, glow: 0xFCA5A5 },
        { id: 9, category: 1, name: 'Candy Cane Interceptor',tagline: 'Peppermint stripes & frosty glow',    priceAst: 1800, theme: 'holiday', motif: 'candycane', primary: 0xFFFFFF, trim: 0xEF4444, panel: 0x166534, thruster: 0x00E5FF, glow: 0xF87171 },
      ],
      laser: [
        { id: 0,   category: 2, name: 'Default Cyan',    tagline: 'White-cyan bolt, warm trail',        priceAst: 0,    style: 'default',   outer: 0x00E5FF, core: 0xFFFFFF, trail: 0xFF6B35, trail2: 0xFF4D94 },
        { id: 101, category: 2, name: 'Ion Blue',        tagline: 'High-voltage Base-blue beam',        priceAst: 15,   style: 'ion',       outer: 0x0052FF, core: 0xE0F2FE, trail: 0x38BDF8, trail2: 0x0052FF },
        { id: 102, category: 2, name: 'Twin Red',        tagline: 'Dual parallel crimson bolts',        priceAst: 50,   style: 'twin',      outer: 0xFF3B5C, core: 0xFFFFFF, trail: 0xFF6B35, trail2: 0xFF3B5C },
        { id: 103, category: 2, name: 'Plasma Purple',   tagline: 'Charged magenta-violet lance',       priceAst: 120,  style: 'plasma',    outer: 0xA855F7, core: 0xFFFFFF, trail: 0xEC4899, trail2: 0xA855F7 },
        { id: 104, category: 2, name: 'Gold Tracer',     tagline: 'Blazing gold comet tracer',          priceAst: 350,  style: 'gold',      outer: 0xFACC15, core: 0xFFFFFF, trail: 0xFF6B35, trail2: 0xFDE047 },
        { id: 105, category: 2, name: 'Bubble Blaster',  tagline: 'Glossy cyan-pink soap bubble stream',priceAst: 400,  theme: 'silly',   style: 'bubble',    outer: 0x38BDF8, core: 0xFFFFFF, trail: 0xF472B6, trail2: 0x00E5FF },
        { id: 106, category: 2, name: 'Rainbow Confetti',tagline: 'Prism party bolt with neon sparks',  priceAst: 700,  theme: 'silly',   style: 'rainbow',   outer: 0xEC4899, core: 0xFFFFFF, trail: 0xFACC15, trail2: 0x00E5FF },
        { id: 107, category: 2, name: 'Candy Cane Beam', tagline: 'Red & white peppermint-striped bolt',priceAst: 900,  theme: 'holiday', style: 'candycane', outer: 0xEF4444, core: 0xFFFFFF, trail: 0x22C55E, trail2: 0xEF4444 },
        { id: 108, category: 2, name: 'Snowflake Lance', tagline: 'Frosty ice-cyan starlight bolt',     priceAst: 1500, theme: 'holiday', style: 'snowflake', outer: 0x7DD3FC, core: 0xFFFFFF, trail: 0x00E5FF, trail2: 0xE0F2FE },
      ],
      shield: [
        { id: 0,   category: 3, name: 'Default Halo',   tagline: 'Clean cyan energy ring',            priceAst: 0,    style: 'halo',      color: 0x00E5FF, accent: 0x7DD3FC },
        { id: 201, category: 3, name: 'Pulse Ring',     tagline: 'Concentric sonar energy ring',      priceAst: 20,   style: 'pulse',     color: 0x3B82F6, accent: 0x93C5FD },
        { id: 202, category: 3, name: 'Hex Grid',       tagline: 'Faceted hexagonal barrier',         priceAst: 80,   style: 'hex',       color: 0xA855F7, accent: 0xE9D5FF },
        { id: 203, category: 3, name: 'Flame Aura',     tagline: 'Solar orange & gold plasma',        priceAst: 250,  style: 'flame',     color: 0xFF6B35, accent: 0xFFD166 },
        { id: 204, category: 3, name: 'Soap Bubble',    tagline: 'Iridescent cyan & pink shimmer',    priceAst: 450,  theme: 'silly',   style: 'bubble',    color: 0x67E8F9, accent: 0xF472B6 },
        { id: 205, category: 3, name: 'Disco Strobe',   tagline: 'Cycling neon party mirror ring',    priceAst: 800,  theme: 'silly',   style: 'disco',     color: 0xEC4899, accent: 0xFACC15 },
        { id: 206, category: 3, name: 'Holly Wreath',   tagline: 'Evergreen ring with holly berries', priceAst: 1100, theme: 'holiday', style: 'holly',     color: 0x22C55E, accent: 0xEF4444 },
        { id: 207, category: 3, name: 'Snowglobe Aura', tagline: 'Frosty crystal dome & snow glints', priceAst: 1600, theme: 'holiday', style: 'snowglobe', color: 0xBAE6FD, accent: 0xFFFFFF },
      ],
      sound: [
        { id: 0,   category: 7, name: 'Default Blaster', tagline: 'Recorded arcade laser + hull impact', priceAst: 0,    theme: 'default',   color: 0x00E5FF, icon: '🔊' },
        { id: 301, category: 7, name: 'Pulse Blaster',   tagline: 'Real sci-fi pulse shot',              priceAst: 15,   theme: 'realistic', color: 0x38BDF8, icon: '⚡' },
        { id: 302, category: 7, name: 'Retro Laser',     tagline: 'Classic arcade zap',                  priceAst: 50,   theme: 'realistic', color: 0x0052FF, icon: '🎯' },
        { id: 303, category: 7, name: 'Plasma Cannon',   tagline: 'Heavy plasma blast',                  priceAst: 120,  theme: 'realistic', color: 0xA855F7, icon: '🔮' },
        { id: 304, category: 7, name: 'Starfighter',     tagline: 'Deep starfighter cannon',             priceAst: 220,  theme: 'realistic', color: 0x32FF9A, icon: '🛸' },
        { id: 305, category: 7, name: 'Hyperion Heavy',  tagline: 'Low, heavy energy cannon',            priceAst: 350,  theme: 'realistic', color: 0xFF6B35, icon: '💥' },
        { id: 306, category: 7, name: 'Rubber Duck',     tagline: 'Real rubber duck squeak',             priceAst: 400,  theme: 'silly',     color: 0xFACC15, icon: '🦆' },
        { id: 307, category: 7, name: 'Cartoon Boing',   tagline: 'Real spring boing',                   priceAst: 550,  theme: 'silly',     color: 0xF472B6, icon: '🎪' },
        { id: 308, category: 7, name: 'Kazoo',           tagline: 'Real kazoo toot',                     priceAst: 700,  theme: 'silly',     color: 0xFB923C, icon: '🎺' },
        { id: 309, category: 7, name: 'Cat Meow',        tagline: 'Real cat meow',                       priceAst: 850,  theme: 'silly',     color: 0xC084FC, icon: '🐱' },
        { id: 310, category: 7, name: 'Slide Whistle',   tagline: 'Real slide whistle',                  priceAst: 1000, theme: 'silly',     color: 0xEC4899, icon: '🎵' },
        { id: 311, category: 7, name: 'Sleigh Bells',    tagline: 'Real sleigh bells',                   priceAst: 750,  theme: 'holiday',   color: 0xEF4444, icon: '🔔' },
        { id: 312, category: 7, name: 'Snowball Throw',  tagline: 'Real snowball hit',                   priceAst: 1100, theme: 'holiday',   color: 0x7DD3FC, icon: '❄️' },
        { id: 313, category: 7, name: 'Jingle Bells',    tagline: 'Real jingle bells',                   priceAst: 1500, theme: 'holiday',   color: 0x22C55E, icon: '🎄' },
        { id: 314, category: 7, name: 'Santa Ho-Ho-Ho',  tagline: 'Real Santa ho-ho-ho voice',           priceAst: 2000, theme: 'holiday',   color: 0xDC2626, icon: '🎅' },
        { id: 315, category: 7, name: 'Christmas Bells', tagline: 'Real church Christmas bells',         priceAst: 1300, theme: 'holiday',   color: 0xFACC15, icon: '✨' },
      ],
      boom: [
        { id: 0,   category: 9, name: 'Default Boom',        tagline: 'Recorded crunchy explosion',      priceAst: 0,    theme: 'default',   color: 0x00E5FF, icon: '💥' },
        { id: 501, category: 9, name: 'Rock Blast',          tagline: 'Crunchy rock explosion',          priceAst: 25,   theme: 'realistic', color: 0x8A7560, icon: '🪨' },
        { id: 502, category: 9, name: 'Pickaxe Crack',       tagline: 'Sharp stone crack',               priceAst: 60,   theme: 'realistic', color: 0xA8A29E, icon: '⛏️' },
        { id: 503, category: 9, name: 'Meteor Impact',       tagline: 'Heavy rock impact',               priceAst: 140,  theme: 'realistic', color: 0xFF6B35, icon: '☄️' },
        { id: 504, category: 9, name: 'Deep Boom',           tagline: 'Low, punchy blast',               priceAst: 240,  theme: 'realistic', color: 0x38BDF8, icon: '💣' },
        { id: 505, category: 9, name: 'Thunderous Blast',    tagline: 'Long, deep explosion',            priceAst: 350,  theme: 'realistic', color: 0xA855F7, icon: '🌩️' },
        { id: 506, category: 9, name: 'Duck Squeak Burst',   tagline: 'Real rubber duck squeak',         priceAst: 400,  theme: 'silly',     color: 0xFACC15, icon: '🦆' },
        { id: 507, category: 9, name: 'Balloon Pop',         tagline: 'Real balloon pop',                priceAst: 550,  theme: 'silly',     color: 0xF472B6, icon: '🎈' },
        { id: 508, category: 9, name: 'Cartoon Splat',       tagline: 'Real splat',                      priceAst: 700,  theme: 'silly',     color: 0x32FF9A, icon: '💫' },
        { id: 509, category: 9, name: 'Whoopee Cushion',     tagline: 'Real whoopee cushion',            priceAst: 850,  theme: 'silly',     color: 0xFB923C, icon: '😜' },
        { id: 510, category: 9, name: 'Dog Woof-Woof',       tagline: 'Real dog barks',                  priceAst: 1000, theme: 'silly',     color: 0xC084FC, icon: '🐶' },
        { id: 511, category: 9, name: 'Sleigh Bell Burst',   tagline: 'Real sleigh bells shaking',       priceAst: 750,  theme: 'holiday',   color: 0xEF4444, icon: '🔔' },
        { id: 512, category: 9, name: 'Snow Crunch',         tagline: 'Real snow impact crunch',         priceAst: 1100, theme: 'holiday',   color: 0xBAE6FD, icon: '❄️' },
        { id: 513, category: 9, name: 'Ice Shatter',         tagline: 'Real glass & ice shatter',        priceAst: 1400, theme: 'holiday',   color: 0x7DD3FC, icon: '🧊' },
        { id: 514, category: 9, name: 'Nutcracker Crunch',   tagline: 'Real nutshell cracking',          priceAst: 1700, theme: 'holiday',   color: 0xB46931, icon: '🥜' },
        { id: 515, category: 9, name: 'Santa Ho Ho Ho',      tagline: 'Real Santa "Ho Ho Ho!" voice',    priceAst: 2000, theme: 'holiday',   color: 0xDC2626, icon: '🎅' },
      ],
      asteroid: [
        { id: 0,   category: 8, name: 'Default Rocky',    tagline: 'Faceted space rocks with glowing ore', priceAst: 0,    style: 'rock',     texPrefix: 'ast-',          shatter: [0xFFFFFF, 0x00E5FF, 0xFF6B35, 0x8A7560] },
        { id: 405, category: 8, name: 'Ice Comets',       tagline: 'Pale blue ice with a frosty tail',     priceAst: 50,   theme: 'realistic', style: 'ice',     texPrefix: 'ast-ice-',      shatter: [0xE0F2FE, 0x7DD3FC, 0xFFFFFF, 0x00E5FF] },
        { id: 406, category: 8, name: 'Molten Lava Rocks',tagline: 'Dark crust split by glowing lava',     priceAst: 120,  theme: 'realistic', style: 'lava',    texPrefix: 'ast-lava-',     shatter: [0xFF6B35, 0xFACC15, 0xDC2626, 0x3B1A10] },
        { id: 407, category: 8, name: 'Iron Meteors',     tagline: 'Brushed metal with rusted pits',       priceAst: 220,  theme: 'realistic', style: 'iron',    texPrefix: 'ast-iron-',     shatter: [0xCBD5E1, 0x94A3B8, 0xFF6B35, 0x00E5FF] },
        { id: 408, category: 8, name: 'Crystal Geodes',   tagline: 'Rocky shell with cyan crystal core',   priceAst: 350,  theme: 'realistic', style: 'geode',   texPrefix: 'ast-geode-',    shatter: [0x00E5FF, 0xA5F3FC, 0xA855F7, 0xFFFFFF] },
        { id: 401, category: 8, name: 'Rubber Ducks',     tagline: 'Floating bath ducks, bubbly shatter',  priceAst: 500,  theme: 'silly',   style: 'duck',     texPrefix: 'ast-duck-',     shatter: [0xFACC15, 0xFEF08A, 0xFF6B35, 0x00E5FF] },
        { id: 409, category: 8, name: 'Frosted Donuts',   tagline: 'Pink sprinkle donuts',                 priceAst: 650,  theme: 'silly',   style: 'donut',    texPrefix: 'ast-donut-',    shatter: [0xF9A8D4, 0xFACC15, 0x00E5FF, 0xFFFFFF] },
        { id: 410, category: 8, name: 'Smiley Faces',     tagline: 'Big yellow grinning faces',            priceAst: 800,  theme: 'silly',   style: 'smiley',   texPrefix: 'ast-smiley-',   shatter: [0xFACC15, 0xFEF08A, 0x00E5FF, 0xFFFFFF] },
        { id: 402, category: 8, name: 'Disco Balls',      tagline: 'Mirror balls with glitter shatter',    priceAst: 900,  theme: 'silly',   style: 'disco',    texPrefix: 'ast-disco-',    shatter: [0xFFFFFF, 0xEC4899, 0x00E5FF, 0xFACC15] },
        { id: 411, category: 8, name: 'Pizza Slices',     tagline: 'Cheesy pepperoni slices',              priceAst: 1000, theme: 'silly',   style: 'pizza',    texPrefix: 'ast-pizza-',    shatter: [0xFACC15, 0xEF4444, 0xF5CBA7, 0xFFFFFF] },
        { id: 412, category: 8, name: 'Christmas Ornaments', tagline: 'Shiny baubles with gold caps',      priceAst: 900,  theme: 'holiday', style: 'ornament', texPrefix: 'ast-ornament-', shatter: [0xEF4444, 0xFACC15, 0xFFFFFF, 0x22C55E] },
        { id: 403, category: 8, name: 'Gingerbread Men',  tagline: 'Iced cookies with sugar shatter',      priceAst: 1200, theme: 'holiday', style: 'ginger',   texPrefix: 'ast-ginger-',   shatter: [0xF5CBA7, 0xFFFFFF, 0xEF4444, 0x22C55E] },
        { id: 413, category: 8, name: 'Wrapped Presents', tagline: 'Gift boxes with ribbon bows',          priceAst: 1500, theme: 'holiday', style: 'present',  texPrefix: 'ast-present-',  shatter: [0xEF4444, 0xFACC15, 0x22C55E, 0xFFFFFF] },
        { id: 404, category: 8, name: 'Snowmen',          tagline: 'Frosty snowmen, snowflake shatter',    priceAst: 1800, theme: 'holiday', style: 'snowman',  texPrefix: 'ast-snowman-',  shatter: [0xFFFFFF, 0xBAE6FD, 0x00E5FF, 0xFF6B35] },
        { id: 414, category: 8, name: 'Christmas Trees',  tagline: 'Snowy pines with star toppers',        priceAst: 2000, theme: 'holiday', style: 'tree',     texPrefix: 'ast-tree-',     shatter: [0x22C55E, 0x86EFAC, 0xFACC15, 0xFFFFFF] },
      ],
    };

    const COSMETIC_EQUIP_KEY = 'ast:cosmetics:equipped';
    function loadEquipped() {
      try {
        const j = JSON.parse(localStorage.getItem(COSMETIC_EQUIP_KEY) || '{}');
        return {
          ship: Number(j.ship) || 0,
          laser: Number(j.laser) || 0,
          shield: Number(j.shield) || 0,
          sound: Number(j.sound) || 0,
          boom: Number(j.boom) || 0,
          asteroid: Number(j.asteroid) || 0,
        };
      } catch (e) { return { ship: 0, laser: 0, shield: 0, sound: 0, boom: 0, asteroid: 0 }; }
    }
    let equippedCosmetics = loadEquipped();
    if (typeof window !== 'undefined' && window.AstAudio?.setSoundPack) {
      window.AstAudio.setSoundPack(equippedCosmetics.sound);
      if (window.AstAudio.setExplosionPack) window.AstAudio.setExplosionPack(equippedCosmetics.boom);
    }
    function saveEquipped() {
      try { localStorage.setItem(COSMETIC_EQUIP_KEY, JSON.stringify(equippedCosmetics)); } catch (e) {}
    }
    function activeShipSkin() {
      return COSMETIC_CATALOG.ship.find(s => s.id === equippedCosmetics.ship) || COSMETIC_CATALOG.ship[0];
    }
    function activeLaserStyle() {
      return COSMETIC_CATALOG.laser.find(s => s.id === equippedCosmetics.laser) || COSMETIC_CATALOG.laser[0];
    }
    function activeShieldLook() {
      return COSMETIC_CATALOG.shield.find(s => s.id === equippedCosmetics.shield) || COSMETIC_CATALOG.shield[0];
    }
    function activeSoundPack() {
      return COSMETIC_CATALOG.sound.find(s => s.id === equippedCosmetics.sound) || COSMETIC_CATALOG.sound[0];
    }
    function activeAsteroidSkin() {
      return COSMETIC_CATALOG.asteroid.find(s => s.id === equippedCosmetics.asteroid) || COSMETIC_CATALOG.asteroid[0];
    }

    function drawShipGraphic(g, state) {
      if (!g) return;
      g.clear();
      const s = 1;
      const sk = activeShipSkin();
      const damaged = state === 'damaged';
      const primary = sk.primary;
      const trim = damaged ? 0xFF6B35 : sk.trim;

      // Santa's Sleigh (ship id 8): drawn as a real sleigh seen from above (runners, curled front, red body,
      // gold trim, gift sack). Visual only: same physics body (36x48) and gameplay as every other ship.
      if (sk.motif === 'santa') {
        const gold = damaged ? 0xFF6B35 : 0xFACC15;
        // Rear thruster glow (same placement as the fighter's thrusters)
        g.fillStyle(0xFACC15, 0.9);
        g.fillTriangle(-9 * s, 24 * s, -3 * s, 24 * s, -6 * s, 32 * s);
        g.fillTriangle(3 * s, 24 * s, 9 * s, 24 * s, 6 * s, 32 * s);
        // Runners: two gold rails with curled-up fronts
        g.lineStyle(2.6, gold, 1);
        [-18, 18].forEach((rx) => {
          g.beginPath();
          g.moveTo(rx * s, 27 * s);
          g.lineTo(rx * s, -20 * s);
          g.arc((rx < 0 ? rx + 5 : rx - 5) * s, -20 * s, 5 * s, rx < 0 ? Math.PI : 0, rx < 0 ? Math.PI * 1.85 : -Math.PI * 0.85, rx < 0);
          g.strokePath();
          // runner struts
          g.lineStyle(1.6, gold, 0.9);
          g.beginPath(); g.moveTo(rx * s, -8 * s); g.lineTo((rx < 0 ? rx + 5 : rx - 5) * s, -8 * s); g.strokePath();
          g.beginPath(); g.moveTo(rx * s, 16 * s); g.lineTo((rx < 0 ? rx + 5 : rx - 5) * s, 16 * s); g.strokePath();
          g.lineStyle(2.6, gold, 1);
        });
        // Sleigh body: red tub, rounded back, curled front lip at the top
        g.fillStyle(0xDC2626, 1);
        g.lineStyle(2.2, gold, 1);
        g.beginPath();
        g.moveTo(-13 * s, 24 * s);
        g.lineTo(-13 * s, -18 * s);
        g.arc(0, -18 * s, 13 * s, Math.PI, Math.PI * 2, false);
        g.lineTo(13 * s, 24 * s);
        g.arc(0, 24 * s, 13 * s, 0, Math.PI, false);
        g.closePath();
        g.fillPath();
        g.strokePath();
        // Curled front scroll
        g.lineStyle(2.4, gold, 1);
        g.beginPath(); g.arc(0, -27 * s, 5 * s, Math.PI * 0.15, Math.PI * 1.6, false); g.strokePath();
        // Gold trim stripes on the body
        g.lineStyle(1.6, gold, 0.95);
        g.beginPath(); g.moveTo(-11 * s, -12 * s); g.lineTo(11 * s, -12 * s); g.strokePath();
        g.beginPath(); g.moveTo(-12 * s, 21 * s); g.lineTo(12 * s, 21 * s); g.strokePath();
        // Gift sack in the back (white fur top, green sack)
        g.fillStyle(0x166534, 1);
        g.fillEllipse(0, 12 * s, 17 * s, 13 * s);
        g.fillStyle(0xFFFFFF, 0.95);
        g.fillEllipse(0, 7 * s, 17 * s, 5 * s);
        g.fillStyle(0xEF4444, 1); g.fillCircle(-4 * s, 13 * s, 2.6 * s);
        g.fillStyle(0xFACC15, 1); g.fillCircle(3 * s, 15 * s, 2.4 * s);
        g.fillStyle(0x00E5FF, 1); g.fillCircle(0, 10 * s, 2 * s);
        // Seat with Santa's red hat seen from above
        g.fillStyle(0x7F1D1D, 1);
        g.fillRoundedRect(-9 * s, -9 * s, 18 * s, 11 * s, 3 * s);
        g.fillStyle(0xDC2626, 1);
        g.fillCircle(0, -4 * s, 5.5 * s);
        g.fillStyle(0xFFFFFF, 1);
        g.fillCircle(0, -4 * s, 2 * s);
        g._shipState = state || 'normal';
        return;
      }

      // Outer angular fighter silhouette (identical geometry & hitbox across all skins)
      g.fillStyle(primary, 1);
      g.lineStyle(2.5, trim, 0.96);
      g.beginPath();
      g.moveTo(0, -32 * s);
      g.lineTo(10 * s, -8 * s);
      g.lineTo(26 * s, 16 * s);
      g.lineTo(16 * s, 24 * s);
      g.lineTo(8 * s, 19 * s);
      g.lineTo(0, 23 * s);
      g.lineTo(-8 * s, 19 * s);
      g.lineTo(-16 * s, 24 * s);
      g.lineTo(-26 * s, 16 * s);
      g.lineTo(-10 * s, -8 * s);
      g.closePath();
      g.fillPath();
      g.strokePath();

      // Inner dark wing panels
      g.fillStyle(sk.panel, 0.88);
      g.fillTriangle(5 * s, -2 * s, 20 * s, 15 * s, 9 * s, 16 * s);
      g.fillTriangle(-5 * s, -2 * s, -20 * s, 15 * s, -9 * s, 16 * s);

      // Optional themed motif accents (inside the same fighter silhouette)
      if (sk.motif === 'candycane') {
        g.fillStyle(0xEF4444, 0.9);
        g.fillRect(-13 * s, 2 * s, 26 * s, 4 * s);
        g.fillRect(-18 * s, 11 * s, 36 * s, 4 * s);
      } else if (sk.motif === 'santa') {
        g.fillStyle(0xFACC15, 0.95);
        g.fillRect(-18 * s, 18 * s, 36 * s, 3 * s);
      } else if (sk.motif === 'disco') {
        g.fillStyle(0x00E5FF, 0.85); g.fillRect(-10 * s, 3 * s, 5 * s, 5 * s);
        g.fillStyle(0xEC4899, 0.85); g.fillRect(5 * s, 3 * s, 5 * s, 5 * s);
        g.fillStyle(0xFACC15, 0.85); g.fillRect(-2.5 * s, 11 * s, 5 * s, 5 * s);
      } else if (sk.motif === 'duck') {
        g.fillStyle(0xFF6B35, 0.98);
        g.fillTriangle(0, -32 * s, 6 * s, -19 * s, -6 * s, -19 * s);
      }

      // Cockpit canopy
      g.fillStyle(0xFFFFFF, 0.96);
      g.fillEllipse(0, -10 * s, 8 * s, 14 * s);
      g.fillStyle(sk.glow, 0.48);
      g.fillEllipse(0, -8 * s, 4.5 * s, 8 * s);

      // Twin directional thruster nozzles
      g.fillStyle(sk.thruster, 0.96);
      g.fillTriangle(-11 * s, 21 * s, -4 * s, 21 * s, -7.5 * s, 32 * s);
      g.fillTriangle(4 * s, 21 * s, 11 * s, 21 * s, 7.5 * s, 32 * s);
      g.fillStyle(0xFFFFFF, 0.9);
      g.fillTriangle(-9 * s, 21 * s, -6 * s, 21 * s, -7.5 * s, 27 * s);
      g.fillTriangle(6 * s, 21 * s, 9 * s, 21 * s, 7.5 * s, 27 * s);

      g._shipState = state || 'normal';
    }

    // Visual-only hit pause (35–45 ms) via Arcade physics world pause; never alters spawnTimer/shootTimer/scoring.
    function triggerHitPause(scene, ms) {
      if (!scene || REDUCED_MOTION || !gameplayActive || gameEnded) return;
      const now = performance.now();
      if (scene._hitPauseUntil && now < scene._hitPauseUntil + 120) return; // debounce rapid multi-hits
      scene._hitPauseUntil = now + ms;
      try {
        scene.physics.world.pause();
        setTimeout(() => {
          try { if (scene.physics && scene.physics.world) scene.physics.world.resume(); } catch (e) {}
        }, ms);
      } catch (e) {}
    }

    class GameScene extends Phaser.Scene {
      constructor() { super({ key: 'GameScene' }); }

      preload() { console.log('Preload complete – procedural only'); }

      create() {
        const width = this.scale.width;
        const height = this.scale.height;
        baseScale = computeBaseScale(width, height);

        // Deep navy-to-purple nebula backdrop
        this.bgRect = this.add.rectangle(0, 0, width, height, 0x0a0e27).setOrigin(0);
        buildNebulaTexture(this);
        this.bgNebula = this.add.image(0, 0, 'bg-nebula').setOrigin(0).setDepth(-0.9).setDisplaySize(width, height);
        buildAsteroidTextures(this);

        stars = [];
        buildStars(this);

        // === RETRO-ARCADE CYAN FIGHTER SHIP ===
        ship = this.add.graphics({ x: width / 2, y: height * 0.82 });
        drawShipGraphic(ship, 'normal');

        this.physics.add.existing(ship);
        ship.body.setCollideWorldBounds(false); // v5.6: x is clamped in code (bounds+offset body stopped it ~12px short of the right edge)
        ship.body.setAllowGravity(false);
        ship.body.immovable = true;
        ship.setDepth(10);
        this.add.existing(ship);
        // thruster glow & shield aura drawn cleanly around the ship
        this.thruster = this.add.graphics().setDepth(4);
        this.shieldRing = this.add.graphics().setDepth(11);
        this._fxParts = [];
        this._prevShipX = width / 2;
        this._tutActive = false;
        this._tutTarget = null;
        this._tutLasers = [];
        this._tutMoved = 0;
        placeShip(this, false);

        // Safe pre-game practice hook for the first-run onboarding tutorial (never touches score, shields, or contract state)
        const sceneRef = this;
        window.__astTutorial = {
          start() {
            if (gameplayActive) return false;
            sceneRef._tutActive = true;
            sceneRef._tutMoved = 0;
            this.clearTarget();
            return true;
          },
          stop() {
            sceneRef._tutActive = false;
            this.clearTarget();
          },
          spawnTarget() {
            if (gameplayActive) return;
            this.clearTarget();
            const k = baseScale;
            const tx = Phaser.Math.Clamp(ship.x, sceneRef.scale.width * 0.28, sceneRef.scale.width * 0.72);
            const ty = Math.max(64 * k, sceneRef.scale.height * 0.28);
            const sp = sceneRef.add.sprite(tx, ty, 'ast-0').setScale(0.52 * k).setDepth(8);
            sp._baseY = ty;
            sp._phase = 0;
            sceneRef._tutTarget = sp;
          },
          firePractice() {
            if (gameplayActive || !sceneRef._tutActive || !ship) return;
            const k = baseScale;
            const hw = LASER_HALF_W * k;
            const lz = sceneRef.add.graphics({ x: ship.x - hw, y: ship.y - 34 * k }).setDepth(9);
            lz.fillStyle(0xFF6B35, 0.85); lz.fillRect(hw - 1.5 * k, 14 * k, 3 * k, 14 * k);
            lz.fillStyle(0x00E5FF, 0.95); lz.fillRect(0, 0, hw * 2, 22 * k);
            lz.fillStyle(0xFFFFFF, 1);    lz.fillRect(hw - 1 * k, 1 * k, 2 * k, 16 * k);
            lz._cx = ship.x;
            sceneRef._tutLasers.push(lz);
            window.AstAudio?.laser();
          },
          clearTarget() {
            if (sceneRef._tutTarget) { sceneRef._tutTarget.destroy(); sceneRef._tutTarget = null; }
            if (sceneRef._tutLasers) { sceneRef._tutLasers.forEach(l => l.destroy()); sceneRef._tutLasers = []; }
          }
        };

        asteroids = this.physics.add.group();
        lazerGroup = this.physics.add.group();

        this.physics.add.overlap(ship, asteroids, this.hitShip, null, this);
        this.physics.add.overlap(lazerGroup, asteroids, this.destroyAsteroid, null, this);

        keys = this.input.keyboard.createCursorKeys();
        spaceKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);

        // Touch controls
        // v5.5: RELATIVE drag. Absolute (ship.x = finger.x) made the ship jump to wherever a new touch began –
        // re-touching near the middle snapped it back toward the center.
        this._drag = null;
        this.input.on('pointerdown', (pointer) => { this._drag = { id: pointer.id, px: pointer.x, sx: ship.x }; });
        const endDrag = (pointer) => {
          if (this._drag && this._drag.id === pointer.id) {
            this._drag = null;
            if (gameplayActive) Tilt.settle(250); // ship stays where the finger left it; current angle becomes level
          }
        };
        this.input.on('pointerup', endDrag); this.input.on('pointerupoutside', endDrag);
        this.input.on('pointermove', (pointer) => {
          if ((!gameplayActive && !this._tutActive) || !pointer.isDown) return;
          if (!this._drag || this._drag.id !== pointer.id) this._drag = { id: pointer.id, px: pointer.x, sx: ship.x };
          const half = shipHalfWidth(this);
          const prevX = ship.x;
          ship.x = Phaser.Math.Clamp(this._drag.sx + (pointer.x - this._drag.px), half, this.scale.width - half);
          if (ship.body) ship.body.reset(ship.x, ship.y);
          if (this._tutActive && !gameplayActive) {
            this._tutMoved += Math.abs(ship.x - prevX);
            if (this._tutMoved > 38) window.dispatchEvent(new CustomEvent('ast:tut-moved'));
          }
        });
      }

      update() {
        const width = this.scale.width;
        const height = this.scale.height;
        const dt = this.game.loop.delta;

        // Pre-game interactive tutorial mode (visual only; zero effect on score/timers/contracts)
        if (!gameplayActive) {
          if (this._tutActive) {
            const k = baseScale;
            fxStep(this, dt);
            stars.forEach(star => {
              star.y += (REDUCED_MOTION ? star.speedY * 0.25 : star.speedY * 0.55);
              if (star.y > height + 4) { star.y = -Math.random() * 20; star.x = Math.random() * width; }
            });
            const moveSpeed = 5 / baseScale;
            const prevX = ship.x;
            if (keys.left.isDown) ship.x -= moveSpeed;
            else if (keys.right.isDown) ship.x += moveSpeed;
            ship.x = Phaser.Math.Clamp(ship.x, shipHalfWidth(this), width - shipHalfWidth(this));
            if (Math.abs(ship.x - prevX) > 0.5) {
              this._tutMoved += Math.abs(ship.x - prevX);
              if (this._tutMoved > 38) window.dispatchEvent(new CustomEvent('ast:tut-moved'));
            }
            if (Phaser.Input.Keyboard.JustDown(spaceKey)) window.__astTutorial?.firePractice();
            if (this._tutTarget) {
              this._tutTarget.rotation += 0.025;
              this._tutTarget._phase += dt * 0.003;
              this._tutTarget.y = this._tutTarget._baseY + Math.sin(this._tutTarget._phase) * 6 * k;
            }
            for (let i = this._tutLasers.length - 1; i >= 0; i--) {
              const lz = this._tutLasers[i];
              lz.y -= 520 * k * (Math.min(dt, 50) / 1000);
              if (this._tutTarget && Math.abs(lz._cx - this._tutTarget.x) < 34 * k && Math.abs(lz.y - this._tutTarget.y) < 32 * k) {
                const tx = this._tutTarget.x, ty = this._tutTarget.y;
                this._tutTarget.destroy(); this._tutTarget = null;
                lz.destroy(); this._tutLasers.splice(i, 1);
                fxBurst(this, tx, ty, [0xFFFFFF, 0x00E5FF, 0xFF6B35, 0x8A7560], 14, 150);
                window.AstAudio?.explosion();
                window.AstAudio?.haptic(15);
                window.dispatchEvent(new CustomEvent('ast:tut-shot'));
                continue;
              }
              if (lz.y < -30) { lz.destroy(); this._tutLasers.splice(i, 1); }
            }
            if (this.thruster && ship) {
              const tg = this.thruster;
              tg.clear();
              const flick = REDUCED_MOTION ? 1 : 0.85 + Math.random() * 0.3;
              tg.fillStyle(0xFF6B35, 0.22); tg.fillEllipse(ship.x, ship.y + 32 * k, 20 * k, 24 * k * flick);
              tg.fillStyle(0x00E5FF, 0.2);  tg.fillEllipse(ship.x, ship.y + 28 * k, 12 * k, 14 * k * flick);
            }
          }
          return;
        }

        const dx = ship ? (ship.x - (this._prevShipX ?? ship.x)) : 0;
        if (ship) this._prevShipX = ship.x;

        if (this.thruster) {
          const tg = this.thruster, k = baseScale, sk = activeShipSkin();
          tg.clear();
          if (ship && ship.visible !== false) {
            const flick = REDUCED_MOTION ? 1 : 0.8 + Math.random() * 0.4;
            const boost = Math.abs(dx) > 1.2 ? 1.32 : 1.05;
            const lean = Phaser.Math.Clamp(-dx * 0.8, -6 * k, 6 * k);
            tg.fillStyle(sk.thruster, 0.25); tg.fillEllipse(ship.x + lean, ship.y + 33 * k, 22 * k, 28 * k * flick * boost);
            tg.fillStyle(sk.glow, 0.24);     tg.fillEllipse(ship.x + lean * 0.5, ship.y + 28 * k, 12 * k, 16 * k * flick * boost);
            if (!REDUCED_MOTION && Math.abs(dx) > 1.6 && Math.random() < 0.45) {
              fxBurst(this, ship.x + lean, ship.y + 30 * k, [sk.thruster, sk.glow], 1, 55);
            }
          }
        }
        if (this.shieldRing) {
          const sg = this.shieldRing, k = baseScale, sh = activeShieldLook();
          sg.clear();
          if (ship && ship.visible !== false && shields > 0) {
            const t = this.time.now;
            const warn = shields === 1;
            // Visual only: brighter, thicker rings so each look reads on phones. Radius stays ~34*k.
            const pulse = REDUCED_MOTION ? 1 : (warn ? 0.72 + 0.28 * Math.sin(t * 0.014) : 0.9 + 0.1 * Math.sin(t * 0.008));
            // Last shield: a red-orange warning that overrides every style's own color.
            const col = warn ? 0xFF3B1F : sh.color;
            const acc = warn ? 0xFFB347 : sh.accent;
            const alpha = (warn ? 0.95 : 0.85) * pulse;
            const cx = ship.x, cy = ship.y - 2 * k, rad = 34 * k;
            // soft glow under the crisp line keeps it readable against the nebula
            sg.lineStyle(7 * k, col, 0.16 * pulse); sg.strokeCircle(cx, cy, rad);
            if (sh.style === 'pulse') {
              sg.lineStyle(3 * k, col, alpha); sg.strokeCircle(cx, cy, rad);
              const ph = (t * 0.0012) % 1;
              const r2 = REDUCED_MOTION ? rad * 1.14 : rad * (0.96 + 0.2 * ph);
              const fade = REDUCED_MOTION ? 0.7 : 0.85 * (1 - ph) + 0.15;
              sg.lineStyle(2.2 * k, acc, Math.min(1, alpha * fade)); sg.strokeCircle(cx, cy, r2);
            } else if (sh.style === 'hex') {
              const drawHex = (r, lw, c, a, rot) => {
                sg.lineStyle(lw, c, a);
                sg.beginPath();
                for (let i = 0; i < 6; i++) {
                  const ang = rot + (Math.PI / 3) * i;
                  const px = cx + Math.cos(ang) * r, py = cy + Math.sin(ang) * r;
                  if (i === 0) sg.moveTo(px, py); else sg.lineTo(px, py);
                }
                sg.closePath(); sg.strokePath();
              };
              const rot = REDUCED_MOTION ? 0 : (t * 0.0005);
              drawHex(rad * 1.06, 3.2 * k, col, alpha, rot);
              drawHex(rad * 0.86, 1.8 * k, acc, Math.min(1, alpha * 0.8), -rot);
            } else if (sh.style === 'flame') {
              const flick = REDUCED_MOTION ? 1 : 0.92 + Math.random() * 0.16;
              sg.lineStyle(3.8 * k, col, alpha); sg.strokeCircle(cx, cy, rad * flick);
              sg.lineStyle(2.2 * k, acc, Math.min(1, alpha * 0.95)); sg.strokeCircle(cx, cy, rad * 0.88 * flick);
              if (!REDUCED_MOTION) {
                for (let i = 0; i < 8; i++) {
                  const a = (Math.PI / 4) * i + t * 0.001;
                  const len = (4 + 4 * Math.random()) * k;
                  sg.lineStyle(2 * k, i % 2 ? acc : col, alpha * 0.8);
                  sg.beginPath();
                  sg.moveTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
                  sg.lineTo(cx + Math.cos(a) * (rad + len), cy + Math.sin(a) * (rad + len));
                  sg.strokePath();
                }
              }
            } else if (sh.style === 'bubble') {
              sg.fillStyle(col, 0.14 * pulse); sg.fillCircle(cx, cy, rad);
              sg.lineStyle(3.2 * k, col, alpha); sg.strokeCircle(cx, cy, rad);
              sg.lineStyle(1.8 * k, acc, Math.min(1, alpha * 0.85)); sg.strokeCircle(cx, cy, rad * 0.92);
              sg.fillStyle(0xFFFFFF, 0.85); sg.fillEllipse(cx - rad * 0.36, cy - rad * 0.38, 7 * k, 4 * k);
            } else if (sh.style === 'disco') {
              const palette = warn ? [0xFF3B1F, 0xFFB347] : [0xEC4899, 0x00E5FF, 0xFACC15, 0xA855F7];
              const c1 = palette[Math.floor(t / 180) % palette.length];
              const c2 = palette[(Math.floor(t / 180) + 1) % palette.length];
              sg.lineStyle(3.4 * k, c1, alpha); sg.strokeCircle(cx, cy, rad);
              const rot = REDUCED_MOTION ? 0 : t * 0.002;
              for (let i = 0; i < 8; i++) {
                const a = rot + (Math.PI / 4) * i;
                sg.fillStyle(i % 2 ? c2 : 0xFFFFFF, alpha);
                sg.fillRect(cx + Math.cos(a) * rad - 2.2 * k, cy + Math.sin(a) * rad - 2.2 * k, 4.4 * k, 4.4 * k);
              }
            } else if (sh.style === 'holly') {
              sg.lineStyle(3.8 * k, col, alpha); sg.strokeCircle(cx, cy, rad);
              sg.lineStyle(1.8 * k, warn ? 0xFFB347 : 0xFACC15, alpha * 0.85); sg.strokeCircle(cx, cy, rad * 0.9);
              for (let i = 0; i < 6; i++) {
                const a = (Math.PI / 3) * i + (REDUCED_MOTION ? 0 : t * 0.0006);
                sg.fillStyle(acc, alpha);
                sg.fillCircle(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 3.2 * k);
              }
            } else if (sh.style === 'snowglobe') {
              sg.fillStyle(col, 0.14 * pulse); sg.fillCircle(cx, cy, rad);
              sg.lineStyle(3.2 * k, col, alpha); sg.strokeCircle(cx, cy, rad);
              for (let i = 0; i < 8; i++) {
                const a = (Math.PI / 4) * i + (REDUCED_MOTION ? 0 : t * 0.0012);
                const rr = rad * (0.78 + (i % 2) * 0.18);
                sg.fillStyle(acc, alpha);
                sg.fillCircle(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.2 * k);
              }
            } else {
              sg.lineStyle(3.2 * k, col, alpha); sg.strokeCircle(cx, cy, rad);
              sg.lineStyle(1.4 * k, acc, Math.min(1, alpha * 0.7)); sg.strokeCircle(cx, cy, rad * 0.9);
            }
            // Absorb flash: a short burst in the style's color right after a shield takes a hit.
            const age = t - shieldAbsorbAt;
            if (shieldAbsorbAt > 0 && age >= 0 && age < 320) {
              const p = age / 320;
              const fc = warn ? 0xFF3B1F : sh.color;
              if (REDUCED_MOTION) {
                sg.lineStyle(4 * k, fc, 0.8 * (1 - p)); sg.strokeCircle(cx, cy, rad);
              } else {
                sg.lineStyle((5 - 3 * p) * k, fc, 0.95 * (1 - p)); sg.strokeCircle(cx, cy, rad * (1 + 0.45 * p));
                sg.lineStyle(2 * k, 0xFFFFFF, 0.7 * (1 - p)); sg.strokeCircle(cx, cy, rad * (1 + 0.2 * p));
              }
            }
          }
        }
        fxStep(this, dt);
        stars.forEach(star => {
          star.y += REDUCED_MOTION ? star.speedY * 0.35 : star.speedY;
          if (star.y > height + 4) { star.y = -Math.random() * 20; star.x = Math.random() * width; }
        });

        const moveSpeed = 5 / baseScale;
        if (keys.left.isDown) ship.x -= moveSpeed;
        else if (keys.right.isDown) ship.x += moveSpeed;
        else if (!this._drag) ship.x += Tilt.step(moveSpeed); // tilt steering; a finger on the screen always wins

        ship.x = Phaser.Math.Clamp(ship.x, shipHalfWidth(this), width - shipHalfWidth(this));
        if (ship.body) ship.body.reset(ship.x, ship.y);

        if (spaceKey.isDown && canShoot) {
          this.shootLaser();
          canShoot = false;
          this.time.delayedCall(250, () => { canShoot = true; });
        }

        asteroids.getChildren().forEach(asteroid => {
          // v5.6: removed setPosition(body.x, body.y) – it copied the hit-box corner onto the sprite every frame
          asteroid.rotation += (asteroid._rotSpeed || 0.04);
        });

        lazerGroup.getChildren().forEach(laser => {
          laser.setPosition(laser.body.x, laser.body.y);
          if (laser.y < 0) laser.destroy();
        });

        asteroids.getChildren().forEach(asteroid => {
          if (asteroid.body.y > height + 40 * baseScale) {
            asteroid.destroy();
            misses++;
            updateScoreDisplay();
            if (misses >= MISSES_ALLOWED && !gameEnded) this.gameOver();
          }
        });
      }

      // v5.6: lasers/asteroids are scaled ONCE (they were drawn at k AND setScale(k) → k², and their hit boxes
      // hung off to the bottom-right of the sprite, so edge asteroids were unhittable). Hit boxes are centered.
      shootLaser() {
        const k = baseScale;
        // Arcade bodies on Graphics misbehave with negative offsets, so draw from (0,0) and place the
        // object's top-left so the laser's CENTER is exactly ship.x.
        const hw = LASER_HALF_W * k;
        const laser = this.add.graphics({ x: ship.x - hw, y: ship.y - 34 * k });
        const ls = activeLaserStyle();
        if (ls.style === 'twin') {
          // Dual parallel crimson bolts inside the exact same hw*2 hitbox
          laser.fillStyle(ls.trail, 0.7);
          laser.fillRect(-1.0 * k, 16 * k, 2.0 * k, 10 * k);
          laser.fillRect(hw * 2 - 1.0 * k, 16 * k, 2.0 * k, 10 * k);
          laser.fillStyle(ls.outer, 0.98);
          laser.fillRect(-1.2 * k, 0, 2.6 * k, 20 * k);
          laser.fillRect(hw * 2 - 1.4 * k, 0, 2.6 * k, 20 * k);
          laser.fillStyle(ls.core, 1);
          laser.fillRect(-0.5 * k, 1 * k, 1.1 * k, 15 * k);
          laser.fillRect(hw * 2 - 0.6 * k, 1 * k, 1.1 * k, 15 * k);
        } else if (ls.style === 'bubble') {
          laser.fillStyle(ls.trail, 0.65); laser.fillCircle(hw, 20 * k, 2.6 * k);
          laser.fillStyle(ls.outer, 0.95); laser.fillCircle(hw, 9 * k, hw * 1.05);
          laser.fillStyle(ls.core, 0.95);  laser.fillCircle(hw - 1.2 * k, 7 * k, 1.4 * k);
        } else if (ls.style === 'rainbow') {
          const bands = [0xEF4444, 0xFACC15, 0x22C55E, 0x00E5FF, 0xEC4899];
          bands.forEach((c, idx) => { laser.fillStyle(c, 0.96); laser.fillRect(0, idx * 5 * k, hw * 2, 5.2 * k); });
          laser.fillStyle(0xFFFFFF, 0.9); laser.fillRect(hw - 0.9 * k, 1 * k, 1.8 * k, 22 * k);
        } else if (ls.style === 'candycane') {
          for (let i = 0; i < 5; i++) {
            laser.fillStyle(i % 2 === 0 ? 0xEF4444 : 0xFFFFFF, 0.98);
            laser.fillRect(0, i * 4.5 * k, hw * 2, 4.6 * k);
          }
          laser.fillStyle(ls.trail, 0.8); laser.fillRect(hw - 1.2 * k, 22 * k, 2.4 * k, 7 * k);
        } else if (ls.style === 'snowflake') {
          laser.fillStyle(ls.trail, 0.75); laser.fillRect(hw - 1.2 * k, 14 * k, 2.4 * k, 13 * k);
          laser.fillStyle(ls.outer, 0.95); laser.fillCircle(hw, 8 * k, hw * 1.05);
          laser.fillStyle(ls.core, 1);
          laser.fillRect(hw - 1 * k, 1 * k, 2 * k, 14 * k);
          laser.fillRect(0, 7 * k, hw * 2, 2 * k);
        } else {
          laser.fillStyle(ls.trail2, 0.55);
          laser.fillRect(hw - 1.6 * k, 18 * k, 3.2 * k, 12 * k);
          laser.fillStyle(ls.trail, 0.85);
          laser.fillRect(hw - 1.2 * k, 13 * k, 2.4 * k, 13 * k);
          laser.fillStyle(ls.outer, 0.96);
          laser.fillRect(0, 0, hw * 2, 20 * k);
          laser.fillStyle(ls.core, 1);
          laser.fillRect(hw - 1.0 * k, 1 * k, 2.0 * k, 16 * k);
        }
        laser.setDepth(7);
        this.physics.add.existing(laser);
        lazerGroup.add(laser);
        laser.body.setAllowGravity(false);
        laser.body.setSize(hw * 2, 26 * k, false);
        laser.body.setVelocityY(-500 * k);
        window.AstAudio?.laser();
      }

      spawnAsteroid() {
        const k = baseScale;
        const [minX, maxX] = asteroidSpawnRange(this);
        const x = Phaser.Math.FloatBetween(minX, maxX);
        const variant = Math.floor(Math.random() * 4);
        const visScale = (0.46 + (variant % 3) * 0.05) * k; // slight visual size variation (0.46–0.56 * k)
        const astSkin = activeAsteroidSkin();
        const texKey = (astSkin.texPrefix || 'ast-') + variant;
        const asteroid = this.add.sprite(x, -45 * k, this.textures.exists(texKey) ? texKey : 'ast-' + variant).setScale(visScale).setDepth(6);
        asteroid.rotation = Math.random() * Math.PI * 2;
        asteroid._rotSpeed = (Math.random() < 0.5 ? -1 : 1) * (0.025 + Math.random() * 0.035);
        this.physics.add.existing(asteroid);
        asteroids.add(asteroid);
        // Keep exact AST_R * 2 * k world-space centered hitbox regardless of visual variant scale
        const bodyUnits = (AST_R * 2 * k) / visScale;
        asteroid.body.setSize(bodyUnits, bodyUnits, true);
        asteroid.body.setAllowGravity(false);
        asteroid.body.setVelocityX(0);                  // straight down only – no sideways drift out of range
        const baseSpeed = 120;
        const currentSpeed = baseSpeed + (speedMultiplier * 45);
        asteroid.body.setVelocityY(currentSpeed * k);
      }

      hitShip(shipObj, asteroid) {
        if (!gameplayActive || gameEnded) return; // physics keeps running after game over
        const hx = asteroid.x, hy = asteroid.y;
        asteroid.destroy();
        fxBurst(this, hx, hy, [0xFF6B35, 0x00E5FF, 0xFFFFFF], 14, 165);
        window.AstAudio?.shipDamage();
        window.AstAudio?.haptic([25, 30, 45]);
        window.dispatchEvent(new CustomEvent('ast:shield-hit'));
        shieldAbsorbAt = this.time.now;
        if (!REDUCED_MOTION) {
          triggerHitPause(this, 45);
          const ring = this.add.circle(ship.x, ship.y, 18 * baseScale).setStrokeStyle(3, 0xFF6B35, 0.95).setDepth(12);
          this.tweens.add({ targets: ring, scale: 2.6, alpha: 0, duration: 260, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
          this.tweens.add({ targets: ship, alpha: 0.35, duration: 70, yoyo: true, repeat: 2, onComplete: () => { if (ship) ship.setAlpha(1); } });
          try { this.cameras.main.shake(140, 0.006); } catch (e) {}
          try { this.cameras.main.flash(110, 255, 107, 53, false); } catch (e) {}
        }
        shields = Math.max(0, shields - 1);
        drawShipGraphic(ship, shields <= 1 ? 'damaged' : 'shielded');
        updateTopBar().catch(console.error);
        if (shields <= 0) {
          shields = MAX_SHIELDS;
          misses++;
          updateScoreDisplay();
          this.gameOver();
        }
      }

      destroyAsteroid(laser, asteroid) {
        if (!gameplayActive || gameEnded) return;
        if (laser) laser.destroy();
        if (asteroid) asteroid.destroy();
        score += 12;
        updateScoreDisplay();

        const hitX = asteroid ? asteroid.x : laser.x;
        const hitY = asteroid ? asteroid.y : laser.y;
        const effect = this.add.graphics({ x: hitX, y: hitY }).setDepth(8);
        effect.fillStyle(0xFF6B35, 0.85);
        effect.fillCircle(0, 0, 9 * baseScale);
        effect.fillStyle(0xFFFFFF, 0.95);
        effect.fillCircle(0, 0, 4.5 * baseScale);
        this.time.delayedCall(90, () => { if (effect) effect.destroy(); });
        if (asteroid) {
          const shatterCols = activeAsteroidSkin().shatter || [0xFFFFFF, 0x00E5FF, 0xFF6B35, 0x8A7560];
          fxBurst(this, hitX, hitY, shatterCols, 11, 135);
          window.AstAudio?.explosion();
          window.AstAudio?.haptic(15);
          if (!REDUCED_MOTION) {
            triggerHitPause(this, 35);
            try { this.cameras.main.shake(55, 0.0022); } catch (e) {}
            const ring = this.add.circle(hitX, hitY, 6 * baseScale).setStrokeStyle(2, 0x00E5FF, 0.9).setDepth(8);
            this.tweens.add({ targets: ring, scale: 3.2, alpha: 0, duration: 240, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
          }
        }
      }

      // === v4.61: gameOver() correctly inside class ===
      gameOver() {
        if (gameEnded) { console.warn('[gameOver] ignored duplicate call'); return; }
        gameEnded = true;
        gameplayActive = false;
        Awake.off();
        try { if (this.physics && this.physics.world) this.physics.world.resume(); } catch (e) {}
        if (this.shieldRing) this.shieldRing.clear();
        drawShipGraphic(ship, 'normal');
        if (this.shootTimer) this.shootTimer.paused = true;
        if (this.spawnTimer) this.spawnTimer.paused = true;
        if (speedRampTimer) speedRampTimer.remove();

        const finalScore = score;
        showResultsOverlay(finalScore);

        if (finalScore < 1) {
          setResultsState('zero');
          updateLeaderboard();
        } else if (signer && contractsConfigured) {
          const shortName = cleanPlayerName(sdk?.context?.user?.username || document.getElementById('whoami').textContent);
          setResultsState('submitting');
          submitScoreToChain(finalScore, shortName)
            .then(async (result) => {
              if (result.status === 'confirmed') {
                setResultsState('confirmed', result);
                await Promise.all([updateLeaderboard(), getTokenBalance(), updateAstFacts()]);
                checkNewHighScoreAndShowBanner(finalScore);
              } else if (result.status === 'skipped' || resultsLocked) {
                console.warn('[submit] skipped:', result.error);
              } else {
                setResultsState('failed', result);
                showToast(`❌ Score not saved on-chain\n${result.error}`, true);
                updateLeaderboard();
              }
            })
            .catch((e) => { console.error(e); setResultsState('failed', { error: shortError(e) }); });
        } else {
          setResultsState('offline');
          updateLeaderboard();
        }

      }
    }

    if (!window.Phaser) { const l = document.getElementById('game-loading'); if (l) l.textContent = 'Could not load the game. Check your connection and reload.'; }
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: 'game-container',
      width: 800,
      height: 500,
      scale: { mode: Phaser.Scale.RESIZE, autoCenter: Phaser.Scale.CENTER_BOTH },
      physics: { default: 'arcade', arcade: { gravity: { y: 0 }, debug: false } },
      scene: GameScene,
      callbacks: { postBoot: () => document.getElementById('game-loading')?.remove() } // perf: placeholder until the canvas exists
    });

    // v5.1: keep the whole world inside the canvas on every resize (width OR height), ship pinned near the bottom.
    // v5.6: ship may sit nearly flush with the edge (visual half width 26*S, minus a few px).
    function shipHalfWidth(scene) { return Math.max(8, 26 * baseScale * 1.6 - 4); }
    const AST_R = 19, LASER_HALF_W = 2.5; // unit (unscaled) hit radii
    function asteroidCenterX(a) { return a.x; }
    function shipXRange(scene) { const h = shipHalfWidth(scene); return [h, scene.scale.width - h]; }
    // Asteroid centers are spawned only where a laser from the ship (laser x == ship.x) can overlap them,
    // with a safety margin so the overlap is never a 1px graze.
    function asteroidSpawnRange(scene) {
      const [a, b] = shipXRange(scene);
      const reach = (AST_R + LASER_HALF_W) * baseScale * 0.6;
      return [Math.max(0, a - reach), Math.min(scene.scale.width, b + reach)];
    }
    function placeShip(scene, keepX) {
      if (!scene || !ship) return;
      const width = scene.scale.width, height = scene.scale.height;
      baseScale = computeBaseScale(width, height);
      const s = baseScale * 1.6;
      ship.setScale(s);
      if (ship.body) { ship.body.setSize(36, 48); ship.body.setOffset(-18, -24); /* unscaled units: Arcade multiplies by ship.scale */ }
      ship.setDepth(10);
      const halfW = shipHalfWidth(scene);
      // v5.5: keep x (proportionally if the width changed); only recenter when explicitly asked (new game).
      const prevW = scene._shipW || width;
      const keep = keepX !== false || gameplayActive;
      const x = Phaser.Math.Clamp(keep ? ship.x * (width / prevW) : width / 2, halfW, width - halfW);
      scene._shipW = width;
      const y = height - 34 * s - Math.max(10, height * 0.03); // thrusters end at +34*s below the origin
      ship.x = x; ship.y = y;
      if (ship.body) { ship.body.reset(x, y); }
      scene.physics.world.setBounds(0, 0, width, height);
      if (scene.bgRect) scene.bgRect.setSize(width, height);
      if (scene.bgNebula) scene.bgNebula.setDisplaySize(width, height);
      // v5.4: stars were spawned once at boot (tiny iOS canvas) → all bunched in a band. Rebuild for the real world size.
      if (!scene._starW || Math.abs(width - scene._starW) / scene._starW > 0.1 || Math.abs(height - scene._starH) / scene._starH > 0.1) buildStars(scene);
    }
    game.scale.on('resize', function() {
      const sceneInstance = game.scene.scenes[0];
      if (sceneInstance && sceneInstance.sys.isActive()) placeShip(sceneInstance, true);
    });

    // v5.2: measure the *real* visible area (visualViewport), never vh/innerHeight alone – in-app browsers
    // (Coinbase/Base app) overlay their own top bar and bottom toolbar.
    function vv() {
      const v = window.visualViewport;
      return v ? { h: v.height, top: v.offsetTop } : { h: window.innerHeight, top: 0 };
    }
    function visibleHeight() { return Math.round(vv().h); }
    let _safeProbe;
    function safeInsets() {
      if (!_safeProbe) {
        _safeProbe = document.createElement('div');
        _safeProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
        document.body.appendChild(_safeProbe);
      }
      const cs = getComputedStyle(_safeProbe);
      return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
    }
    function setViewportVar() { document.documentElement.style.setProperty('--vvh', visibleHeight() + 'px'); }

    let _lastSize = '';
    function optimizeGameSize() {
      setViewportVar();
      const container = document.getElementById('game-container');
      if (!container) return;
      const v = vv(), safe = safeInsets();
      let key;
      if (document.body.classList.contains('game-mode')) {
        // Pin to the visible viewport (offsetTop handles a toolbar-shifted visual viewport).
        const top = Math.round(v.top + safe.top), h = Math.floor(v.h - safe.top - safe.bottom);
        container.style.setProperty('top', top + 'px', 'important');
        container.style.setProperty('height', h + 'px', 'important');
        key = 'g' + top + 'x' + h;
      } else {
        container.style.removeProperty('top');
        // Pre-game: everything from the container's top to the bottom of the *visible* area, measured live
        // (connected state adds lines to the header, so this is re-run whenever the header resizes).
        const rect = container.getBoundingClientRect();
        const topInVisible = rect.top - v.top;
        const avail = Math.floor(v.h - topInVisible - safe.bottom - 10);
        const h = Math.max(140, Math.min(520, avail));
        container.style.setProperty('min-height', '0px', 'important');
        container.style.setProperty('box-sizing', 'border-box', 'important');
        container.style.setProperty('height', h + 'px', 'important');
        // Self-correct with the real rendered box (borders, rounding, anything we didn't account for).
        const over = Math.ceil(container.getBoundingClientRect().bottom - (v.top + v.h - safe.bottom - 10));
        if (over > 0) container.style.setProperty('height', Math.max(140, h - over) + 'px', 'important');
        key = 'p' + h + 'w' + Math.round(rect.width);
      }
      _lastSize = key;
      if (game && game.scale) {
        game.scale.refresh();
        // v5.4: refresh() alone can miss a parent that changed while Phaser was booting (iOS) → force the size.
        const cw = container.clientWidth, ch = container.clientHeight;
        if (cw > 0 && ch > 0 && (Math.round(game.scale.width) !== cw || Math.round(game.scale.height) !== ch)) game.scale.resize(cw, ch);
      }
      updateDebugOverlay();
    }
    // ?debug=1 → on-screen numbers Kevin can screenshot.
    const DEBUG_LAYOUT = /[?&]debug=1\b/.test(location.search);
    let _dbg;
    function updateDebugOverlay() {
      if (!DEBUG_LAYOUT) return;
      if (!_dbg) {
        _dbg = document.createElement('div');
        _dbg.id = 'layout-debug';
        _dbg.style.cssText = 'position:fixed;left:4px;top:calc(env(safe-area-inset-top,0px) + 34px);z-index:9999;background:rgba(0,0,0,.6);color:#0f0;font:11px/1.3 monospace;padding:4px 6px;border:1px solid #0f0;pointer-events:none;white-space:pre;text-align:left';
        document.body.appendChild(_dbg);
      }
      const v = vv(), safe = safeInsets();
      const cv = document.querySelector('#game-container canvas');
      const r = cv ? cv.getBoundingClientRect() : null;
      let shipLine = 'ship: –';
      try {
        const sc = game.scene.scenes[0];
        if (ship && r) {
          const k = r.height / sc.scale.height, s = baseScale * 1.6;
          shipLine = `ship y=${Math.round(ship.y)} screenBottom=${Math.round(r.top + (ship.y + 34 * s) * k)} world=${Math.round(sc.scale.width)}x${Math.round(sc.scale.height)}`;
        }
      } catch (e) {}
      const visBottom = Math.round(v.top + v.h);
      _dbg.textContent = `innerH=${innerHeight} vv.h=${Math.round(v.h)} vv.top=${Math.round(v.top)} visBottom=${visBottom}\n` +
        `safe t/b=${safe.top}/${safe.bottom} mode=${document.body.classList.contains('game-mode') ? 'play' : 'pre'} scrollY=${Math.round(scrollY)}\n` +
        (r ? `canvas top=${Math.round(r.top)} bottom=${Math.round(r.bottom)} w=${Math.round(r.width)} ${r.bottom <= visBottom + 1 ? 'OK' : 'OFF-SCREEN'}` : 'canvas: –') + '\n' + shipLine;
    }
    if (DEBUG_LAYOUT) setInterval(updateDebugOverlay, 500);
    // Re-measure whenever anything above the canvas changes size (connect, token line, balances…).
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => optimizeGameSize());
      document.addEventListener('DOMContentLoaded', () => {
        let el = document.getElementById('game-container');
        while (el && el !== document.body) {
          let sib = el.previousElementSibling;
          while (sib) { ro.observe(sib); sib = sib.previousElementSibling; }
          el = el.parentElement;
        }
      });
    }
    if (window.visualViewport) window.visualViewport.addEventListener('scroll', optimizeGameSize);
    // Safety net: if anything above the canvas moved (e.g. the connected "Tokens" line appears), re-fit.
    let _lastTop = null;
    setInterval(() => {
      const c = document.getElementById('game-container'); if (!c) return;
      const t = Math.round(c.getBoundingClientRect().top) + '|' + visibleHeight();
      if (t !== _lastTop) { _lastTop = t; optimizeGameSize(); }
    }, 400);
    // ===== Keep the screen awake during a round (tilt players may not touch the screen for a while) =====
    // Two layers, both started from the Start Game TAP (a user gesture) and kept through countdown + round:
    //  1. Screen Wake Lock API (navigator.wakeLock) where it exists.
    //  2. NoSleep-style video, ALWAYS on iOS/iPadOS (WKWebView in Coinbase Wallet / X shipped a navigator.wakeLock
    //     that silently did nothing before iOS 18.4) and anywhere the API is missing or refuses.
    //     WebKit only keeps the display on for a PLAYING, UN-muted video WITH an audio track and WITHOUT the loop
    //     attribute (loop / muted / no audio = screen may sleep). So: a 3 s H.264+silent-AAC clip, unmuted (the track is
    //     silent; the game has no sound of its own), played inside the tap, and kept going by seeking back on
    //     timeupdate instead of `loop` (same trick as NoSleep.js). It is created only on those browsers.
    // Released at game over / leaving play; re-acquired when the page becomes visible again and on any tap during play.
    // Everything fails silently. Debug: __astWake.state(), or add ?debug=wake to the URL for a tiny status overlay.
    const Awake = (() => {
      const ua = navigator.userAgent || '';
      const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      let want = false, lock = null, video = null, lockErr = '', videoErr = '', requests = 0;
      const hasApi = () => !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function');
      const needVideo = () => isIOS || !hasApi() || !!lockErr;
      const makeVideo = () => {
        if (video) return video;
        video = document.createElement('video');
        video.setAttribute('title', 'Keep screen awake');
        video.setAttribute('playsinline', ''); video.setAttribute('webkit-playsinline', ''); video.playsInline = true;
        video.setAttribute('aria-hidden', 'true');
        video.muted = false;           // see note above: muted video does not hold the display on iOS
        video.preload = 'auto';
        video.src = '/assets/keepawake.mp4';
        video.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:0';
        video.addEventListener('timeupdate', () => { if (video.duration > 1 && video.currentTime > video.duration - 1) video.currentTime = 0.1 + Math.random() * 0.3; });
        video.addEventListener('ended', () => { if (want) { video.currentTime = 0; playVideo(); } });
        video.addEventListener('error', () => { videoErr = 'media error ' + (video.error && video.error.code); });
        document.body.appendChild(video);
        return video;
      };
      const playVideo = () => {
        try {
          const v = makeVideo();
          if (!v.paused) return;
          const pr = v.play();
          if (pr && pr.then) pr.then(() => { videoErr = ''; if (!want) v.pause(); }).catch((e) => { videoErr = (e && e.name) || String(e); });
        } catch (e) { videoErr = (e && e.name) || String(e); }
      };
      const requestLock = () => {
        if (!hasApi() || lock || document.visibilityState !== 'visible') return;
        requests++;
        try {
          navigator.wakeLock.request('screen').then((l) => {
            if (!want) { l.release().catch(() => {}); return; }
            lock = l; lockErr = '';
            l.addEventListener('release', () => { if (lock === l) lock = null; });
          }).catch((e) => { lockErr = (e && e.name) || String(e); if (want) playVideo(); });
        } catch (e) { lockErr = (e && e.name) || String(e); if (want) playVideo(); }
      };
      const acquire = () => {
        if (!want) return;
        requestLock();
        if (needVideo()) playVideo();
      };
      document.addEventListener('visibilitychange', () => { if (want && document.visibilityState === 'visible') acquire(); });
      // any tap while a round runs is a fresh user gesture: re-assert (cheap no-op when already held)
      document.addEventListener('pointerdown', () => { if (want) acquire(); }, true);
      const api = {
        // Call synchronously inside the Start Game tap (before any await).
        on() { want = true; acquire(); },
        off() {
          want = false;
          if (lock) { const l = lock; lock = null; l.release().catch(() => {}); }
          if (video) try { video.pause(); } catch (e) {}
        },
        state() {
          return { want, isIOS, api: hasApi(), locked: !!lock, lockErr, requests, videoUsed: !!video,
                   videoPlaying: !!video && !video.paused, videoTime: video ? +video.currentTime.toFixed(2) : null,
                   videoReady: video ? video.readyState : null, videoErr, visible: document.visibilityState };
        }
      };
      if (/[?&]debug=wake\b/.test(location.search)) {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;right:4px;bottom:calc(env(safe-area-inset-bottom,0px) + 4px);z-index:10001;background:rgba(0,0,0,.75);color:#0f0;font:11px/1.3 monospace;padding:4px 6px;border:1px solid #0f0;pointer-events:none;white-space:pre;text-align:left';
        const draw = () => { const st = api.state(); box.textContent = 'wake ' + Object.entries(st).map(([k, v]) => k + '=' + v).join('\n'); };
        document.addEventListener('DOMContentLoaded', () => document.body.appendChild(box));
        setInterval(draw, 500); draw();
      }
      return api;
    })();
    window.__astAwake = Awake; // debug/test hook
    window.__astWake = Awake;

    function enterPlayMode() {
      window.scrollTo(0, 0);
      document.body.classList.add('game-mode');
      optimizeGameSize();
      // iOS sometimes reports the final viewport a frame later.
      setTimeout(optimizeGameSize, 60); setTimeout(optimizeGameSize, 300);
    }
    function exitPlayMode() {
      Awake.off();
      document.body.classList.remove('game-mode');
      optimizeGameSize(); setTimeout(optimizeGameSize, 60);
    }
    document.addEventListener('touchmove', (e) => { if (document.body.classList.contains('game-mode') && !e.target.closest('#results-overlay, #hangar-modal')) e.preventDefault(); }, { passive: false });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', optimizeGameSize);
    window.addEventListener('resize', optimizeGameSize);
    window.addEventListener('orientationchange', () => setTimeout(optimizeGameSize, 250));

    document.addEventListener('DOMContentLoaded', () => {
      updateTopBar();
      updateScoreDisplay();
      setTimeout(optimizeGameSize, 100);
    });

    // ===== Tilt steering (always on alongside touch + keyboard; no toggle) =====
    // iOS needs DeviceOrientationEvent.requestPermission() from a tap: we ask once, from Start Game, and remember the
    // answer in localStorage so a "Don't Allow" never nags again. Android/others just get the event. Neutral is
    // re-calibrated at GO each round, so whatever angle the phone is held at counts as level.
    const Tilt = (() => {
      const KEY = 'ast_tilt_perm_v1';
      const DEAD = 5;        // degrees of wobble ignored (a phone flat on a table with a camera bump tips ~2-4°)
      const FULL = 18;       // degrees past the dead zone for full (capped) ship speed
      const SMOOTH = 0.25;   // low-pass factor per frame
      const ON_KEY = 'ast_tilt_on';   // settings gear: '0' = off. Default (unset) = ON.
      const RECENTER_BAND = 2.5;  // a steady tilt within DEAD+this degrees of level ...
      const RECENTER_AFTER = 1200; // ... held this long (ms) slowly becomes the new level, so a constant slight tip never creeps
      const RECENTER_RATE = 0.04;  // per-frame easing of neutral toward the resting angle once recentering
      let raw = null, neutral = null, filtered = 0, listening = false, asked = false;
      // settle window: tilt is muted, readings are averaged, and the average becomes the new neutral
      let settleUntil = 0, settleSum = 0, settleN = 0;
      let slowRaw = null, steadySince = 0;
      const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const finishSettle = () => {
        if (!settleUntil || now() < settleUntil) return;
        settleUntil = 0;
        if (settleN > 0) neutral = settleSum / settleN; else if (raw != null) neutral = raw; else neutral = null;
        filtered = 0; steadySince = 0;
      };
      const enabled = () => { try { return localStorage.getItem(ON_KEY) !== '0'; } catch (e) { return true; } };
      const screenAngle = () => {
        const a = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle
                : (typeof window.orientation === 'number' ? window.orientation : 0);
        return ((a % 360) + 360) % 360;
      };
      // side-to-side tilt in degrees, + = right edge of the SCREEN tipped down
      const axis = (e) => {
        if (e.gamma == null || e.beta == null) return null;
        switch (screenAngle()) {
          case 90:  return e.beta;
          case 270: return -e.beta;
          case 180: return -e.gamma;
          default:  return e.gamma;
        }
      };
      const onOrient = (e) => {
        const v = axis(e);
        if (v == null || !isFinite(v)) return;
        raw = v;
        if (settleUntil) { settleSum += v; settleN++; finishSettle(); return; }
        if (neutral == null) neutral = v;
      };
      const listen = () => {
        if (listening || !enabled() || typeof window.DeviceOrientationEvent === 'undefined') return;
        listening = true;
        window.addEventListener('deviceorientation', onOrient);
      };
      const unlisten = () => {
        if (listening) window.removeEventListener('deviceorientation', onOrient);
        listening = false; raw = null; neutral = null; filtered = 0;
      };
      const needsPermission = () => typeof window.DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
      let stored = null; try { stored = localStorage.getItem(KEY); } catch (e) {}
      if (!needsPermission()) listen();             // Android / desktop: no prompt needed
      else if (stored === 'granted') listen();      // harmless if iOS has since forgotten; re-asked silently below
      return {
        enabled,
        // Settings gear switch. Called from the checkbox's change event, which is itself a tap, so turning tilt
        // back on can show the iOS prompt right there (unless they denied it before).
        setEnabled(on) {
          try { localStorage.setItem(ON_KEY, on ? '1' : '0'); } catch (e) {}
          if (!on) { unlisten(); return; }
          if (!needsPermission()) { listen(); return; }
          if (stored === 'granted') listen();
          asked = false; this.requestOnGesture();
        },
        // MUST be called synchronously inside a tap handler (before any await) for iOS to show the prompt.
        requestOnGesture() {
          if (asked || !enabled() || !needsPermission()) return;
          asked = true;
          if (stored === 'denied') return;          // they said no once – never nag; touch still works
          try {
            DeviceOrientationEvent.requestPermission().then((r) => {
              stored = r; try { localStorage.setItem(KEY, r); } catch (e) {}
              if (r === 'granted') listen();
            }).catch((e) => console.log('[tilt] permission unavailable:', e?.message || e));
          } catch (e) { console.log('[tilt] permission unavailable:', e?.message || e); }
        },
        // Mute tilt for `ms`, average the readings in that window and make it the new level. Used at GO (200 ms)
        // and when a finger lets go of the ship (250 ms), so releasing leaves the ship parked instead of creeping.
        settle(ms) { settleUntil = now() + ms; settleSum = 0; settleN = 0; filtered = 0; steadySince = 0; },
        calibrate() { this.settle(200); },
        // px to move this frame, proportional to tilt and capped at the ship's normal max speed
        step(maxSpeed) {
          if (!listening || raw == null) return 0;
          if (settleUntil) { finishSettle(); if (settleUntil) return 0; }
          if (neutral == null) return 0;
          let d = raw - neutral;
          if (d > 180) d -= 360; else if (d < -180) d += 360;
          filtered += (d - filtered) * SMOOTH;
          // slow auto-recenter: small AND steady tilt for a few seconds = the surface/grip, not steering
          slowRaw = slowRaw == null ? raw : slowRaw + (raw - slowRaw) * 0.05;
          const t = now();
          if (Math.abs(d) < DEAD + RECENTER_BAND && Math.abs(raw - slowRaw) < 0.75) {
            if (!steadySince) steadySince = t;
            else if (t - steadySince > RECENTER_AFTER) { neutral += (raw - neutral) * RECENTER_RATE; filtered *= (1 - RECENTER_RATE); }
          } else steadySince = 0;
          const mag = Math.abs(filtered) - DEAD;
          if (mag <= 0) return 0;
          return Math.sign(filtered) * Math.min(1, mag / FULL) * maxSpeed;
        },
        state() { return { enabled: enabled(), listening, raw, neutral, filtered, stored, settling: !!settleUntil }; }
      };
    })();
    window.__astTilt = Tilt; // debug/test hook (no secrets)
    // Settings gear on the start screen (the only setting so far: tilt steering on/off).
    (() => {
      const gear = document.getElementById('settings-btn'), panel = document.getElementById('settings-panel'), box = document.getElementById('tilt-setting');
      if (!gear || !panel || !box) return;
      box.checked = Tilt.enabled();
      gear.addEventListener('click', () => { const open = panel.hidden; panel.hidden = !open; gear.setAttribute('aria-expanded', String(open)); });
      box.addEventListener('change', () => Tilt.setEnabled(box.checked));
    })();
    window.addEventListener('orientationchange', () => setTimeout(() => Tilt.calibrate(), 300));

    // Fresh per-game state. Called on every start (first game AND Play Again) before the countdown.
    // Before this, score/misses/shields carried over: game 2 began at Missed 3/3 with game 1's score, so it
    // ended on the first miss and the server rightly rejected "score too high for game length".
    function resetRoundState(scene) {
      score = 0;
      misses = 0;
      shields = MAX_SHIELDS;
      speedMultiplier = 1.0;
      canShoot = true;
      if (scene) {
        try { if (scene.physics && scene.physics.world) scene.physics.world.resume(); } catch (e) {}
        if (typeof window !== 'undefined' && window.__astTutorial) window.__astTutorial.stop();
        if (typeof drawShipGraphic === 'function' && typeof ship !== 'undefined') drawShipGraphic(ship, 'shielded');
        if (scene.spawnTimer) { scene.spawnTimer.remove(false); scene.spawnTimer = null; }
        if (scene.shootTimer) { scene.shootTimer.remove(false); scene.shootTimer = null; }
        // leftover asteroids/lasers from the last game would otherwise fall in and count as misses
        if (asteroids) asteroids.clear(true, true);
        if (lazerGroup) lazerGroup.clear(true, true);
      }
      updateScoreDisplay();
    }

    function updateScoreDisplay() {
      document.getElementById('score-display').innerText = `Score: ${score} | Missed: ${misses}/${MISSES_ALLOWED}`;
    }

    async function updateTopBar() {
      document.getElementById('shields').innerText = `Shields: ${shields}/${MAX_SHIELDS}`;
      document.getElementById('lives').innerText = `Lives: ${lives === null ? '–' : lives}`;
      if (provider && userAddress) await updateUsdcBalance();
    }

    async function updatePersonalHighScore() {
      if (!contractsConfigured || !userAddress || !provider) return;
      try {
        const contract = new ethers.Contract(leaderboardAddress, lbAbi, provider);
        const high = await contract.playerHighScore(userAddress);
        personalHighScore = Number(high);
        document.getElementById('personal-high').innerText = `High: ${personalHighScore}`;
      } catch (e) { console.error('Personal high fetch error', e); }
    }

    // ===== Easier sign-in for normal browsers (Phase 1) =====
    // Order: (a) injected wallet (Coinbase Wallet / Base app / MetaMask browser) – used as before, never a 2nd wallet;
    // (b) Farcaster / Base mini-app provider (sdk.isInMiniApp + getEthereumProvider, with timeouts – see initSdk);
    // (c) otherwise a sign-in choice: "Sign in with Base" (Base Account passkey, @base-org/account) or email / SMS code
    //     (CDP Embedded Wallet, smart account, @coinbase/cdp-core; only when CDP_PROJECT_ID is set).
    // SDKs are self-hosted in /vendor with SRI and fetched ONLY when the chooser opens / an option is picked, so the
    // first load is unchanged. Whatever address the provider returns is the player everywhere (contract msg.sender,
    // /api/session, /api/score), exactly like the injected flow. Choice is remembered for silent restore on reload.
    const SIGNIN_KEY = 'ast_signin_v1';               // 'base' | 'cdp'
    const BASE_ACCOUNT_SRI = 'sha384-SNEt1WtBd8fzpPKZtP433uByzYa9VGkKYSrehcIuDkil0SkQ3i5fVQfPg6ke0W6A';
    const CDP_SRI = 'sha384-R5pUBVjpfr8wYYSYToCIR4fvhCtwzEFnFtIWu/N2THDRzbEDXqn/eSOYbHVYUvP6';
    let appConfig = null, appConfigP = null, appConfigAt = 0;
    const parseConfig = (j) => ({ onramp: !!j.onramp, cdpProjectId: typeof j.cdpProjectId === 'string' ? j.cdpProjectId : null,
      // our own /api/paymaster proxy; the CDP URL is server-only and never reaches the page
      paymasterUrl: typeof j.paymasterUrl === 'string' && /^https:\/\//.test(j.paymasterUrl) ? j.paymasterUrl : null,
      gasCountdown: j.gasCountdown && typeof j.gasCountdown === 'object' && Number.isFinite(j.gasCountdown.total)
        ? { total: j.gasCountdown.total, used: j.gasCountdown.used, remaining: Math.max(0, j.gasCountdown.remaining), active: !!j.gasCountdown.active, persistent: !!j.gasCountdown.persistent } : null });
    function loadAppConfig() {
      if (appConfig) return Promise.resolve(appConfig);
      return appConfigP ||= fetch('/api/config', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.ok ? r.json() : {}).catch(() => ({}))
        .then((j) => { appConfigAt = Date.now(); renderGasPill(appConfig = parseConfig(j)); return appConfig; });
    }
    // Free-gas countdown ("Free gas: 9,842 left"). Re-read from the server after every sponsored transaction and every 30 s.
    function renderGasPill(cfg) {
      const el = document.getElementById('gas-pill'), hint = document.getElementById('af-gas-hint');
      const g = cfg && cfg.gasCountdown;
      if (el) {
        if (!g || !g.total) el.hidden = true;
        else {
          el.hidden = false; el.classList.toggle('ended', !g.active);
          el.textContent = g.active ? '\u26FD Free gas: ' + g.remaining.toLocaleString('en-US') + ' left' : '\u26FD Free gas ended';
          el.title = g.active ? 'Game actions are free for now. Plays left before gas costs a few cents: ' + g.remaining.toLocaleString('en-US') : 'Free gas has run out. Add a little ETH (+ Add funds) to keep playing.';
        }
      }
      if (hint) hint.textContent = g && g.active
        ? 'Game actions have free gas for now (' + g.remaining.toLocaleString('en-US') + ' left). You only need a tiny bit of ETH when free gas ends or to buy lives.'
        : 'Then tap a lives pack above. New wallet? Each game needs a tiny bit of ETH for gas.';
    }
    async function refreshGasCountdown(force) {
      if (!force && appConfig && !appConfig.gasCountdown) return appConfig;
      try {
        const r = await fetch('/api/config', { credentials: 'same-origin', cache: 'no-store' });
        if (r.ok) { appConfig = parseConfig(await r.json()); appConfigAt = Date.now(); paymasterUrl = appConfig.paymasterUrl; renderGasPill(appConfig); }
      } catch (e) { /* keep the last numbers */ }
      return appConfig;
    }
    loadSponsor = async () => {
      const c = await loadAppConfig();
      // while free gas exists, make sure we do not keep sending sponsored calls after it ran out
      if (c.gasCountdown && Date.now() - appConfigAt > 10000) await refreshGasCountdown(true);
      paymasterUrl = (appConfig && appConfig.paymasterUrl) || null;
    };
    onSponsoredTx = () => {
      const g = appConfig && appConfig.gasCountdown;
      if (g && g.remaining > 0) { g.remaining -= 1; g.used += 1; g.active = g.remaining > 0; renderGasPill(appConfig); } // tick now,
      setTimeout(() => refreshGasCountdown(true), 1500);                                                               // then confirm with the server
    };
    setInterval(() => { if (!document.hidden && appConfig && appConfig.gasCountdown) refreshGasCountdown(true); }, 30000);
    document.addEventListener('DOMContentLoaded', () => { loadAppConfig(); }); // show the free-gas pill as soon as the page loads
    const _scripts = {};
    function loadVendor(src, sri, globalName) {
      if (window[globalName]) return Promise.resolve(window[globalName]);
      return _scripts[src] ||= new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src; s.integrity = sri; s.crossOrigin = 'anonymous'; s.async = true;
        s.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error(src + ' did not initialise'));
        s.onerror = () => { delete _scripts[src]; reject(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      });
    }
    // Reads go straight to Base (same RPC the game already uses); only account/sign/send calls go to the SDK wallet.
    const WALLET_METHODS = new Set(['eth_requestAccounts', 'eth_accounts', 'eth_chainId', 'net_version', 'personal_sign', 'eth_sign',
      'eth_signTypedData', 'eth_signTypedData_v4', 'eth_sendTransaction', 'wallet_sendCalls', 'wallet_getCallsStatus',
      'wallet_getCapabilities', 'wallet_showCallsStatus', 'wallet_switchEthereumChain', 'wallet_addEthereumChain', 'wallet_connect', 'wallet_disconnect']);
    function withBaseReads(wallet, kind) {
      let id = 0;
      return {
        __astKind: kind,
        request: ({ method, params }) => WALLET_METHODS.has(method) ? wallet.request({ method, params })
          : fetch('https://mainnet.base.org', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params || [] }) })
              .then((r) => r.json()).then((j) => { if (j.error) throw Object.assign(new Error(j.error.message || 'RPC error'), { code: j.error.code }); return j.result; }),
        on: (...a) => wallet.on?.(...a), removeListener: (...a) => wallet.removeListener?.(...a),
      };
    }
    let baseAccountProvider = null, cdpWallet = null;
    async function getBaseAccountProvider() {
      if (baseAccountProvider) return baseAccountProvider;
      const m = await loadVendor('/vendor/base-account.js', BASE_ACCOUNT_SRI, '__astBaseAccount');
      const sdkBA = m.createBaseAccountSDK({ appName: 'Asteroid Shooter', appLogoUrl: location.origin + '/icon-192.png', appChainIds: [8453] });
      return (baseAccountProvider = withBaseReads(sdkBA.getProvider(), 'base'));
    }
    async function getCdp() {
      const cfg = await loadAppConfig();
      if (!cfg.cdpProjectId) throw new Error('Email sign-in is not set up yet');
      const m = await loadVendor('/vendor/cdp-embedded.js', CDP_SRI, '__astCdp');
      if (!m.__ready) { await m.initialize({ projectId: cfg.cdpProjectId, ethereum: { createOnLogin: 'smart' } }); m.__ready = true; }
      return m;
    }
    async function getCdpProvider() {
      const m = await getCdp();
      if (!cdpWallet) cdpWallet = withBaseReads(m.createWallet().provider, 'cdp');
      return cdpWallet;
    }
    // Silent restore on reload for the two new methods (never prompts; returns null when not signed in).
    async function restoreSavedSignIn() {
      let kind = null; try { kind = localStorage.getItem(SIGNIN_KEY); } catch (e) {}
      if (kind === 'base') return getBaseAccountProvider().catch(() => null);
      if (kind === 'cdp') { try { const m = await getCdp(); if (await m.isSignedIn()) return getCdpProvider(); } catch (e) {} }
      return null;
    }
    function rememberSignIn(kind) { try { if (kind) localStorage.setItem(SIGNIN_KEY, kind); } catch (e) {} }
    async function signOutSaved() {
      let kind = null; try { kind = localStorage.getItem(SIGNIN_KEY); localStorage.removeItem(SIGNIN_KEY); } catch (e) {}
      try { if (kind === 'cdp') await (await getCdp()).signOut(); } catch (e) {}
      try { if (kind === 'base' && baseAccountProvider) await baseAccountProvider.request({ method: 'wallet_disconnect' }); } catch (e) {}
      location.reload();
    }
    window.__astSignIn = { restoreSavedSignIn, loadAppConfig, withBaseReads, get kind() { try { return localStorage.getItem(SIGNIN_KEY); } catch (e) { return null; } } };

    function el(tag, attrs = {}, ...kids) {
      const n = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) { if (k === 'style') n.style.cssText = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v); }
      for (const c of kids) n.append(c);
      return n;
    }
    function signinIcon(kind) {
      const svgs = {
        base: '<svg viewBox="0 0 16 16" focusable="false"><rect width="16" height="16" rx="4" fill="currentColor"/></svg>',
        email: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
        phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M7 3.5h3.2l1.3 3.8-2.1 1.2a11 11 0 0 0 5.6 5.6l1.2-2.1 3.8 1.3V16c0 1.1-1 2-2.1 2C9.4 18 6 14.6 6 7.1c0-1.1.9-2.1 2-2.1Z" transform="translate(-.5 -.5)"/></svg>'
      };
      const n = el('span', { class: 'signin-ico', 'aria-hidden': 'true' });
      n.innerHTML = svgs[kind] || '';
      return n;
    }
    function signinOpt(id, kind, label, variant, extra = {}) {
      const labelEl = el('span', { class: 'signin-opt-label' }, label);
      const btn = el('button', { id, type: 'button', class: 'signin-opt signin-opt-' + variant, ...extra }, signinIcon(kind), labelEl);
      btn._label = labelEl;
      return btn;
    }
    function openSignInChooser() {
      if (document.getElementById('signin-modal')) return;
      const close = () => wrap.remove();
      const status = el('div', { id: 'signin-status' });
      const setStatus = (t) => { status.textContent = t || ''; };
      const done = async (prov, kind) => { close(); rememberSignIn(kind); await connectWallet(false, prov); };
      const fail = (e) => { console.warn('[signin]', e); setStatus(e?.code === 4001 ? 'Cancelled' : (e?.shortMessage || e?.message || String(e)).slice(0, 160)); };

      // Base Account: the passkey popup must open straight from the tap, so the SDK is preloaded as the modal opens.
      const baseBtn = signinOpt('signin-base', 'base', 'Sign in with Base', 'primary', { disabled: '' });
      getBaseAccountProvider().then(() => baseBtn.removeAttribute('disabled')).catch((e) => { baseBtn._label.textContent = 'Sign in with Base unavailable'; console.warn(e); });
      baseBtn.addEventListener('click', () => {
        setStatus('Approve in the Base window…');
        baseAccountProvider.request({ method: 'eth_requestAccounts' }).then(() => done(baseAccountProvider, 'base')).catch(fail);
      });

      const emailBox = el('div', { id: 'signin-email-box', hidden: '' });
      const mkOtpFlow = (kind) => {
        emailBox.replaceChildren(); emailBox.hidden = false;
        choices.hidden = true; cbLink.hidden = true;
        const isSms = kind === 'sms';
        const back = el('button', { type: 'button', id: 'signin-back', class: 'signin-back' }, '← Back');
        back.addEventListener('click', () => {
          emailBox.hidden = true; emailBox.replaceChildren();
          choices.hidden = false; cbLink.hidden = false; setStatus('');
        });
        const input = el('input', { id: 'signin-id', type: isSms ? 'tel' : 'email', autocomplete: isSms ? 'tel' : 'email', placeholder: isSms ? '+1 555 123 4567' : 'you@example.com', class: 'signin-input' });
        const send = el('button', { id: 'signin-send', type: 'button', class: 'signin-opt signin-opt-primary' }, 'Send code');
        const code = el('input', { id: 'signin-code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '6-digit code', class: 'signin-input', hidden: '' });
        const verify = el('button', { id: 'signin-verify', type: 'button', class: 'signin-opt signin-opt-primary', hidden: '' }, 'Verify & play');
        let flowId = null;
        send.addEventListener('click', async () => {
          const v = input.value.trim();
          if (isSms ? !/^\+[1-9]\d{6,14}$/.test(v.replace(/[\s()-]/g, '')) : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return setStatus(isSms ? 'Enter your number with country code, e.g. +1…' : 'Enter a valid email');
          send.disabled = true; setStatus('Sending code…');
          try {
            const m = await getCdp();
            const r = isSms ? await m.signInWithSms({ phoneNumber: v.replace(/[\s()-]/g, '') }) : await m.signInWithEmail({ email: v });
            flowId = r.flowId; code.hidden = false; verify.hidden = false; code.focus(); setStatus(isSms ? 'Code sent by text.' : 'Code sent – check your inbox.');
          } catch (e) { fail(e); } finally { send.disabled = false; }
        });
        verify.addEventListener('click', async () => {
          if (!/^\d{6}$/.test(code.value.trim())) return setStatus('Enter the 6-digit code');
          verify.disabled = true; setStatus('Signing in…');
          try {
            const m = await getCdp();
            if (isSms) await m.verifySmsOTP({ flowId, otp: code.value.trim() }); else await m.verifyEmailOTP({ flowId, otp: code.value.trim() });
            const prov = await getCdpProvider();
            await prov.request({ method: 'eth_requestAccounts' });
            await done(prov, 'cdp');
          } catch (e) { fail(e); } finally { verify.disabled = false; }
        });
        emailBox.append(back, input, send, code, verify);
        input.focus();
      };
      const emailBtn = signinOpt('signin-email', 'email', 'Continue with email', 'secondary', { hidden: '' });
      const smsBtn = signinOpt('signin-sms', 'phone', 'Continue with phone', 'secondary', { hidden: '' });
      emailBtn.addEventListener('click', () => mkOtpFlow('email'));
      smsBtn.addEventListener('click', () => mkOtpFlow('sms'));
      loadAppConfig().then((c) => { if (c.cdpProjectId) { emailBtn.hidden = false; smsBtn.hidden = false; getCdp().catch(() => {}); } });

      const choices = el('div', { id: 'signin-choices', class: 'signin-choices' }, baseBtn, emailBtn, smsBtn);
      const cbLink = el('a', { id: 'signin-cbw', class: 'signin-cbw', href: 'https://go.cb-w.com/dapp?cb_url=' + encodeURIComponent(location.origin + '/'), target: '_blank', rel: 'noopener noreferrer' }, 'Already use Coinbase Wallet or the Base app? ', el('span', { class: 'signin-cbw-go' }, 'Open there →'));
      const box = el('div', { class: 'signin-box', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'signin-title' },
        el('button', { type: 'button', id: 'signin-close', class: 'signin-x', 'aria-label': 'Close', onclick: close }, '×'),
        el('h3', { id: 'signin-title' }, 'Sign in to play'),
        el('div', { class: 'signin-lead' }, 'No wallet app needed. Takes 10 seconds.'),
        choices, emailBox, status,
        cbLink);
      const wrap = el('div', { id: 'signin-modal', class: 'signin-wrap' }, box);
      wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
      document.body.appendChild(wrap);
    }
    // ===== Add funds: card / Apple Pay / Google Pay via Coinbase-hosted Onramp (Phase 2) =====
    // /api/onramp mints a single-use URL for the player's own address (keys stay on the server). Opens outside the
    // game (new tab / system browser, or the mini-app host's openUrl). Shown only when the server says it's set up.
    let fundsWatch = null;
    function watchForFunds(minutes = 15) {
      const startBal = document.getElementById('usdc-balance').innerText;
      const until = Date.now() + minutes * 60000;
      clearInterval(fundsWatch);
      const tick = async () => {
        if (Date.now() > until) return clearInterval(fundsWatch);
        if (document.visibilityState !== 'visible') return;
        await updateUsdcBalance().catch(() => {});
        if (document.getElementById('usdc-balance').innerText !== startBal) { clearInterval(fundsWatch); uiToast('Funds arrived – you can buy lives now'); }
      };
      fundsWatch = setInterval(tick, 15000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() < until) tick(); });
    }
    async function refreshAddFunds() {
      const btn = document.getElementById('add-funds');
      if (!btn) return;
      const cfg = await loadAppConfig();
      btn.hidden = !(cfg.onramp && userAddress);
      if (btn.hidden) return;
      try {
        const wei = await readProvider().getBalance(userAddress);
        document.getElementById('fund-eth3').hidden = wei > 30000000000000n; // ~$0.10 of ETH: plenty of gas on Base
      } catch (e) {}
    }
    // Out of ETH for network fees (e.g. a fresh email sign-in account): open Add funds with the $3 ETH option showing.
    onNeedsGas = () => {
      loadAppConfig().then((cfg) => {
        if (!cfg.onramp || !userAddress) return;
        const b = document.getElementById('add-funds'), p = document.getElementById('add-funds-panel'), e3 = document.getElementById('fund-eth3');
        if (!b || !p) return;
        b.hidden = false; if (e3) e3.hidden = false; p.hidden = false;
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (x) {}
      }).catch(() => {});
    };
    async function startOnramp(bundle) {
      if (!userAddress) return uiAlert('Connect first');
      const inHost = !!(window.__inMiniApp && sdk?.actions?.openUrl);
      // open the tab inside the tap (popup blockers); point it at Coinbase once the link exists
      const w = inHost ? null : window.open('about:blank', '_blank');
      try { localStorage.setItem('ast_onramp_pending', String(Date.now())); } catch (e) {}
      try {
        const r = await fetch('/api/onramp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: userAddress, bundle }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.url || !/^https:\/\/pay\.coinbase\.com\//.test(j.url)) throw new Error(j.error || 'Could not start the purchase');
        if (inHost) await sdk.actions.openUrl(j.url);
        else if (w && !w.closed) { try { w.opener = null; } catch (e) {} w.location.href = j.url; }
        else location.href = j.url; // tab was blocked: go in this window, Coinbase redirects back here when done
        document.getElementById('add-funds-panel').hidden = true;
        watchForFunds();
      } catch (e) {
        if (w && !w.closed) w.close();
        uiAlert('Add funds: ' + (e?.message || e));
      }
    }
    document.getElementById('add-funds')?.addEventListener('click', () => { const p = document.getElementById('add-funds-panel'); p.hidden = !p.hidden; if (!p.hidden) refreshAddFunds(); });
    document.querySelectorAll('#add-funds-panel [data-bundle]').forEach((b) => b.addEventListener('click', () => startOnramp(b.dataset.bundle)));
    document.getElementById('sign-out')?.addEventListener('click', () => signOutSaved());
    // Back from Coinbase: the redirect is the plain https://asteroidsshooter.app/ (the URL allowlisted in the CDP
    // portal), so a purchase started in the last 30 min (localStorage) marks the return; ?funded=1 still works.
    // Refresh the balance once connected and keep watching for a while.
    let cameBackFunded = new URLSearchParams(location.search).get('funded') === '1';
    if (cameBackFunded) { try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {} }
    try {
      const t = Number(localStorage.getItem('ast_onramp_pending') || 0);
      if (t && Date.now() - t < 30 * 60 * 1000) cameBackFunded = true;
      if (t) localStorage.removeItem('ast_onramp_pending');
    } catch (e) {}

    // v5.13: silent=true restores a previously connected wallet on load with eth_accounts (never prompts).
    function openSettingsPanel() {
      const gear = document.getElementById('settings-btn'), panel = document.getElementById('settings-panel');
      if (!panel) return;
      panel.hidden = false;
      if (gear) gear.setAttribute('aria-expanded', 'true');
    }
    function showConnectedChip() {
      const button = document.getElementById('connect-wallet');
      if (!button || !userAddress) return;
      const short = userAddress.slice(0, 6) + '...' + userAddress.slice(-4);
      button.disabled = false;
      button.classList.add('wallet-chip');
      const dot = document.createElement('span');
      dot.className = 'chip-dot';
      dot.setAttribute('aria-hidden', 'true');
      button.replaceChildren(dot, document.createTextNode(short));
      button.setAttribute('aria-label', 'Connected as ' + short + '. Open settings');
      button.title = 'Settings & sign out';
    }
    document.getElementById('connect-wallet').addEventListener('click', () => {
      if (userAddress) { openSettingsPanel(); return; }
      connectWallet(false);
    });
    // Player name + avatar in the top bar (mini-app username/pfp when available, else the short address).
    function showIdentity() {
      let displayName = userAddress.slice(0,6) + '...' + userAddress.slice(-4);
      let avatarUrl = '';
      if (sdk && sdk.context && sdk.context.user) {
        const u = sdk.context.user;
        displayName = u.username || displayName;
        avatarUrl = u.pfp_url || u.avatar || '';
      }
      document.getElementById('whoami').textContent = cleanPlayerName(displayName, 'Player');
      avatarUrl = safeHttpsUrl(avatarUrl); // only https: images, never javascript:/data: etc.
      if (avatarUrl) {
        const av = document.getElementById('avatar');
        av.referrerPolicy = 'no-referrer';
        av.src = avatarUrl;
        av.style.display = 'block';
      }
    }
    async function connectWallet(silent, chosenProvider) {
      if (isConnecting || userAddress) return;
      isConnecting = true;
      const button = document.getElementById('connect-wallet');
      const prevText = button.innerText;
      button.classList.remove('wallet-chip');
      button.innerText = 'Connecting...';
      button.disabled = true;
      try {
        console.log('[connect] start');
        // Perf: an injected wallet (Coinbase / Base app browser, MetaMask) is preferred anyway, so only wait for the
        // mini-app SDK when there is none; the mini-app username/avatar is applied whenever the SDK finishes.
        if (!chosenProvider && !(window.ethereum || eip6963[0]?.provider)) {
          await withTimeout(sdkReady, 4000, 'mini-app SDK init').catch((e) => console.warn('[connect]', e.message));
        }
        // Prefer the injected wallet (Base app / Coinbase / MetaMask); the mini-app provider is the fallback;
        // then a remembered "Sign in with Base" / email sign-in; then (on a tap) the sign-in chooser.
        let eip1193 = chosenProvider || window.ethereum || eip6963[0]?.provider || fcProvider;
        if (!eip1193 && silent) eip1193 = await restoreSavedSignIn();
        console.log('[connect] provider:', chosenProvider ? 'sign-in ' + (chosenProvider.__astKind || '') : window.ethereum ? 'window.ethereum' : eip6963[0] ? 'EIP-6963 ' + eip6963[0].info?.name : fcProvider ? 'mini-app SDK' : eip1193?.__astKind ? 'saved sign-in ' + eip1193.__astKind : 'none');
        if (!eip1193) {
          if (silent) throw Object.assign(new Error('no wallet'), { silentSkip: true });
          throw Object.assign(new Error('choose sign-in'), { chooser: true });
        }
        if (!silent) button.innerText = 'Approve in wallet...';
        const accounts = await withTimeout(eip1193.request({ method: silent ? "eth_accounts" : "eth_requestAccounts" }), silent ? 5000 : 120000, 'Wallet connection request');
        console.log('[connect] accounts', silent ? '(silent)' : '', accounts);
        if (!accounts || !accounts.length) { if (silent) throw Object.assign(new Error('not connected yet'), { silentSkip: true }); throw new Error('Wallet returned no account'); }
        const net = await withTimeout(eip1193.request({ method: "eth_chainId" }), 10000, 'eth_chainId');
        console.log('[connect] chainId', net);
        if (Number(net) !== 8453) {
          if (silent) throw Object.assign(new Error('wallet not on Base'), { silentSkip: true }); // switching would prompt
          button.innerText = 'Switch to Base in wallet...';
          await ensureBase(eip1193);
        }
        // Static network: skip ethers' network auto-detection (another place that can stall).
        walletEip1193 = eip1193; sendCallsSupported = null;
        provider = new ethers.BrowserProvider(eip1193, { chainId: 8453, name: 'base' }, { staticNetwork: true });
        userAddress = ethers.getAddress(accounts[0]);
        signer = await withTimeout(provider.getSigner(userAddress), 10000, 'getSigner');
        console.log('[connect] connected', userAddress);
        loadPackPrices().catch(() => {});

        showIdentity();
        sdkReady.then(() => { if (userAddress) showIdentity(); }); // mini-app username/avatar may arrive later

        showConnectedChip();
        document.getElementById('start-game').disabled = false;

        await updateUsdcBalance().catch(() => {});
        refreshAddFunds().catch(() => {});
        if (eip1193.__astKind) { const so = document.getElementById('sign-out-row'); if (so) so.hidden = false; }
        if (cameBackFunded) { uiToast('Back from Coinbase – USDC can take a few minutes to arrive'); watchForFunds(); }
        if (contractsConfigured && userAddress) {
          try {
            const c = new ethers.Contract(leaderboardAddress, lbAbi, provider);
            const onChainLives = await c.playerLives(userAddress);
            lives = Number(onChainLives); // v4.64: show the real on-chain count (was "|| 3")
          } catch (e) { console.error('Lives read failed', e); lives = null; }

          await Promise.allSettled([
            updateTopBar().catch(() => {}),
            updatePersonalHighScore().catch(() => {}),
            updateLeaderboard().catch(() => {}),
            getTokenBalance().catch(() => {}),
            updatePrizePot().catch(() => {}),
            updateAstFacts().catch(() => {})
          ]);
        }
        await refreshDailyFromChain();
        updateDailyClaim();
        refreshTasksFromChain();
      } catch (err) {
        button.innerText = prevText;
        button.disabled = false;
        if (silent) { console.log('[connect] silent reconnect skipped:', err?.message); return; }
        if (err?.chooser) { openSignInChooser(); return; }
        console.error('[connect] error:', err);
        const msg = err?.code === 4001 ? 'Request rejected in wallet' : (err?.shortMessage || err?.message || String(err));
        button.innerText = prevText;
        button.disabled = false;
        uiAlert('Could not connect: ' + msg);
      } finally {
        isConnecting = false;
      }
    }

let startButton = document.getElementById("start-game");
let freeClaimNeeded = false;
async function dailyClaimReady() {
  try {
    const next = BigInt(await lbRead().nextDailyClaimAt(userAddress));
    const blk = await provider.getBlock('latest');
    return next <= BigInt(blk.timestamp);
  } catch (e) { console.warn('[start] daily check failed', e?.message || e); return false; }
}
startButton.addEventListener("click", async () => {
  if (!userAddress) return uiAlert("Connect wallet first");
  Awake.on();              // wake lock + iOS video, from the tap itself (a later timer is not a user gesture on iOS)
  Tilt.requestOnGesture(); // iOS motion prompt (once, remembered) – must run before any await to keep the tap gesture
  freeClaimNeeded = false;

  // Check lives first
  if (contractsConfigured && provider && userAddress) {
    try {
      const c = new ethers.Contract(leaderboardAddress, lbAbi, provider);
      const onChainLives = Number(await c.playerLives(userAddress));
      lives = onChainLives;
      if (onChainLives <= 0) {
        // v5.7 free play: claim the free life and start in ONE wallet confirmation.
        freeClaimNeeded = useV2 && (await dailyClaimReady());
        if (!freeClaimNeeded) {
          let when = '';
          try { const next = Number(await c.nextDailyClaimAt(userAddress)); if (next) when = ' Next free life: ' + fmtWhen(next * 1000) + '.'; } catch (e) {}
          Awake.off();
          return uiAlert("You have 0 lives." + when);
        }
      }
    } catch (e) {
      console.error("Lives check failed", e);
    }
  }

  if (lives !== null && lives <= 0 && !freeClaimNeeded) { Awake.off(); return uiAlert("No lives left!"); }

  startButton.disabled = true;
  const playerName = cleanPlayerName(sdk?.context?.user?.username || document.getElementById('whoami').textContent, "Guest");

  try {
    if (contractsConfigured && signer) {
      const contract = new ethers.Contract(leaderboardAddress, lbAbi, signer);
      startButton.innerText = freeClaimNeeded ? 'Using your free daily life… confirm in wallet' : 'Starting… confirm in wallet';
      if (freeClaimNeeded) { setText('daily-timer', 'Using your free daily life…'); uiToast('Using your free daily life for this game'); }
      currentGame = null;
      if (useV2) {
        const before = BigInt(await lbRead().gamesStarted(userAddress));
        console.log('[start] gamesStarted before', before.toString());
        const startCall = { to: leaderboardAddress, data: lbIface().encodeFunctionData('startGame', []) };
        const calls = [];
        if (freeClaimNeeded) {
          // claim + start in one wallet_sendCalls batch (fallback: two txs, the first confirmed by its life landing)
          const livesBefore = BigInt(await lbRead().playerLives(userAddress));
          calls.push({ to: leaderboardAddress, data: lbIface().encodeFunctionData('claimDailyLives', []),
            check: async () => BigInt(await lbRead().playerLives(userAddress)) > livesBefore });
          console.log('[start] 0 lives → batching claimDailyLives + startGame');
        }
        calls.push(startCall);
        await sendAndConfirm(calls, async () => BigInt(await lbRead().gamesStarted(userAddress)) > before, freeClaimNeeded ? 'Claim free life + start' : 'Start game');
        refreshDailyFromChain().catch(() => {}); // the batch may have used the free life – never leave "Ready!" stale
        const gameId = BigInt(await lbRead().gamesStarted(userAddress));
        console.log('[start] game id', gameId.toString());
        startButton.innerText = 'Opening score session…';
        currentGame = await openGameSession(gameId);
      } else {
        await waitForSuccess(await contract.startGame(playerName));
      }
      startButton.innerText = 'Start Game';

      const c = new ethers.Contract(leaderboardAddress, lbAbi, provider);
      lives = Number(await c.playerLives(userAddress));
      console.log(`[Start Game v4.64] Lives after spend: ${lives}`);
      await updateTopBar();
    }

    // Takeover
    enterPlayMode();
    placeShip(game.scene.scenes[0], false);

    const sceneInstance = game.scene.scenes[0];
    resetRoundState(sceneInstance);
    updateTopBar().catch(console.error);
    setTimeout(() => {
      const countdownText = sceneInstance.add.text(sceneInstance.scale.width / 2, sceneInstance.scale.height / 2, "3", { 
        fontSize: `${Math.max(48 * baseScale, 60)}px`, fill: "#00E5FF", fontStyle: "bold",
        stroke: "#FF6B35", strokeThickness: 3 
      }).setOrigin(0.5).setDepth(12);

      sceneInstance.time.delayedCall(1000, () => countdownText.setText("2"));
      sceneInstance.time.delayedCall(2000, () => countdownText.setText("1"));
      sceneInstance.time.delayedCall(3000, () => {
        countdownText.setText("GO!");
        window.AstAudio?.chime();
        sceneInstance.time.delayedCall(600, () => {
          countdownText.destroy();
          gameEnded = false; resultsLocked = false;
          Tilt.calibrate(); // the angle the phone is held at right now = level
          Awake.on();       // re-assert for the round (already started by the tap)
          gameplayActive = true;
          sceneInstance.spawnTimer = sceneInstance.time.addEvent({ 
            delay: 1200, callback: sceneInstance.spawnAsteroid, callbackScope: sceneInstance, loop: true 
          });
          sceneInstance.shootTimer = sceneInstance.time.addEvent({ 
            delay: 280, callback: sceneInstance.shootLaser, callbackScope: sceneInstance, loop: true 
          });
        });
      });
    }, 200);

  } catch (err) {
    console.error('Start game error:', err);
    uiAlert('Failed to start (no life was spent unless the transaction confirmed): ' + shortError(err));
    startButton.innerText = 'Start Game';
    startButton.disabled = false;
    exitPlayMode();
    refreshDailyFromChain().catch(() => {}); // a half-done claim+start (or a rejected one) – show what the chain says
  }
});

    // v2: get a backend session token for an on-chain game id (retries: the server's RPC can lag a block or two).
    async function openGameSession(gameId) {
      try {
        let lastErr;
        for (let attempt = 0; attempt < 5; attempt++) {
          const r = await withTimeout(fetch(ECONOMY.SESSION_API, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ player: userAddress, gameId: gameId.toString() })
          }), 15000, 'Score session request');
          const j = await r.json().catch(() => ({}));
          if (r.ok) { console.log('[start] session ok'); return { gameId, session: j.session }; }
          lastErr = new Error(j.error || `HTTP ${r.status}`);
          console.warn('[start] session attempt', attempt + 1, lastErr.message);
          if (r.status !== 404 && r.status !== 429 && r.status < 500) break;
          await sleep(2000);
        }
        throw lastErr;
      } catch (e) {
        console.warn('Session open failed; this score cannot be signed', e);
        showToast('⚠️ Score server unavailable: you can play, but this score may not be saved.', true);
        return { gameId, session: null, sessionError: shortError(e) };
      }
    }

    // v5.7: pack prices come from LeaderboardV2.packPrice(lives) on-chain (USDC, 6 decimals) – never hardcoded.
    // FALLBACK is only shown until the chain answers (current intended prices: $0.01/life, 10% off packs).
    const PACK_SIZES = [1, 10, 25, 50];
    const PACK_PRICE_FALLBACK = { 1: 0n, 10: 0n, 25: 0n, 50: 0n }; // free play: nothing for sale unless the chain says so
    const FREE_PLAY_HTML = 'Free to play — you only pay the network fee to save your score and earn AST.';
    const PAID_PRIZE_HTML = document.getElementById('prize-info').innerHTML;
    const packPrices = { ...PACK_PRICE_FALLBACK };
    let packPricesLive = false;
    function fmtUsd(micro) {
      const s = ethers.formatUnits(micro, 6); // e.g. "0.225", "0.01", "4.5"
      const [i, f = ''] = s.split('.');
      return '$' + i + '.' + f.replace(/0+$/, '').padEnd(2, '0');
    }
    function renderPackPrices() {
      PACK_SIZES.forEach((n) => {
        const btn = document.getElementById('buy-' + n); if (!btn) return;
        const p = packPrices[n];
        btn.textContent = `${n} ${n === 1 ? 'Life' : 'Lives'}: ${p > 0n ? fmtUsd(p) : 'n/a'}`;
        btn.disabled = !(p > 0n);
        btn.style.display = p > 0n ? '' : 'none'; // unsold packs hidden
      });
      // v5.7 free play: paid packs + USDC prize pot are shown only if the contract actually sells packs.
      const anyForSale = packPricesLive && PACK_SIZES.some((n) => packPrices[n] > 0n);
      const bb = document.querySelector('.buy-buttons'); if (bb) bb.style.display = anyForSale ? '' : 'none';
      const pi = document.getElementById('prize-info'); if (pi) pi.innerHTML = anyForSale ? PAID_PRIZE_HTML : FREE_PLAY_HTML;
      const note = document.getElementById('life-price-note');
      if (note) note.textContent = packPrices[1] > 0n ? ` · 1 life = ${fmtUsd(packPrices[1])}` : '';

    }
    async function loadPackPrices(prov) {
      if (!useV2) return renderPackPrices();
      try {
        const p = prov || provider || new ethers.JsonRpcProvider('https://mainnet.base.org', 8453, { staticNetwork: true });
        const c = new ethers.Contract(leaderboardAddress, lbAbi, p);
        const vals = await withTimeout(Promise.all(PACK_SIZES.map((n) => c.packPrice(n))), 8000, 'packPrice');
        PACK_SIZES.forEach((n, i) => { packPrices[n] = BigInt(vals[i]); });
        packPricesLive = true;
      } catch (e) { console.warn('[prices] using fallback', e?.message || e); }
      renderPackPrices();
    }
    renderPackPrices();
    document.addEventListener('DOMContentLoaded', () => loadPackPrices());
    PACK_SIZES.forEach((n) => document.getElementById('buy-' + n).addEventListener('click', () => buyLives(n, Number(packPrices[n]) / 1e6)));

    let buyInProgress = false;
    async function buyLives(amount, usdPrice) {
      if (!signer) return uiAlert("Connect first");
      if (buyInProgress) return;
      buyInProgress = true;
      const buyButtons = ['buy-1', 'buy-10', 'buy-25', 'buy-50'].map(id => document.getElementById(id));
      buyButtons.forEach(b => { if (b) b.disabled = true; });
      try {
        // v5.0: removed the sdk.pay() branch (it sent USD to the board without crediting lives).
        // v1 legacy mode: no purchases, USDC sent to 0xEFd9 can never be withdrawn.
        if (!useV2) throw new Error(LEGACY_MSG);
        showToast('⏳ Checking USDC…');
        const { cost, needApprove } = await ensureUsdcAllowance(amount);
        const livesBefore = BigInt(await lbRead().playerLives(userAddress));
        const usdcRead = new ethers.Contract(usdcAddress, usdcAbi, provider);
        const calls = [];
        if (needApprove) calls.push({ to: usdcAddress, data: new ethers.Interface(usdcAbi).encodeFunctionData('approve', [leaderboardAddress, cost]),
          check: async () => BigInt(await usdcRead.allowance(userAddress, leaderboardAddress)) >= cost });
        calls.push({ to: leaderboardAddress, data: lbIface().encodeFunctionData('buyLives', [amount]) });
        showToast(needApprove ? `⏳ Approve ${ethers.formatUnits(cost, 6)} USDC + buy ${amount} lives… confirm in your wallet` : '⏳ Buying lives… confirm in your wallet');
        await sendAndConfirm(calls, async () => BigInt(await lbRead().playerLives(userAddress)) >= livesBefore + BigInt(amount), 'Buy lives');
        if (contractsConfigured) {
          const c = new ethers.Contract(leaderboardAddress, lbAbi, provider);
          lives = Number(await c.playerLives(userAddress));
        }
        await updateTopBar();
        updatePrizePot();
        updateUsdcBalance();
        uiAlert(`✅ Purchase of ${amount} lives confirmed on-chain. Lives: ${lives === null ? 'refresh to see' : lives}`);
      } catch (err) {
        console.error("Buy lives error:", err);
        uiAlert("❌ Purchase failed, no lives were added: " + shortError(err));
      } finally {
        buyInProgress = false;
        buyButtons.forEach(b => { if (b) b.disabled = false; });
      }
    }

    // === Cosmetic Hangar on-chain shop helper (CosmeticShop.sol, gated on /api/cosmetics-config) ===
    const COSMETIC_SHOP_ABI = [
      'function buy(uint256 itemId) external',
      'function owned(address player, uint256 itemId) view returns (bool)',
      'function ownedItems(address player) view returns (uint256[])',
      'function itemInfo(uint256 itemId) view returns (uint8 category, uint256 price, bool active)',
      'function burnBps() view returns (uint16)',
    ];
    let cosmeticShopAddress = null;
    let cosmeticShopLoaded = false;
    let ownedCosmeticIds = new Set([0]);
    let cachedAstBalance = null;
    let cosmeticBuyBusy = false;
    // Affordability snapshot for the Hangar (AST + ETH of the signed-in wallet on Base, network, sponsorship).
    let afford = { astWei: null, ethWei: null, chainId: null, sponsored: false, smart: false, kind: null };
    async function walletChainId() {
      try {
        if (!walletEip1193) return null;
        const c = await withTimeout(walletEip1193.request({ method: 'eth_chainId' }), 6000, 'chainId');
        return c === null || c === undefined ? null : Number(BigInt(c));
      } catch (e) { return null; }
    }

    async function loadCosmeticShopConfig() {
      if (cosmeticShopLoaded) return cosmeticShopAddress;
      cosmeticShopLoaded = true;
      try {
        const r = await fetch('/api/cosmetics-config', { credentials: 'same-origin' });
        if (r.ok) {
          const j = await r.json();
          if (typeof j.cosmeticShopAddress === 'string' && isAddr(j.cosmeticShopAddress)) {
            cosmeticShopAddress = j.cosmeticShopAddress;
          }
        }
      } catch (e) {}
      return cosmeticShopAddress;
    }

    async function refreshHangarState() {
      await loadCosmeticShopConfig();
      if (!provider || !userAddress) {
        ownedCosmeticIds = new Set([0]);
        cachedAstBalance = null;
        return getHangarState();
      }
      try {
        const tok = new ethers.Contract(tokenAddress, tokenAbi, provider);
        cachedAstBalance = BigInt(await tok.balanceOf(userAddress));
      } catch (e) {}
      // Read affordability from Base directly (never the wallet's possibly other-chain RPC).
      const [ethWei, chainId] = await Promise.all([ethBalanceWei(), walletChainId()]);
      try { await loadSponsor(); } catch (e) {}
      afford = {
        astWei: cachedAstBalance, ethWei, chainId,
        sponsored: sponsorActive(), smart: isSmartOnly() || walletKind() === 'base', kind: walletKind(),
      };
      if (cosmeticShopAddress) {
        try {
          const shop = new ethers.Contract(cosmeticShopAddress, COSMETIC_SHOP_ABI, provider);
          const ids = await shop.ownedItems(userAddress);
          ownedCosmeticIds = new Set([0, ...ids.map((x) => Number(x))]);
          // Validate equipped items against on-chain ownership
          let changed = false;
          for (const cat of ['ship', 'laser', 'shield', 'sound', 'boom', 'asteroid']) {
            if (equippedCosmetics[cat] !== 0 && !ownedCosmeticIds.has(equippedCosmetics[cat])) {
              equippedCosmetics[cat] = 0;
              changed = true;
            }
          }
          if (changed) { saveEquipped(); if (ship) drawShipGraphic(ship, ship._shipState || 'normal'); }
          window.AstAudio?.setSoundPack?.(equippedCosmetics.sound);
          window.AstAudio?.setExplosionPack?.(equippedCosmetics.boom);
        } catch (e) { console.warn('[hangar] ownedItems read failed', e?.message || e); }
      }
      return getHangarState();
    }

    function getHangarState() {
      return {
        shopAddress: cosmeticShopAddress,
        connected: !!userAddress,
        userAddress: userAddress || null,
        astBalanceWei: cachedAstBalance,
        afford: {
          ...afford,
          astWei: afford.astWei === null ? null : afford.astWei.toString(),
          ethWei: afford.ethWei === null || afford.ethWei === undefined ? null : afford.ethWei.toString(),
          lowGasWei: LOW_GAS_WEI.toString(),
        },
        astBalanceFmt: cachedAstBalance === null ? null : Number(ethers.formatEther(cachedAstBalance)).toLocaleString(undefined, { maximumFractionDigits: 2 }),
        ownedIds: [...ownedCosmeticIds],
        equipped: { ...equippedCosmetics },
        busy: cosmeticBuyBusy,
      };
    }

    function equipCosmetic(catKey, itemId) {
      const id = Number(itemId) || 0;
      if (!COSMETIC_CATALOG[catKey]) return false;
      if (id !== 0 && (!cosmeticShopAddress || !ownedCosmeticIds.has(id))) return false;
      equippedCosmetics[catKey] = id;
      saveEquipped();
      if (catKey === 'ship' && ship) drawShipGraphic(ship, ship._shipState || 'normal');
      if (catKey === 'sound') window.AstAudio?.setSoundPack?.(id);
      if (catKey === 'boom') window.AstAudio?.setExplosionPack?.(id);
      if (catKey === 'sound') window.AstAudio?.previewPack?.(id);
      else if (catKey === 'boom') window.AstAudio?.previewBoom?.(id);
      else window.AstAudio?.chime();
      return true;
    }

    async function buyCosmetic(catKey, itemId) {
      await loadCosmeticShopConfig();
      if (!cosmeticShopAddress) throw new Error('Cosmetic shop is not live yet.');
      if (!signer || !userAddress) throw new Error('Connect your wallet first.');
      if (cosmeticBuyBusy) throw new Error('A purchase is already in progress.');
      const entry = (COSMETIC_CATALOG[catKey] || []).find((x) => x.id === Number(itemId));
      if (!entry || entry.id === 0) throw new Error('Invalid cosmetic item.');

      cosmeticBuyBusy = true;
      try {
        const shopRead = new ethers.Contract(cosmeticShopAddress, COSMETIC_SHOP_ABI, provider);
        const [cat, priceWei, active] = await shopRead.itemInfo(entry.id);
        if (!active || priceWei === 0n || Number(cat) === 0) throw new Error('This item is currently unavailable.');
        if (await shopRead.owned(userAddress, entry.id)) {
          ownedCosmeticIds.add(entry.id);
          equipCosmetic(catKey, entry.id);
          return { status: 'already_owned' };
        }
        const astRead = new ethers.Contract(tokenAddress, [
          'function balanceOf(address) view returns (uint256)',
          'function allowance(address,address) view returns (uint256)',
          'function approve(address,uint256) returns (bool)',
        ], provider);
        const chainNow = await walletChainId();
        if (chainNow !== null && chainNow !== 8453) throw new Error('Your wallet is not on Base. Switch your wallet to the Base network, then try again.');
        const bal = BigInt(await astRead.balanceOf(userAddress));
        if (bal < BigInt(priceWei)) {
          throw new Error('Not enough AST. Need ' + ethers.formatEther(priceWei) + ' AST, you have ' + Number(ethers.formatEther(bal)).toFixed(2) + ' AST.');
        }
        const allow = BigInt(await astRead.allowance(userAddress, cosmeticShopAddress));
        const needApprove = allow < BigInt(priceWei);
        const astIface = new ethers.Interface(['function approve(address spender, uint256 value) returns (bool)']);
        const shopIface = new ethers.Interface(COSMETIC_SHOP_ABI);
        const calls = [];
        if (needApprove) {
          calls.push({
            to: tokenAddress,
            data: astIface.encodeFunctionData('approve', [cosmeticShopAddress, priceWei]),
            check: async () => BigInt(await astRead.allowance(userAddress, cosmeticShopAddress)) >= BigInt(priceWei),
          });
        }
        calls.push({
          to: cosmeticShopAddress,
          data: shopIface.encodeFunctionData('buy', [entry.id]),
        });
        await sendAndConfirm(calls, async () => Boolean(await shopRead.owned(userAddress, entry.id)), 'Buy ' + entry.name);
        ownedCosmeticIds.add(entry.id);
        equipCosmetic(catKey, entry.id);
        await Promise.all([refreshHangarState(), getTokenBalance().catch(() => {})]);
        return { status: 'confirmed' };
      } finally {
        cosmeticBuyBusy = false;
      }
    }

    window.__astHangar = {
      catalog: COSMETIC_CATALOG,
      loadConfig: loadCosmeticShopConfig,
      refresh: refreshHangarState,
      getState: getHangarState,
      equip: equipCosmetic,
      buy: buyCosmetic,
    };

    // v4.64: returns { status: 'confirmed'|'failed'|'skipped', txHash, astMinted, error }.
    // The old version showed "Score saved locally" on failure, but nothing was ever saved locally.
    async function submitScoreToChain(finalScore, playerName = "Player") {
      if (!contractsConfigured || !signer || finalScore < 1) return { status: 'skipped', error: 'Not connected' };
      if (!useV2) return { status: 'failed', error: LEGACY_MSG };
      const game = currentGame;
      if (!game) return { status: 'skipped', error: 'No active game (already submitted)' };
      if (!game.session) return { status: 'failed', error: game.sessionError ? `No score session for this game (score server was unavailable at start: ${game.sessionError})` : 'No score session for this game' };
      let txHash = null;
      try {
        const r = await fetch(ECONOMY.SCORE_API, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ player: userAddress, gameId: game.gameId.toString(), score: finalScore,
                                 name: cleanPlayerName(playerName), session: game.session })
        });
        const signed = await r.json().catch(() => ({}));
        if (!r.ok) return { status: 'failed', error: `Score server: ${signed.error || 'HTTP ' + r.status}` };
        const token = new ethers.Contract(tokenAddress, tokenAbi, provider);
        const before = await token.balanceOf(userAddress).catch(() => null);
        const gid = BigInt(game.gameId);
        const data = lbIface().encodeFunctionData('submitScore', [gid, signed.score, signed.name, signed.deadline, signed.signature]);
        currentGame = null;
        const sent = await sendAndConfirm([{ to: leaderboardAddress, data }], async () => (await lbRead().games(userAddress, gid)).submitted, 'Submit score');
        txHash = sent.txHash || null;
        let astMinted = null;
        if (before !== null) {
          const after = await token.balanceOf(userAddress).catch(() => null);
          if (after !== null) astMinted = Number(ethers.formatEther(after - before));
        }
        return { status: 'confirmed', txHash, astMinted };
      } catch (err) {
        console.error("Score submission failed:", err);
        return { status: 'failed', txHash, error: shortError(err) };
      }
    }

    async function checkNewHighScoreAndShowBanner(finalScore) {
      await updatePersonalHighScore();
      if (finalScore > personalHighScore) {
        personalHighScore = finalScore;
        showNewHighBanner();
      }
    }

    async function getTokenBalance() {
      if (!contractsConfigured || !userAddress || !provider) return;
      try {
        const contract = new ethers.Contract(tokenAddress, tokenAbi, provider);
        const balance = await contract.balanceOf(userAddress);
        document.getElementById("token-balance").innerText = `Tokens: ${ethers.formatEther(balance)} AST`;
        document.getElementById("token-balance").style.display = "block";
      } catch (err) { console.error("Token balance error:", err); }
    }

    async function updateLeaderboard() {
      if (!contractsConfigured || !provider) return;
      try {
        const contract = new ethers.Contract(leaderboardAddress, lbAbi, provider);
        let top = await contract.getTopScores(5);
        const ul = document.getElementById("leaderboard-list");
        // v4.64: names come from the chain (anyone can submit any string) - render as text only.
        ul.replaceChildren(...top.map(s => {
          const li = document.createElement('li');
          const addr = String(s.player || '');
          li.textContent = `${cleanPlayerName(s.playerName, 'Anonymous')} (${addr.slice(0,6)}…): ${String(s.score)}`;
          return li;
        }));
      } catch (err) {
        console.error("Leaderboard error:", err);
        const li = document.createElement('li');
        li.textContent = 'Leaderboard Error';
        document.getElementById("leaderboard-list").replaceChildren(li);
      }
    }

    async function updatePrizePot() {
      if (!provider) return;
      try {
        const bal = useV2
          ? await new ethers.Contract(leaderboardAddress, lbAbi, provider).prizePot()
          : await new ethers.Contract(usdcAddress, usdcAbi, provider).balanceOf(leaderboardAddress);
        const potEl = document.getElementById("pot-balance"); if (potEl) potEl.innerText = ethers.formatUnits(bal, 6);
      } catch (err) { console.error("Pot error:", err); }
    }

    async function updateUsdcBalance() {
      if (!provider || !userAddress) return;
      try {
        const usdc = new ethers.Contract(usdcAddress, usdcAbi, provider);
        const bal = await usdc.balanceOf(userAddress);
        const raw = ethers.formatUnits(bal, 6);
        const n = Number(raw);
        document.getElementById("usdc-balance").innerText = `USDC: ${Number.isFinite(n) ? n.toFixed(2) : raw}`;
      } catch (err) { console.error("USDC balance error:", err); }
    }

    // v4.64: exact-amount USDC approval. Reads the live lifePrice from the Leaderboard
    // (contract charges amount * lifePrice), checks balance + existing allowance, and if the
    // allowance is short approves EXACTLY this purchase's cost. ERC-20 approve() sets (does not
    // add to) the allowance, so approving the full cost is the exact amount buyLives will pull.
    async function ensureUsdcAllowance(amount) {
      if (!signer || !provider || !userAddress) throw new Error('Connect first');
      const usdc = new ethers.Contract(usdcAddress, usdcAbi, provider);
      const lb = new ethers.Contract(leaderboardAddress, lbAbi, provider);
      // v2 charges the pack price (with discounts); a pack that isn't for sale reverts, so fail early.
      const cost = BigInt(await lb.packPrice(amount));
      if (cost === 0n) throw new Error(`The ${amount}-life pack is not for sale`);
      const balance = BigInt(await usdc.balanceOf(userAddress));
      if (balance < cost) throw new Error(`Not enough USDC: need ${ethers.formatUnits(cost, 6)}, have ${ethers.formatUnits(balance, 6)}`);
      const allowance = BigInt(await usdc.allowance(userAddress, leaderboardAddress));
      // Exact-amount approval is sent together with buyLives (one wallet_sendCalls batch when supported).
      return { cost, needApprove: allowance < cost };
    }

    async function updateAstFacts() {
      if (!provider) return;
      try {
        const token = new ethers.Contract(tokenAddress, tokenAbi, provider);
        const totalMinted = ethers.formatEther(await token.totalSupply());
        const cap = 1e9;
        const available = cap - Number(totalMinted);
        document.getElementById("ast-facts").innerText = `AST Facts: ${totalMinted} minted so far – ${available > 0 ? available + ' left to grind!' : 'Unlimited potential!'} 🚀`;
      } catch (err) {
        console.error("AST facts error:", err);
        document.getElementById("ast-facts").innerText = "AST Facts: Error loading";
      }
    }

    let nextDailyAtMs = 0; // v2: from nextDailyClaimAt() on-chain
    let lastDailyAtMs = 0; // v2: from lastDailyClaim() on-chain (0 = never claimed)
    // "today at 8:37 PM" / "tomorrow at 8:37 PM" / "Fri 8:37 PM", in the player's own time zone
    function fmtWhen(ms) {
      const d = new Date(ms), now = new Date();
      const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const diff = Math.round((day(d) - day(now)) / 86400000);
      if (diff === 0) return 'today at ' + t;
      if (diff === 1) return 'tomorrow at ' + t;
      if (diff === -1) return 'yesterday at ' + t;
      return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + t;
    }
    async function refreshDailyFromChain() {
      if (!useV2 || !provider || !userAddress) return;
      try {
        const c = new ethers.Contract(leaderboardAddress, lbAbi, provider);
        const [next, last] = await Promise.all([c.nextDailyClaimAt(userAddress), c.lastDailyClaim(userAddress).catch(() => 0n)]);
        nextDailyAtMs = Number(next) * 1000;
        lastDailyAtMs = Number(last) * 1000;
      } catch (e) { console.error('nextDailyClaimAt failed', e); }
      updateDailyClaim();
    }
    // coming back to the tab/app (e.g. after a day away, or from the wallet) re-reads the chain
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshDailyFromChain().catch(() => {}); });
    function updateDailyClaim() {
      const now = Date.now();
      const btn = document.getElementById("claim-daily");
      const timer = document.getElementById("daily-timer");
      if (!useV2) { btn.disabled = true; timer.innerText = 'Paused during upgrade'; return; }
      if (!userAddress) { btn.disabled = true; timer.innerText = 'Connect wallet'; return; }
      const timeLeft = nextDailyAtMs - now;
      if (timeLeft > 0) {
        btn.disabled = true;
        const h = Math.floor(timeLeft / 3600000);
        const m = Math.floor((timeLeft % 3600000) / 60000);
        const used = lastDailyAtMs ? `Used ${fmtWhen(lastDailyAtMs)} · ` : '';
        timer.innerText = `${used}Next free life: ${fmtWhen(nextDailyAtMs)} (in ${h}h ${m}m)`;
      } else {
        btn.disabled = false;
        timer.innerText = "Ready!";
      }
    }
    setInterval(updateDailyClaim, 60000);

    // v4.64: only report success when the award tx is confirmed on-chain. Previously the
    // failure was swallowed, a fake local +1 life was shown, and it said "saved on-chain".
    // NOTE: Leaderboard.awardFreeLives is onlyOwner, so this succeeds only for the owner wallet.
    // v5.0: v2 lets any wallet claim its daily life itself (claimDailyLives); v1 was owner-only.
    async function awardFreeLifeOnChain() {
      if (!signer || !contractsConfigured || !userAddress) throw new Error('Connect your wallet first');
      if (!useV2) throw new Error(LEGACY_MSG);
      const before = BigInt(await lbRead().nextDailyClaimAt(userAddress));
      await sendAndConfirm([{ to: leaderboardAddress, data: lbIface().encodeFunctionData('claimDailyLives', []) }],
        async () => BigInt(await lbRead().nextDailyClaimAt(userAddress)) > before, 'Claim daily life');
      const c = new ethers.Contract(leaderboardAddress, lbAbi, provider);
      lives = Number(await c.playerLives(userAddress));
      await updateTopBar();
    }

    document.getElementById("claim-daily").addEventListener("click", async () => {
      const btn = document.getElementById("claim-daily");
      btn.disabled = true;
      setText('daily-timer', 'Submitting…');
      try {
        await awardFreeLifeOnChain();
        await refreshDailyFromChain();
        uiAlert("✅ 1 free life confirmed on-chain!");
      } catch (e) {
        console.error("On-chain daily award failed", e);
        uiAlert("❌ Free life NOT added (nothing was saved): " + shortError(e));
      }
      updateDailyClaim();
    });

    // v5.2: the base.app / wallet.coinbase.com compose deep link is dead (404 in the Coinbase Wallet app).
    function uiToast(msg) {
      const t = document.createElement('div');
      t.textContent = msg;
      t.style.cssText = 'position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 24px);transform:translateX(-50%);z-index:10000;background:#111;color:#32FF9A;border:1px solid #32FF9A;border-radius:8px;padding:10px 16px;font-size:14px;max-width:90vw';
      document.body.appendChild(t); setTimeout(() => t.remove(), 2500);
    }
    function shareText(n) { return `Just scored ${n} in Asteroid Shooter on Base! 🚀 Can you beat me?`; }
    function shareUrl() { return window.location.origin + '/'; }
    async function copyShareLink(n) {
      const txt = `${shareText(n)} ${shareUrl()}`;
      try { await navigator.clipboard.writeText(txt); uiToast('Link copied to clipboard'); return; } catch (e) {}
      try {
        const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove();
        if (ok) return uiToast('Link copied to clipboard');
      } catch (e) {}
      uiAlert(txt);
    }
    async function shareScore(theScore) {
      const n = Number(theScore) || 0;
      const compose = sdk?.actions?.composeCast;
      if (window.__inMiniApp && typeof compose === 'function') {
        try { await withTimeout(compose({ text: shareText(n), embeds: [shareUrl()] }), 8000, 'composeCast'); return; }
        catch (e) { console.warn('[share] composeCast failed', e?.message || e); }
      }
      if (navigator.share) {
        try { await navigator.share({ title: 'Asteroid Shooter', text: shareText(n), url: shareUrl() }); return; }
        catch (e) { if (e && e.name === 'AbortError') return; console.warn('[share] navigator.share failed', e); }
      }
      await copyShareLink(n);
    }
    // v5.11: window.open(..., 'noopener') always returns null, which also navigated the game tab away.
    // In a mini-app host use sdk.actions.openUrl; elsewhere a new tab, falling back to same-tab only if blocked.
    function miniOpenUrl() { const f = sdk?.actions?.openUrl; return window.__inMiniApp && typeof f === 'function' ? f : null; }
    function openExternal(url) {
      const openUrl = miniOpenUrl();
      if (openUrl) { Promise.resolve().then(() => openUrl(url)).catch(() => { location.href = url; }); return; }
      const w = window.open(url, '_blank');
      if (w) { try { w.opener = null; } catch (e) {} } else location.href = url;
    }
    document.getElementById('share-fc-btn').addEventListener('click', () => {
      const n = Number(score) || 0;
      openExternal(`https://farcaster.xyz/~/compose?text=${encodeURIComponent(shareText(n))}&embeds[]=${encodeURIComponent(shareUrl())}`);
    });
    // v5.8: X share must work inside in-app browsers (Base app / Farcaster) which block window.open.
    // Real <a href target=_blank> on a direct tap; mini-app hosts use sdk.actions.openUrl;
    // if nothing happened (page never lost focus), fall back to location.href; text is also copied.
    function xIntentUrl() { const n = Number(score) || 0; return `https://x.com/intent/post?text=${encodeURIComponent(shareText(n) + ' ' + shareUrl())}`; }
    function copyQuiet(txt) { try { navigator.clipboard?.writeText(txt).catch(() => {}); } catch (e) {} }
    const shareXEl = document.getElementById('share-x-btn');
    const refreshXHref = () => { shareXEl.href = xIntentUrl(); };
    shareXEl.addEventListener('pointerdown', refreshXHref);
    shareXEl.addEventListener('focus', refreshXHref);
    shareXEl.addEventListener('click', (ev) => {
      const url = xIntentUrl(); shareXEl.href = url;
      const n = Number(score) || 0; copyQuiet(shareText(n) + ' ' + shareUrl());
      const openUrl = sdk?.actions?.openUrl;
      // v5.11: inside a mini-app host, open the x.com intent via openUrl (no twitter:// scheme).
      if (window.__inMiniApp && typeof openUrl === 'function') {
        ev.preventDefault();
        Promise.resolve().then(() => openUrl(url)).catch(() => { location.href = url; });
        return;
      }
      // v5.10: on phones try the X app scheme first (universal links don't fire from in-app webviews),
      // then fall back to the x.com intent if the page is still visible after ~1.2s.
      if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) {
        ev.preventDefault();
        const appUrl = `twitter://post?message=${encodeURIComponent(shareText(n) + ' ' + shareUrl())}`;
        let left = false; const mark = () => { left = true; };
        // only a real app switch (page hidden) counts; a blur alone can be iOS's 'Open in X?' / error sheet
        window.addEventListener('pagehide', mark, { once: true });
        document.addEventListener('visibilitychange', mark, { once: true });
        try {
          location.href = appUrl;
        } catch (e) {}
        setTimeout(() => {
          window.removeEventListener('pagehide', mark); document.removeEventListener('visibilitychange', mark);
          if (left || document.visibilityState !== 'visible') return;
          if (window.__inMiniApp && typeof openUrl === 'function') Promise.resolve().then(() => openUrl(url)).catch(() => { location.href = url; });
          else { const w = window.open(url, '_blank', 'noopener'); if (!w) location.href = url; }
        }, 1200);
        return;
      }
      // let the native anchor navigation happen; verify it did
      let left = false; const mark = () => { left = true; };
      window.addEventListener('blur', mark, { once: true });
      document.addEventListener('visibilitychange', mark, { once: true });
      setTimeout(() => {
        window.removeEventListener('blur', mark); document.removeEventListener('visibilitychange', mark);
        if (!left && document.visibilityState === 'visible') {
          uiToast('Post text copied — opening X…');
          location.href = url;
        }
      }, 900);
    });
    document.getElementById("share-base-btn").addEventListener("click", () => shareScore(score));

    document.getElementById("return-home-btn").addEventListener("click", () => {
      hideResultsOverlay();
      exitPlayMode();
      if (document.fullscreenElement) document.exitFullscreen();
      document.getElementById('start-game').disabled = false;
    });

    document.getElementById("play-again-btn").addEventListener("click", () => {
      hideResultsOverlay();
      // v5.11: Start Game stays disabled after a successful start, and .click() on a disabled button is a no-op.
      const sb = document.getElementById("start-game");
      sb.disabled = false;
      sb.click();
    });

    function showManualAstImport(reason) {
      const host = document.getElementById('results-ast') || document.body;
      document.getElementById('ast-manual')?.remove();
      const box = document.createElement('div'); box.id = 'ast-manual';
      box.style.cssText = 'margin-top:8px;padding:8px;border:1px solid #F7931A;border-radius:8px;font-size:12px;text-align:left;word-break:break-all;';
      const p = (t) => { const d = document.createElement('div'); d.textContent = t; d.style.margin = '4px 0'; return d; };
      if (reason) box.append(p(reason));
      box.append(p('Import AST manually in your wallet: Base network → Import / Add custom token → paste this address:'));
      const code = document.createElement('code'); code.textContent = tokenAddress; code.style.cssText = 'display:block;color:#F7931A;margin:4px 0;';
      const copy = document.createElement('button'); copy.textContent = 'Copy token address';
      copy.style.cssText = 'padding:6px 12px;font-size:13px;background:#F7931A;color:#000;border:none;border-radius:6px;';
      copy.addEventListener('click', async () => {
        let ok = false;
        try { await navigator.clipboard.writeText(tokenAddress); ok = true; } catch (e) {
          try { const ta = document.createElement('textarea'); ta.value = tokenAddress; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (e2) {}
        }
        copy.textContent = ok ? 'Copied ✓' : 'Select & copy the address above';
      });
      const scan = document.createElement('a'); scan.href = `https://basescan.org/token/${tokenAddress}`; scan.target = '_blank'; scan.rel = 'noopener noreferrer';
      scan.textContent = 'View AST on BaseScan'; scan.style.cssText = 'display:block;margin-top:6px;color:#9cf;';
      box.append(code, copy, p('Symbol: AST · Decimals: 18 · Network: Base'), scan);
      host.append(box);
    }
    async function addASTToMetaMask() {
      const eth = walletEip1193 || window.ethereum || fcProvider;
      if (!eth) return showManualAstImport('No wallet detected.');
      try {
        const added = await withTimeout(eth.request({
          method: 'wallet_watchAsset',
          params: {
            type: 'ERC20',
            options: { address: tokenAddress, symbol: 'AST', decimals: 18, image: location.origin + '/icon.png' }
          }
        }), 20000, 'wallet_watchAsset');
        if (added === false) return showManualAstImport('The wallet did not add AST.');
        uiToast ? uiToast('✅ AST added to your wallet') : uiAlert('✅ AST added to your wallet');
        showManualAstImport('If AST still does not show, your wallet may need it imported manually:');
      } catch (err) {
        console.warn('[watchAsset]', err?.code, err?.message || err);
        showManualAstImport(err?.code === 4001 ? 'Request cancelled.' : 'Your wallet does not support adding tokens from apps.');
      }
    }

    // v5.11: task lives are LeaderboardV2.claimLifeGrant vouchers from /api/grant (server-side check, once per
    // wallet per task, enforced on-chain by grantUsed). Only tasks with a real check are wired (see docs/TASK-VERIFICATION.md).
    // grantId 2 (old Base App follow) is retired. 1 (X) is click-through: opening the link gets a server ticket that
    // /api/grant redeems after ~10 s. 3 (Accumulator) and 4 (Keep) are verified server-side against each app's status API.
    const TASK_KEYS = { 1: 'x', 3: 'accumulator', 4: 'keep' };
    const CLICK_TASKS = { 1: true };
    // v5.13: click-through tickets survive leaving the app / reloads: localStorage, keyed by wallet + task.
    const TICKET_TTL_MS = 3600 * 1000 - 60 * 1000; // server accepts tickets up to 1 h old
    const ticketKey = (id) => `ast:ticket:${String(userAddress).toLowerCase()}:${id}`;
    const clickTickets = new Proxy({}, {
      get(_, k) {
        try {
          const t = JSON.parse(localStorage.getItem(k) || 'null');
          if (!t || !t.ticket || Date.now() - t.issuedAt > TICKET_TTL_MS) { localStorage.removeItem(k); return undefined; }
          return t;
        } catch (e) { return undefined; }
      },
      set(_, k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} return true; },
      deleteProperty(_, k) { try { localStorage.removeItem(k); } catch (e) {} return true; },
    });
    async function startClickTicket(taskId) {
      if (!userAddress || !CLICK_TASKS[taskId]) return null;
      const cur = clickTickets[ticketKey(taskId)];
      if (cur) return cur;
      try {
        const r = await withTimeout(fetch(ECONOMY.GRANT_API, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ player: userAddress, task: TASK_KEYS[taskId], action: 'start' }) }), 15000, 'Task start');
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ticket) throw new Error(j.error || `HTTP ${r.status}`);
        const issuedAt = Date.now();
        const t = { ticket: j.ticket, issuedAt, readyAt: issuedAt + (Number(j.waitSeconds) || 10) * 1000 + 1500 };
        clickTickets[ticketKey(taskId)] = t;
        return t;
      } catch (e) { console.warn('[task] start failed', e?.message); return null; }
    }
    function countdown(taskId, buttonId) {
      const btn = document.getElementById(buttonId), t = clickTickets[ticketKey(taskId)];
      if (!btn || !t || btn.innerText === 'Completed') return;
      const left = Math.ceil((t.readyAt - Date.now()) / 1000);
      if (left > 0) { btn.disabled = true; btn.innerText = `Claim life (ready in ${left}s)`; setTimeout(() => countdown(taskId, buttonId), 1000); }
      else { btn.disabled = false; btn.innerText = 'Claim Life'; }
      updateTaskHints();
    }
    function updateTaskHints() {
      const hint = document.getElementById('task-x-hint'), btn = document.getElementById('task-x');
      if (hint) hint.style.display = userAddress && clickTickets[ticketKey(1)] && btn && btn.innerText !== 'Completed' ? 'block' : 'none';
    }
    function resumeClickTasks() {
      if (!userAddress) return;
      for (const [id, btnId] of TASK_BUTTONS) if (CLICK_TASKS[id] && clickTickets[ticketKey(id)]) countdown(id, btnId);
    }
    // Coming back from X (tab switch / app switch / bfcache restore) refreshes the countdown + hint.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeClickTasks(); });
    window.addEventListener('pageshow', resumeClickTasks);
    // Open an outbound link WITHOUT ever navigating the game window. Mini-app hosts: sdk.actions.openUrl (overlay /
    // external browser). Elsewhere: window.open(_blank). If the browser refuses a new window (some wallet webviews),
    // show the link instead of replacing the game.
    function openOutsideGame(url) {
      const openUrl = window.__inMiniApp && sdk?.actions?.openUrl;
      if (typeof openUrl === 'function') { Promise.resolve().then(() => openUrl(url)).catch((e) => { console.warn('[link] openUrl failed', e?.message); showLinkFallback(url); }); return; }
      let w = null;
      try { w = window.open(url, '_blank'); } catch (e) {}
      if (w) { try { w.opener = null; } catch (e) {} return; }
      showLinkFallback(url);
    }
    function showLinkFallback(url) {
      uiAlert('Your browser blocked opening X in a new window. Open ' + url + ' in your X app or browser, then come back here: your claim timer keeps running.');
    }
    // Opening the X / Keep link (directly, or via the Claim button) starts that task's ticket.
    // v5.14: on iOS / in wallet in-app browsers (Coinbase Wallet) window.open and https x.com links go through Safari,
    // so iOS's back link in X says "Safari". Open the X app's own scheme from the game window instead: iOS then shows
    // "◀ Coinbase Wallet". twitter:// is what the X app registers (x:// is tried once as a fallback); only if neither
    // app scheme leaves the page within ~1.5 s is the https intent opened, in a NEW window, never in the game window.
    const X_APP_URLS = ['twitter://user?screen_name=kevinmm8222', 'x://user?screen_name=kevinmm8222'];
    function useAppScheme() {
      if (window.__inMiniApp) return false; // Base app / Farcaster: sdk.actions.openUrl path unchanged
      const ua = navigator.userAgent || '';
      const iOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
      const mobile = iOS || /Android|Mobi/i.test(ua);
      // desktop Coinbase extension also sets isCoinbaseWallet, so only count it on mobile
      const walletBrowser = mobile && (/CoinbaseWallet|CoinbaseBrowser|Coinbase|BaseApp/i.test(ua) || !!window.ethereum?.isCoinbaseWallet);
      return iOS || walletBrowser;
    }
    function tryAppSchemes(urls, httpsUrl) {
      if (!urls.length) { openOutsideGame(httpsUrl); return; } // app not installed: https in a new window
      let left = false;
      const gone = () => { if (document.visibilityState === 'hidden') left = true; };
      const blur = () => { left = true; };
      document.addEventListener('visibilitychange', gone); window.addEventListener('pagehide', blur); window.addEventListener('blur', blur);
      try { window.__navigateApp ? window.__navigateApp(urls[0]) : (location.href = urls[0]); } catch (e) { console.warn('[x] scheme failed', e?.message); }
      setTimeout(() => {
        document.removeEventListener('visibilitychange', gone); window.removeEventListener('pagehide', blur); window.removeEventListener('blur', blur);
        if (!left) { console.log('[x] app did not open via', urls[0]); tryAppSchemes(urls.slice(1), httpsUrl); }
      }, 1500);
    }
    document.addEventListener('click', async (ev) => {
      const a = ev.target.closest && ev.target.closest('a[data-task]');
      if (!a) return;
      ev.preventDefault(); // the game window is never navigated to the https page
      const id = Number(a.dataset.task), btnId = TASK_BUTTONS.find(([i]) => i === id)?.[1];
      if (!(id === 1 && useAppScheme())) {
        openOutsideGame(a.href);
        if (userAddress) startClickTicket(id).then((t) => { if (t) countdown(id, btnId); });
        return;
      }
      // Start + persist the claim ticket BEFORE leaving for the X app (localStorage survives the app switch / reload).
      if (userAddress) { const t = await withTimeout(startClickTicket(id), 4000, 'Task start').catch(() => null); if (t) countdown(id, btnId); }
      tryAppSchemes(X_APP_URLS, a.href);
    });
    const TASK_BUTTONS = [[1, 'task-x'], [3, 'task-accumulator'], [4, 'task-keep']];
    function markTaskDone(buttonId) {
      const btn = document.getElementById(buttonId);
      if (btn) { btn.innerText = 'Completed'; btn.disabled = true; btn.style.opacity = '0.6'; }
    }
    async function claimOneTimeTask(taskId, buttonId) {
      if (!useV2) return uiAlert(LEGACY_MSG);
      const task = TASK_KEYS[taskId];
      if (!task) return uiAlert("This task can't be verified automatically yet, so it has no reward for now. Claim your daily free life meanwhile!");
      if (!signer || !userAddress) return uiAlert('Connect your wallet first (use the same wallet you used in that app).');
      const btn = document.getElementById(buttonId);
      if (CLICK_TASKS[taskId] && !clickTickets[ticketKey(taskId)]) {
        // First tap: open the link (synchronously, inside the tap, so popups/openUrl are allowed), then count down.
        const a = document.querySelector(`a[data-task="${taskId}"]`);
        if (a) a.click(); else startClickTicket(taskId).then(() => countdown(taskId, buttonId));
        if (btn) { btn.disabled = true; btn.innerText = 'Opening…'; }
        return;
      }
      if (CLICK_TASKS[taskId] && clickTickets[ticketKey(taskId)].readyAt > Date.now()) return countdown(taskId, buttonId);
      if (btn) { btn.disabled = true; btn.innerText = 'Checking…'; }
      try {
        if (await lbRead().grantUsed(userAddress, taskId)) { markTaskDone(buttonId); return uiAlert("You've already claimed this task with this wallet."); }
        const r = await withTimeout(fetch(ECONOMY.GRANT_API, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ player: userAddress, task, ticket: clickTickets[ticketKey(taskId)]?.ticket }) }), 20000, 'Task check');
        const g = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(g.error || `HTTP ${r.status}`);
        if (btn) btn.innerText = 'Confirm in wallet…';
        const livesBefore = BigInt(await lbRead().playerLives(userAddress));
        await sendAndConfirm([{ to: leaderboardAddress, data: lbIface().encodeFunctionData('claimLifeGrant', [g.amount, g.grantId, g.deadline, g.signature]) }],
          async () => BigInt(await lbRead().grantUsed(userAddress, taskId)), 'Claim task life');
        lives = Number(await lbRead().playerLives(userAddress));
        await updateTopBar();
        markTaskDone(buttonId);
        if (CLICK_TASKS[taskId]) delete clickTickets[ticketKey(taskId)];
        updateTaskHints();
        uiAlert(`✅ ${Number(BigInt(lives) - livesBefore) || 1} free life confirmed on-chain!`);
      } catch (e) {
        console.error('Task claim failed', e);
        if (/open the link|expired|invalid ticket/i.test(String(e?.message))) delete clickTickets[ticketKey(taskId)];
        if (btn) { btn.innerText = 'Claim Life'; btn.disabled = false; }
        uiAlert('❌ Free life NOT added (nothing was saved): ' + shortError(e));
      }
    }
    async function refreshTasksFromChain() {
      if (!useV2 || !provider || !userAddress) return;
      for (const [id, btnId] of TASK_BUTTONS) {
        try { if (await lbRead().grantUsed(userAddress, id)) { markTaskDone(btnId); if (CLICK_TASKS[id]) delete clickTickets[ticketKey(id)]; } } catch (e) {}
      }
      resumeClickTasks(); // e.g. back from X after a reload: "Claim life (ready in Ns)" / "Claim Life" + hint
      updateTaskHints();
    }
    // v5.11: outbound links. Normal browsers keep the link's own behaviour (new tab for follow links, same tab
    // for More apps). Inside a Base / Farcaster mini-app host, webviews block or trap these, so use the SDK.
    document.addEventListener('click', (ev) => {
      const a = ev.target.closest && ev.target.closest('a[data-ext]');
      if (!a || a.dataset.task || !window.__inMiniApp || !sdk?.actions) return; // task links: openOutsideGame
      const url = a.href;
      const openMini = sdk.actions.openMiniApp, openUrl = sdk.actions.openUrl;
      if (a.dataset.ext === 'miniapp' && typeof openMini === 'function') {
        ev.preventDefault();
        Promise.resolve().then(() => openMini({ url })).catch(() => (typeof openUrl === 'function' ? openUrl(url) : (location.href = url)));
      } else if (typeof openUrl === 'function') {
        ev.preventDefault();
        Promise.resolve().then(() => openUrl(url)).catch(() => { location.href = url; });
      }
    });

    // v4.64: wired here instead of inline onclick="" attributes (CSP-friendly)
    TASK_BUTTONS.forEach(([id, btnId]) => {
      const b = document.getElementById(btnId);
      if (b) b.addEventListener('click', () => claimOneTimeTask(id, btnId));
    });

    // v5.11: task completion now comes from the chain (grantUsed) after connect, not localStorage.
    function loadCompletedTasks() {}

    document.addEventListener('DOMContentLoaded', () => {
      loadCompletedTasks();
      updateDailyClaim();
      connectWallet(true); // v5.13: restore an already-authorised wallet without a prompt
    });
  