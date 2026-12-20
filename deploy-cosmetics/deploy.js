// Owner-only CREATE2 deploy helper for CosmeticShop on Base Mainnet (chainId 8453).
// Works for both plain EOAs (MetaMask) and smart accounts (EIP-7702 / ERC-4337 / Base app):
// deploys via the canonical CREATE2 factory 0x4e59...956C with explicit initialOwner = connected wallet.
(() => {
  'use strict';
  const { ethers } = window;
  const ART = window.COSMETIC_SHOP_ARTIFACT;
  const CHAIN_ID = 8453n;
  const AST = '0xcEFB2484932595ffFC809a27B8A5b106A8E1715A';
  const TREASURY = '0xA26F179e42836Bc4aE0cea997fdFc9602D5b8147';
  const FACTORY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
  const SALT = ART.salt;
  const DEPLOY_GAS_FALLBACK = 3_200_000n;
  const POLL_MS = 2500, POLL_MAX_MS = 5 * 60 * 1000;
  const $ = (id) => document.getElementById(id);

  let provider = null, account = null, initcode = null, expectedAddr = null;

  const link = (kind, v) => {
    const a = document.createElement('a');
    a.href = 'https://basescan.org/' + kind + '/' + v;
    a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = v;
    return a;
  };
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
  const hasCode = async (a) => (await provider.getCode(a)) !== '0x';

  function renderParams(ownerAddr, expAddr) {
    const tbl = $('args');
    tbl.innerHTML = '';
    const rows = [
      ['Network', 'Base Mainnet (chainId 8453)'],
      ['AST Token', AST],
      ['Owner (connected)', ownerAddr || 'Connect wallet to set'],
      ['Treasury (50%)', TREASURY],
      ['Burn Split', '5000 bps (50% burn to 0x...dEaD / 50% treasury)'],
      ['Seeded Items', '12 items in constructor: 5 Ships (25–600 AST), 4 Lasers (15–350 AST), 3 Shields (20–250 AST)'],
      ['Deployer', 'Canonical CREATE2 ' + FACTORY],
      ['Expected Address', expAddr || 'Computed after wallet connect'],
      ['Compiler', ART.compiler + ', optimizer ON ' + ART.optimizer.runs + ' runs, EVM ' + ART.evmVersion],
    ];
    for (const [k, v] of rows) {
      const tr = tbl.insertRow();
      tr.insertCell().textContent = k;
      const c = tr.insertCell();
      c.textContent = v;
      if (v.startsWith('0x')) c.className = 'addr';
    }
  }
  renderParams(null, null);

  if (!window.ethereum) {
    setStatus('No wallet detected. Open this URL inside the MetaMask app browser (or Base / Coinbase Wallet browser).', false);
  } else {
    setStatus('Wallet detected. Tap "1. Connect Wallet" below.');
  }

  async function ensureBase() {
    const chain = BigInt(await window.ethereum.request({ method: 'eth_chainId' }));
    if (chain !== CHAIN_ID) {
      try {
        await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] });
      } catch (e) {
        throw new Error('Please switch your wallet to Base Mainnet (chainId 8453).');
      }
    }
    provider = new ethers.BrowserProvider(window.ethereum);
    const accts = await window.ethereum.request({ method: 'eth_accounts' });
    account = accts && accts[0] ? ethers.getAddress(accts[0]) : null;
    if (!account) throw new Error('No connected account found.');
    const encodedArgs = ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'address'], [AST, account, TREASURY]);
    initcode = ethers.concat([ART.bytecode, encodedArgs]);
    expectedAddr = ethers.getCreate2Address(FACTORY, SALT, ethers.keccak256(initcode));
    renderParams(account, expectedAddr);
    return account;
  }

  async function supportsSendCalls() {
    try {
      const caps = await window.ethereum.request({ method: 'wallet_getCapabilities', params: [account, ['0x2105']] });
      return !!caps;
    } catch (e) { return false; }
  }
  const isUnsupported = (e) => e?.code === 4200 || e?.code === -32601 || /not supported|unsupported|does not exist|not implemented/i.test(errText(e));

  async function sendCreate2(data, gasLimit) {
    if (await supportsSendCalls()) {
      try {
        const r = await window.ethereum.request({
          method: 'wallet_sendCalls',
          params: [{ version: '2.0.0', chainId: '0x2105', from: account, atomicRequired: false, calls: [{ to: FACTORY, data, value: '0x0' }] }],
        });
        return { kind: 'wallet_sendCalls', id: typeof r === 'string' ? r : r?.id };
      } catch (e) { if (!isUnsupported(e)) throw e; }
    }
    const id = await window.ethereum.request({
      method: 'eth_sendTransaction',
      params: [{ from: account, to: FACTORY, data, value: '0x0', gas: ethers.toQuantity(gasLimit) }],
    });
    return { kind: 'eth_sendTransaction', id };
  }

  async function verifyOnChain(addr) {
    const shop = new ethers.Contract(addr, ART.abi, provider);
    const [own, treas, bps, ids] = await Promise.all([
      shop.owner(), shop.treasury(), shop.burnBps(), shop.allItemIds()
    ]);
    const ok = own === account && treas === TREASURY && Number(bps) === 5000 && ids.length === 12;
    const box = $('checks');
    box.className = 'box ' + (ok ? 'ok' : 'bad');
    box.innerHTML =
      '<div><b>Contract:</b> <span class="addr">' + addr + '</span></div>' +
      '<div><b>Owner:</b> ' + own + (own === account ? ' ✅' : ' ❌') + '</div>' +
      '<div><b>Treasury:</b> ' + treas + (treas === TREASURY ? ' ✅' : ' ❌') + '</div>' +
      '<div><b>Burn split:</b> ' + Number(bps) + ' bps (50% burn / 50% treasury) ' + (Number(bps) === 5000 ? '✅' : '❌') + '</div>' +
      '<div><b>Seeded items:</b> ' + ids.length + ' / 12 ' + (ids.length === 12 ? '✅' : '❌') + '</div>';
    return ok;
  }

  function showDeployed(addr, txId) {
    const out = $('deployOut');
    out.style.display = 'block';
    out.className = 'box ok';
    out.innerHTML = '';
    const d1 = document.createElement('div');
    d1.innerHTML = '<b>✅ Deployed CosmeticShop:</b> ';
    d1.append(link('address', addr));
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button'; copyBtn.className = 'sec'; copyBtn.textContent = 'Copy Contract Address';
    copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(addr); copyBtn.textContent = 'Copied ✅'; } catch (e) {}
    });
    out.append(d1, copyBtn);
    if (txId && /^0x[0-9a-fA-F]{64}$/.test(txId)) {
      const d2 = document.createElement('div'); d2.className = 'muted'; d2.append('Tx: ', link('tx', txId));
      out.append(d2);
    }
  }

  async function onConnect() {
    try {
      await window.ethereum.request({ method: 'eth_requestAccounts' });
      const addr = await ensureBase();
      const [bal, smart, factoryOk] = await Promise.all([
        provider.getBalance(addr), hasCode(addr), hasCode(FACTORY)
      ]);
      if (!factoryOk) throw new Error('CREATE2 factory not found on this network.');
      setStatus('✅ Connected ' + addr + ' on Base' + (smart ? ' (smart account)' : '') + ' · Balance: ' + Number(ethers.formatEther(bal)).toFixed(5) + ' ETH', true);
      $('connect').disabled = true;

      if (await hasCode(expectedAddr)) {
        log('Contract already deployed at ' + expectedAddr);
        showDeployed(expectedAddr, null);
        await verifyOnChain(expectedAddr);
        $('deploy').disabled = true;
        $('deploy').textContent = 'Already Deployed ✅';
        return;
      }

      // Estimate gas
      const callData = ethers.concat([SALT, initcode]);
      let estGas = DEPLOY_GAS_FALLBACK;
      try {
        const g = await provider.estimateGas({ from: addr, to: FACTORY, data: callData, value: 0n });
        estGas = (g * 125n) / 100n;
      } catch (e) { log('Using fallback gas limit: ' + DEPLOY_GAS_FALLBACK); }
      const fee = await provider.getFeeData();
      const gp = fee.maxFeePerGas || fee.gasPrice || 50_000_000n;
      const costEth = Number(ethers.formatEther(estGas * gp));
      $('estimate').textContent = 'Estimated gas: ~' + estGas.toLocaleString() + ' gas (~' + costEth.toFixed(6) + ' ETH on Base, typically < $0.05).';
      $('deploy').disabled = false;
      $('deploy').dataset.gas = estGas.toString();
    } catch (e) {
      setStatus('❌ ' + errText(e), false);
    }
  }

  async function onDeploy() {
    const btn = $('deploy');
    btn.disabled = true;
    btn.textContent = 'Confirm in wallet…';
    try {
      await ensureBase();
      const callData = ethers.concat([SALT, initcode]);
      const gasLimit = BigInt(btn.dataset.gas || DEPLOY_GAS_FALLBACK.toString());
      const sent = await sendCreate2(callData, gasLimit);
      log('Sent via ' + sent.kind + ': ' + sent.id);
      btn.textContent = 'Waiting for Base confirmation…';

      const t0 = Date.now();
      while (Date.now() - t0 < POLL_MAX_MS) {
        if (await hasCode(expectedAddr)) break;
        await sleep(POLL_MS);
      }
      if (!(await hasCode(expectedAddr))) {
        throw new Error('Timed out waiting for contract code at ' + expectedAddr + '. Check Basescan before retrying.');
      }
      showDeployed(expectedAddr, sent.kind === 'eth_sendTransaction' ? sent.id : null);
      await verifyOnChain(expectedAddr);
      btn.textContent = 'Deployed ✅';
    } catch (e) {
      setStatus('❌ Deploy failed: ' + errText(e), false);
      btn.disabled = false;
      btn.textContent = '2. Deploy CosmeticShop';
    }
  }

  $('connect').addEventListener('click', onConnect);
  $('deploy').addEventListener('click', onDeploy);
})();
