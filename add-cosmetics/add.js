// Owner-only helper to add or update themed cosmetic items to CosmeticShop on Base Mainnet (8453).
// Works with EIP-7702 delegated accounts / smart wallets (batched via wallet_sendCalls) and plain EOAs (sequential fallback).
(() => {
  'use strict';
  const { ethers } = window;
  const CHAIN_ID = 8453n;
  const SHOP = '0xa015b179dAcC052502C0c75A03e4e2150CC8c822';
  const REQUIRED_OWNER = '0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30';
  const BATCH_SIZE = 15; // 30 items -> 2 batches on EIP-5792 / EIP-7702 wallets
  const SHOP_ABI = [
    'function owner() view returns (address)',
    'function setItem(uint256 itemId, uint8 category, uint256 price, bool active) external',
    'function itemInfo(uint256 itemId) view returns (uint8 category, uint256 price, bool active)',
  ];
  const CAT_NAMES = { 1: 'Ship', 2: 'Laser', 3: 'Shield', 7: 'Laser Sound', 8: 'Asteroid', 9: 'Explosion Sound' };

  const NEW_ITEMS = [
    // Silly & Holiday Ships (cat 1)
    { id: 6,   category: 1, name: 'Rubber Duck Fighter',    theme: 'Silly',     priceAst: 450  },
    { id: 7,   category: 1, name: 'Disco Cruiser',          theme: 'Silly',     priceAst: 750  },
    { id: 8,   category: 1, name: "Santa's Sleigh",         theme: 'Holiday',   priceAst: 1200 },
    { id: 9,   category: 1, name: 'Candy Cane Interceptor', theme: 'Holiday',   priceAst: 1800 },
    // Silly & Holiday Lasers (cat 2)
    { id: 105, category: 2, name: 'Bubble Blaster',         theme: 'Silly',     priceAst: 400  },
    { id: 106, category: 2, name: 'Rainbow Confetti',       theme: 'Silly',     priceAst: 700  },
    { id: 107, category: 2, name: 'Candy Cane Beam',        theme: 'Holiday',   priceAst: 900  },
    { id: 108, category: 2, name: 'Snowflake Lance',        theme: 'Holiday',   priceAst: 1500 },
    // Silly & Holiday Shields (cat 3)
    { id: 204, category: 3, name: 'Soap Bubble',            theme: 'Silly',     priceAst: 450  },
    { id: 205, category: 3, name: 'Disco Strobe',           theme: 'Silly',     priceAst: 800  },
    { id: 206, category: 3, name: 'Holly Wreath',           theme: 'Holiday',   priceAst: 1100 },
    { id: 207, category: 3, name: 'Snowglobe Aura',         theme: 'Holiday',   priceAst: 1600 },
    // Laser Sounds (cat 7): recorded samples. 301-314 reused (same category & price on-chain), 315 new.
    { id: 301, category: 7, name: 'Pulse Blaster',          theme: 'Realistic', priceAst: 15   },
    { id: 302, category: 7, name: 'Retro Laser',            theme: 'Realistic', priceAst: 50   },
    { id: 303, category: 7, name: 'Plasma Cannon',          theme: 'Realistic', priceAst: 120  },
    { id: 304, category: 7, name: 'Starfighter',            theme: 'Realistic', priceAst: 220  },
    { id: 305, category: 7, name: 'Hyperion Heavy',         theme: 'Realistic', priceAst: 350  },
    { id: 306, category: 7, name: 'Rubber Duck',            theme: 'Silly',     priceAst: 400  },
    { id: 307, category: 7, name: 'Cartoon Boing',          theme: 'Silly',     priceAst: 550  },
    { id: 308, category: 7, name: 'Kazoo',                  theme: 'Silly',     priceAst: 700  },
    { id: 309, category: 7, name: 'Cat Meow',               theme: 'Silly',     priceAst: 850  },
    { id: 310, category: 7, name: 'Slide Whistle',          theme: 'Silly',     priceAst: 1000 },
    { id: 311, category: 7, name: 'Sleigh Bells',           theme: 'Holiday',   priceAst: 750  },
    { id: 312, category: 7, name: 'Snowball Throw',         theme: 'Holiday',   priceAst: 1100 },
    { id: 313, category: 7, name: 'Jingle Bells',           theme: 'Holiday',   priceAst: 1500 },
    { id: 314, category: 7, name: 'Santa Ho-Ho-Ho',         theme: 'Holiday',   priceAst: 2000 },
    { id: 315, category: 7, name: 'Christmas Bells',        theme: 'Holiday',   priceAst: 1300 },
    // Asteroid Explosion Sounds (new cat 9)
    { id: 501, category: 9, name: 'Rock Blast',             theme: 'Realistic', priceAst: 25   },
    { id: 502, category: 9, name: 'Pickaxe Crack',          theme: 'Realistic', priceAst: 60   },
    { id: 503, category: 9, name: 'Meteor Impact',          theme: 'Realistic', priceAst: 140  },
    { id: 504, category: 9, name: 'Deep Boom',              theme: 'Realistic', priceAst: 240  },
    { id: 505, category: 9, name: 'Thunderous Blast',       theme: 'Realistic', priceAst: 350  },
    { id: 506, category: 9, name: 'Duck Squeak Burst',      theme: 'Silly',     priceAst: 400  },
    { id: 507, category: 9, name: 'Balloon Pop',            theme: 'Silly',     priceAst: 550  },
    { id: 508, category: 9, name: 'Cartoon Splat',          theme: 'Silly',     priceAst: 700  },
    { id: 509, category: 9, name: 'Whoopee Cushion',        theme: 'Silly',     priceAst: 850  },
    { id: 510, category: 9, name: 'Dog Woof-Woof',          theme: 'Silly',     priceAst: 1000 },
    { id: 511, category: 9, name: 'Sleigh Bell Burst',      theme: 'Holiday',   priceAst: 750  },
    { id: 512, category: 9, name: 'Snow Crunch',            theme: 'Holiday',   priceAst: 1100 },
    { id: 513, category: 9, name: 'Ice Shatter',            theme: 'Holiday',   priceAst: 1400 },
    { id: 514, category: 9, name: 'Nutcracker Crunch',      theme: 'Holiday',   priceAst: 1700 },
    { id: 515, category: 9, name: 'Santa Ho Ho Ho',         theme: 'Holiday',   priceAst: 2000 },
    // Asteroid Skins (cat 8): 401-404 reused, 405-414 new
    { id: 405, category: 8, name: 'Ice Comets',             theme: 'Realistic', priceAst: 50   },
    { id: 406, category: 8, name: 'Molten Lava Rocks',      theme: 'Realistic', priceAst: 120  },
    { id: 407, category: 8, name: 'Iron Meteors',           theme: 'Realistic', priceAst: 220  },
    { id: 408, category: 8, name: 'Crystal Geodes',         theme: 'Realistic', priceAst: 350  },
    { id: 401, category: 8, name: 'Rubber Ducks',           theme: 'Silly',     priceAst: 500  },
    { id: 409, category: 8, name: 'Frosted Donuts',         theme: 'Silly',     priceAst: 650  },
    { id: 410, category: 8, name: 'Smiley Faces',           theme: 'Silly',     priceAst: 800  },
    { id: 402, category: 8, name: 'Disco Balls',            theme: 'Silly',     priceAst: 900  },
    { id: 411, category: 8, name: 'Pizza Slices',           theme: 'Silly',     priceAst: 1000 },
    { id: 412, category: 8, name: 'Christmas Ornaments',    theme: 'Holiday',   priceAst: 900  },
    { id: 403, category: 8, name: 'Gingerbread Men',        theme: 'Holiday',   priceAst: 1200 },
    { id: 413, category: 8, name: 'Wrapped Presents',       theme: 'Holiday',   priceAst: 1500 },
    { id: 404, category: 8, name: 'Snowmen',                theme: 'Holiday',   priceAst: 1800 },
    { id: 414, category: 8, name: 'Christmas Trees',        theme: 'Holiday',   priceAst: 2000 },
  ];

  const $ = (id) => document.getElementById(id);
  // batchMaxCount: 1 keeps ethers from bundling JSON-RPC requests (Base public RPC allows ~25 req/s per batch).
  const readRpc = new ethers.JsonRpcProvider('https://mainnet.base.org', { chainId: 8453, name: 'base' }, { staticNetwork: true, batchMaxCount: 1 });
  const shopIface = new ethers.Interface(SHOP_ABI);

  // All reads (owner + every new item's itemInfo) go through Multicall3 in ONE eth_call, so the page never
  // trips Base public RPC's per-second request limit.
  const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
  const mcIface = new ethers.Interface([
    'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
  ]);
  const READ_RETRIES = 5;
  const READ_BACKOFF_MS = [600, 1200, 2400, 4000, 6000];
  const CONFIRM_TIMEOUT_MS = 300_000; // keep polling up to 5 minutes after each batch
  const CONFIRM_POLL_MS = 3000;
  const RETRY_HINT = 'Tap "Refresh On-Chain Status", then tap "Add All" again. Items already live are skipped automatically.';

  let walletReader = null; // read-only BrowserProvider over the connected wallet (fallback for reads)

  let account = null;
  let onChainOwner = REQUIRED_OWNER;
  let liveMap = new Map(); // id -> boolean (true when category, price, active all match)
  let stateLoaded = false; // true once a full Multicall3 read succeeded
  let busy = false;

  const setStatus = (t, ok) => {
    const s = $('status');
    s.textContent = t;
    s.className = 'box ' + (ok === undefined ? '' : ok ? 'ok' : 'bad');
  };
  const log = (t) => {
    const d = document.createElement('div');
    d.textContent = new Date().toLocaleTimeString() + ' ' + t;
    $('log').prepend(d);
  };
  const errText = (e) => e?.shortMessage || e?.info?.error?.message || e?.data?.message || e?.reason || e?.message || String(e);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isOwnerConnected = () => !!account && account.toLowerCase() === REQUIRED_OWNER.toLowerCase() && account.toLowerCase() === onChainOwner.toLowerCase();

  function updateButtons() {
    const pending = NEW_ITEMS.filter((it) => !liveMap.get(it.id));
    const pendingVis = pending.filter((it) => it.category !== 7 && it.category !== 9);
    const pendingSnd = pending.filter((it) => it.category === 7 || it.category === 9);
    // Signing needs the owner wallet AND a successful on-chain read, so we never re-send items blindly.
    const ok = isOwnerConnected() && !busy && stateLoaded;

    $('add-all').disabled = !ok || pending.length === 0;
    $('add-all').textContent = !stateLoaded
      ? '2. Add All Pending Items'
      : pending.length
      ? '2. Add All ' + pending.length + ' Pending Items'
      : 'All ' + NEW_ITEMS.length + ' Items Live On-Chain ✓';
    $('add-visuals').disabled = !ok || pendingVis.length === 0;
    $('add-visuals').textContent = 'Visuals Only (' + pendingVis.length + ' pending)';
    $('add-sounds').disabled = !ok || pendingSnd.length === 0;
    $('add-sounds').textContent = 'Sounds Only (' + pendingSnd.length + ' pending)';

    const warn = $('owner-warn');
    if (account && !isOwnerConnected()) {
      warn.hidden = false;
      warn.textContent = 'Wrong wallet connected: ' + account + '. You MUST connect owner wallet ' + REQUIRED_OWNER + ' to sign. All signing buttons are disabled.';
    } else {
      warn.hidden = true;
    }
  }

  function renderTable() {
    const tb = $('items-body');
    tb.innerHTML = '';
    let liveCount = 0;
    for (const it of NEW_ITEMS) {
      const isLive = !!liveMap.get(it.id);
      if (isLive) liveCount++;
      const tr = tb.insertRow();
      tr.insertCell().textContent = String(it.id);
      tr.insertCell().textContent = CAT_NAMES[it.category] || String(it.category);
      tr.insertCell().textContent = it.name;
      tr.insertCell().textContent = it.theme;
      tr.insertCell().textContent = it.priceAst.toLocaleString() + ' AST';
      const st = tr.insertCell();
      const pill = document.createElement('span');
      pill.className = 'pill ' + (isLive ? 'live' : 'pending');
      pill.textContent = isLive ? 'Live ✓' : 'Pending';
      st.appendChild(pill);
    }
    $('summary').textContent = !stateLoaded
      ? 'Item statuses not loaded yet. Tap "Refresh On-Chain Status".'
      : liveCount + ' / ' + NEW_ITEMS.length + ' new items configured on Base. ' +
      (NEW_ITEMS.length - liveCount) + ' remaining.';
    updateButtons();
  }

  const isRateLimited = (e) => {
    const code = e?.info?.error?.code ?? e?.error?.code ?? e?.code;
    const txt = [e?.message, e?.shortMessage, e?.info?.error?.message, e?.error?.message, e?.info?.responseStatus].filter(Boolean).join(' ');
    return code === -32007 || code === 429 || code === -32005 || /rate.?limit|request limit|too many requests|\b429\b/i.test(txt);
  };
  const isTransient = (e) => isRateLimited(e) || /timeout|network|SERVER_ERROR|TIMEOUT|failed to fetch|ECONN/i.test(String(e?.code) + ' ' + String(e?.message || ''));

  // One eth_call to Multicall3: owner() + itemInfo(id) for each of the 30 new items.
  async function readAllVia(provider) {
    const calls = [{ target: SHOP, allowFailure: false, callData: shopIface.encodeFunctionData('owner', []) }];
    for (const it of NEW_ITEMS) calls.push({ target: SHOP, allowFailure: false, callData: shopIface.encodeFunctionData('itemInfo', [it.id]) });
    const raw = await provider.call({ to: MULTICALL3, data: mcIface.encodeFunctionData('aggregate3', [calls]) });
    const [results] = mcIface.decodeFunctionResult('aggregate3', raw);
    if (results.length !== calls.length) throw new Error('Multicall3 returned ' + results.length + ' results, expected ' + calls.length);
    for (const r of results) if (!r.success) throw new Error('A Multicall3 sub-call to CosmeticShop failed');
    const owner = ethers.getAddress(shopIface.decodeFunctionResult('owner', results[0].returnData)[0]);
    const live = new Map();
    NEW_ITEMS.forEach((it, idx) => {
      const [cat, price, active] = shopIface.decodeFunctionResult('itemInfo', results[idx + 1].returnData);
      const expectedPrice = ethers.parseEther(String(it.priceAst));
      live.set(it.id, active && Number(cat) === it.category && BigInt(price) === expectedPrice);
    });
    return { owner, live };
  }

  // Reads everything with retry + backoff on rate limits / transient RPC errors; falls back to the
  // connected wallet's provider if the public RPC keeps failing. Throws if every attempt fails.
  async function readAll() {
    const providers = [{ name: 'Base public RPC', p: readRpc }];
    if (walletReader) providers.push({ name: 'wallet provider', p: walletReader });
    let lastErr = null;
    for (const src of providers) {
      for (let attempt = 0; attempt <= READ_RETRIES; attempt++) {
        try {
          return await readAllVia(src.p);
        } catch (e) {
          lastErr = e;
          if (attempt === READ_RETRIES || !isTransient(e)) break;
          await sleep(READ_BACKOFF_MS[attempt] || 6000);
        }
      }
    }
    throw lastErr || new Error('read failed');
  }

  // Returns true if the fresh state was loaded, false if the read failed (previous state kept).
  async function refreshState(opts) {
    const quiet = !!(opts && opts.quiet);
    try {
      const { owner, live } = await readAll();
      onChainOwner = owner;
      liveMap = live;
      stateLoaded = true;
      renderTable();
      if (!quiet && !account) setStatus('Loaded on-chain state. Connect owner wallet ' + REQUIRED_OWNER + ' on Base.', undefined);
      return true;
    } catch (e) {
      renderTable();
      if (!quiet) setStatus('Could not read CosmeticShop on Base right now (' + errText(e) + '). Tap "Refresh On-Chain Status" to try again.', false);
      return false;
    }
  }

  async function ensureBase() {
    const cid = await window.ethereum.request({ method: 'eth_chainId' });
    if (BigInt(cid) === CHAIN_ID) return;
    try {
      await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] });
    } catch (e) {
      throw new Error('Switch your wallet to Base Mainnet (chainId 8453) and try again.');
    }
  }

  async function connect() {
    if (!window.ethereum) { setStatus('No wallet found. Open this page in MetaMask, Coinbase Wallet, or Base app.', false); return; }
    try {
      await ensureBase();
      const accs = await window.ethereum.request({ method: 'eth_requestAccounts' });
      account = ethers.getAddress(accs[0]);
      try { walletReader = new ethers.BrowserProvider(window.ethereum, { chainId: 8453, name: 'base' }, { staticNetwork: true }); } catch (e) { walletReader = null; }
      if (!stateLoaded) await refreshState({ quiet: true });
      if (isOwnerConnected()) {
        setStatus('Connected as owner ' + account + ' on Base Mainnet.', true);
        log('Connected owner wallet: ' + account);
      } else {
        setStatus('Connected ' + account + ' (NOT the shop owner). Signing disabled.', false);
        log('Warning: connected non-owner wallet ' + account);
      }
      updateButtons();
    } catch (e) {
      setStatus('Connect failed: ' + errText(e), false);
    }
  }

  // Polls the Multicall3 read until every item in this batch is live. Tolerant: read errors are retried,
  // progress is shown the whole time, and a timeout returns false (caller shows clear next steps).
  async function waitItemsLive(items, label) {
    const start = Date.now();
    const deadline = start + CONFIRM_TIMEOUT_MS;
    let checks = 0;
    let readFails = 0;
    while (Date.now() < deadline) {
      checks++;
      const ok = await refreshState({ quiet: true });
      if (!ok) readFails++;
      const liveCount = items.filter((it) => liveMap.get(it.id)).length;
      if (ok && liveCount === items.length) return true;
      const secs = Math.round((Date.now() - start) / 1000);
      setStatus('Waiting for Base to confirm ' + label + ': ' + liveCount + '/' + items.length + ' items live so far (' +
        secs + 's, check #' + checks + (readFails ? ', ' + readFails + ' read hiccup' + (readFails === 1 ? '' : 's') + ' retried' : '') +
        '). Keep this page open…');
      await sleep(CONFIRM_POLL_MS);
    }
    return false;
  }

  async function sendBatch(items, label) {
    const calls = items.map((it) => ({
      to: SHOP,
      data: shopIface.encodeFunctionData('setItem', [it.id, it.category, ethers.parseEther(String(it.priceAst)), true]),
    }));
    // Try EIP-5792 wallet_sendCalls first (ideal for EIP-7702 / smart accounts)
    try {
      const res = await window.ethereum.request({
        method: 'wallet_sendCalls',
        params: [{ version: '2.0.0', chainId: '0x2105', from: account, atomicRequired: false, calls }],
      });
      log('Submitted batch of ' + items.length + ' items via wallet_sendCalls (' + (typeof res === 'string' ? res : res?.id || 'sent') + ')');
      const ok = await waitItemsLive(items, label);
      if (!ok) { const e = new Error('CONFIRM_TIMEOUT'); e.confirmTimeout = true; throw e; }
      return;
    } catch (e) {
      const msg = String(e?.message || '');
      const rejected = e?.code === 4001 || /reject|denied|cancel/i.test(msg);
      if (rejected) throw e;
      const unsupported = e?.code === 4200 || e?.code === -32601 || /not supported|unsupported|unknown method|does not exist/i.test(msg);
      if (!unsupported) throw e;
      log('wallet_sendCalls not supported by this wallet; sending ' + items.length + ' sequential transactions…');
    }
    // Sequential fallback for standard EOAs
    const wp = new ethers.BrowserProvider(window.ethereum);
    const signer = await wp.getSigner();
    const shopWrite = new ethers.Contract(SHOP, SHOP_ABI, signer);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const nth = NEW_ITEMS.length - NEW_ITEMS.filter((x) => !liveMap.get(x.id)).length + 1;
      setStatus('Confirm item #' + it.id + ' ' + it.name + ' (' + it.priceAst + ' AST), transaction ' + (i + 1) + '/' + items.length + ' of this group (' +
        Math.min(nth, NEW_ITEMS.length) + '/' + NEW_ITEMS.length + ' new items live so far)…');
      const tx = await shopWrite.setItem(it.id, it.category, ethers.parseEther(String(it.priceAst)), true);
      log('Sent tx for #' + it.id + ' ' + it.name + ': ' + tx.hash);
      const rcpt = await tx.wait(1);
      if (rcpt && rcpt.status === 0) throw new Error('Transaction for #' + it.id + ' ' + it.name + ' failed on Base.');
      // Confirm through the same Multicall3 read used everywhere else.
      const ok = await waitItemsLive([it], 'item ' + (i + 1) + '/' + items.length);
      if (!ok) { const e = new Error('CONFIRM_TIMEOUT'); e.confirmTimeout = true; throw e; }
    }
  }

  async function runAdd(filterFn) {
    if (!isOwnerConnected()) { setStatus('Only owner ' + REQUIRED_OWNER + ' can add items.', false); return; }
    if (!stateLoaded && !(await refreshState({ quiet: true }))) {
      setStatus('Could not read the current item status from Base, so nothing was sent. Tap "Refresh On-Chain Status" and try again.', false);
      return;
    }
    const pending = NEW_ITEMS.filter((it) => !liveMap.get(it.id) && filterFn(it));
    if (!pending.length) { setStatus('All selected items are already live!', true); return; }
    busy = true;
    updateButtons();
    try {
      await ensureBase();
      for (let i = 0; i < pending.length; i += BATCH_SIZE) {
        const chunk = pending.slice(i, i + BATCH_SIZE);
        const batchNum = Math.floor(i / BATCH_SIZE) + 1;
        const totalBatches = Math.ceil(pending.length / BATCH_SIZE);
        setStatus('Confirm batch ' + batchNum + '/' + totalBatches + ' (' + chunk.length + ' items) in your wallet…');
        await sendBatch(chunk, 'batch ' + batchNum + '/' + totalBatches);
      }
      await refreshState();
      setStatus('Done! Selected items are live on CosmeticShop.', true);
    } catch (e) {
      await refreshState({ quiet: true });
      const liveNow = NEW_ITEMS.filter((it) => liveMap.get(it.id)).length;
      if (e?.confirmTimeout) {
        setStatus('Still waiting: Base has not shown every item from this batch as live after 5 minutes (' +
          (stateLoaded ? liveNow + '/' + NEW_ITEMS.length + ' new items live' : 'status could not be read') + '). ' + RETRY_HINT, false);
        log('Confirmation timed out. ' + RETRY_HINT);
      } else {
        setStatus('Stopped: ' + errText(e) + (stateLoaded ? ' (' + liveNow + '/' + NEW_ITEMS.length + ' new items live.) ' : ' ') + RETRY_HINT, false);
        log('Error: ' + errText(e));
      }
    } finally {
      busy = false;
      updateButtons();
    }
  }

  $('connect').addEventListener('click', connect);
  $('add-all').addEventListener('click', () => runAdd(() => true));
  $('add-visuals').addEventListener('click', () => runAdd((it) => it.category !== 7 && it.category !== 9));
  $('add-sounds').addEventListener('click', () => runAdd((it) => it.category === 7 || it.category === 9));
  $('refresh').addEventListener('click', refreshState);

  if (window.ethereum?.on) {
    window.ethereum.on('accountsChanged', (accs) => {
      account = accs && accs[0] ? ethers.getAddress(accs[0]) : null;
      updateButtons();
      if (account && isOwnerConnected()) setStatus('Connected as owner ' + account + ' on Base Mainnet.', true);
      else if (account) setStatus('Connected ' + account + ' (NOT the shop owner). Signing disabled.', false);
    });
  }

  refreshState();
})();
