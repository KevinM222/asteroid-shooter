// Owner-only helper to add the 30 themed cosmetic items to CosmeticShop on Base Mainnet (8453).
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
  const CAT_NAMES = { 1: 'Ship', 2: 'Laser', 3: 'Shield', 7: 'Sound', 8: 'Asteroid' };

  const NEW_ITEMS = [
    // Silly & Holiday Ships (cat 1)
    { id: 6,   category: 1, name: 'Rubber Duck Fighter',    theme: 'Silly',   priceAst: 450  },
    { id: 7,   category: 1, name: 'Disco Cruiser',          theme: 'Silly',   priceAst: 750  },
    { id: 8,   category: 1, name: "Santa's Sleigh",         theme: 'Holiday', priceAst: 1200 },
    { id: 9,   category: 1, name: 'Candy Cane Interceptor', theme: 'Holiday', priceAst: 1800 },
    // Silly & Holiday Lasers (cat 2)
    { id: 105, category: 2, name: 'Bubble Blaster',         theme: 'Silly',   priceAst: 400  },
    { id: 106, category: 2, name: 'Rainbow Confetti',       theme: 'Silly',   priceAst: 700  },
    { id: 107, category: 2, name: 'Candy Cane Beam',        theme: 'Holiday', priceAst: 900  },
    { id: 108, category: 2, name: 'Snowflake Lance',        theme: 'Holiday', priceAst: 1500 },
    // Silly & Holiday Shields (cat 3)
    { id: 204, category: 3, name: 'Soap Bubble',            theme: 'Silly',   priceAst: 450  },
    { id: 205, category: 3, name: 'Disco Strobe',           theme: 'Silly',   priceAst: 800  },
    { id: 206, category: 3, name: 'Holly Wreath',           theme: 'Holiday', priceAst: 1100 },
    { id: 207, category: 3, name: 'Snowglobe Aura',         theme: 'Holiday', priceAst: 1600 },
    // Sound Packs (cat 7): 5 Serious, 5 Silly, 4 Holiday
    { id: 301, category: 7, name: 'Pulse Blaster',          theme: 'Serious', priceAst: 15   },
    { id: 302, category: 7, name: 'Railgun',                theme: 'Serious', priceAst: 50   },
    { id: 303, category: 7, name: 'Plasma Cannon',          theme: 'Serious', priceAst: 120  },
    { id: 304, category: 7, name: 'Starfighter',            theme: 'Serious', priceAst: 220  },
    { id: 305, category: 7, name: 'Hyperion Heavy',         theme: 'Serious', priceAst: 350  },
    { id: 306, category: 7, name: 'Rubber Duck',            theme: 'Silly',   priceAst: 400  },
    { id: 307, category: 7, name: 'Cartoon Boing',          theme: 'Silly',   priceAst: 550  },
    { id: 308, category: 7, name: 'Kazoo Choir',            theme: 'Silly',   priceAst: 700  },
    { id: 309, category: 7, name: 'Cat Meow',               theme: 'Silly',   priceAst: 850  },
    { id: 310, category: 7, name: 'Disco Funk',             theme: 'Silly',   priceAst: 1000 },
    { id: 311, category: 7, name: 'Sleigh Bells',           theme: 'Holiday', priceAst: 750  },
    { id: 312, category: 7, name: 'Snowball Pop',           theme: 'Holiday', priceAst: 1100 },
    { id: 313, category: 7, name: 'Nutcracker',             theme: 'Holiday', priceAst: 1500 },
    { id: 314, category: 7, name: 'Santa Ho-Ho-Ho',         theme: 'Holiday', priceAst: 2000 },
    // Asteroid Skins (cat 8): 2 Silly, 2 Holiday
    { id: 401, category: 8, name: 'Rubber Ducks',           theme: 'Silly',   priceAst: 500  },
    { id: 402, category: 8, name: 'Disco Balls',            theme: 'Silly',   priceAst: 900  },
    { id: 403, category: 8, name: 'Gingerbread Men',        theme: 'Holiday', priceAst: 1200 },
    { id: 404, category: 8, name: 'Snowmen',                theme: 'Holiday', priceAst: 1800 },
  ];

  const $ = (id) => document.getElementById(id);
  const readRpc = new ethers.JsonRpcProvider('https://mainnet.base.org', { chainId: 8453, name: 'base' }, { staticNetwork: true });
  const shopRead = new ethers.Contract(SHOP, SHOP_ABI, readRpc);
  const shopIface = new ethers.Interface(SHOP_ABI);

  let account = null;
  let onChainOwner = REQUIRED_OWNER;
  let liveMap = new Map(); // id -> boolean (true when category, price, active all match)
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
    const pendingVis = pending.filter((it) => it.category !== 7);
    const pendingSnd = pending.filter((it) => it.category === 7);
    const ok = isOwnerConnected() && !busy;

    $('add-all').disabled = !ok || pending.length === 0;
    $('add-all').textContent = pending.length
      ? '2. Add All ' + pending.length + ' Pending Items'
      : 'All 30 Items Live On-Chain ✓';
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
    $('summary').textContent = liveCount + ' / ' + NEW_ITEMS.length + ' new items configured on Base. ' +
      (NEW_ITEMS.length - liveCount) + ' remaining.';
    updateButtons();
  }

  async function refreshState() {
    try {
      onChainOwner = await shopRead.owner();
      const infos = await Promise.all(NEW_ITEMS.map((it) => shopRead.itemInfo(it.id)));
      liveMap = new Map();
      NEW_ITEMS.forEach((it, idx) => {
        const [cat, price, active] = infos[idx];
        const expectedPrice = ethers.parseEther(String(it.priceAst));
        liveMap.set(it.id, active && Number(cat) === it.category && BigInt(price) === expectedPrice);
      });
      renderTable();
      if (!account) setStatus('Loaded on-chain state. Connect owner wallet ' + REQUIRED_OWNER + ' on Base.', undefined);
    } catch (e) {
      setStatus('Failed to read CosmeticShop on Base: ' + errText(e), false);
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

  async function waitItemsLive(items) {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      await refreshState();
      if (items.every((it) => liveMap.get(it.id))) return true;
      await sleep(2500);
    }
    return false;
  }

  async function sendBatch(items) {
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
      const ok = await waitItemsLive(items);
      if (!ok) throw new Error('Timed out waiting for batch confirmation on Base. Click Refresh to check.');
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
      setStatus('Confirm item ' + (i + 1) + '/' + items.length + ': #' + it.id + ' ' + it.name + ' (' + it.priceAst + ' AST)…');
      const tx = await shopWrite.setItem(it.id, it.category, ethers.parseEther(String(it.priceAst)), true);
      log('Sent tx for #' + it.id + ' ' + it.name + ': ' + tx.hash);
      await tx.wait(1);
      liveMap.set(it.id, true);
      renderTable();
    }
  }

  async function runAdd(filterFn) {
    if (!isOwnerConnected()) { setStatus('Only owner ' + REQUIRED_OWNER + ' can add items.', false); return; }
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
        await sendBatch(chunk);
      }
      await refreshState();
      setStatus('Done! Selected items are live on CosmeticShop.', true);
    } catch (e) {
      setStatus('Stopped: ' + errText(e), false);
      log('Error: ' + errText(e));
    } finally {
      busy = false;
      updateButtons();
    }
  }

  $('connect').addEventListener('click', connect);
  $('add-all').addEventListener('click', () => runAdd(() => true));
  $('add-visuals').addEventListener('click', () => runAdd((it) => it.category !== 7));
  $('add-sounds').addEventListener('click', () => runAdd((it) => it.category === 7));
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
