// /add-cosmetics/ reads all item statuses through Multicall3 in one eth_call, with retry/backoff and tolerant confirmation.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';

const root = path.join(import.meta.dirname, '..', '..');
const addJs = fs.readFileSync(path.join(root, 'add-cosmetics', 'add.js'), 'utf8');

test('add-cosmetics reads owner + 56 item statuses via Multicall3 aggregate3 (one eth_call)', () => {
  assert.match(addJs, /MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'/);
  assert.match(addJs, /aggregate3\(/);
  assert.match(addJs, /provider\.call\(\{ to: MULTICALL3/);
  // No per-item contract reads left (the old batched Promise.all of itemInfo calls)
  assert.doesNotMatch(addJs, /shopRead\.itemInfo|shopRead\.owner|Promise\.all\(NEW_ITEMS/);
  assert.match(addJs, /batchMaxCount: 1/);
});

test('post-batch confirmation polling uses the same Multicall3 read and is tolerant', () => {
  const wait = addJs.slice(addJs.indexOf('async function waitItemsLive'), addJs.indexOf('async function sendBatch'));
  assert.match(wait, /refreshState\(\{ quiet: true \}\)/);
  assert.match(addJs, /CONFIRM_TIMEOUT_MS = 300_000/);
  assert.match(wait, /Waiting for Base to confirm/);
  assert.match(addJs, /Tap "Refresh On-Chain Status", then tap "Add All" again\. Items already live are skipped automatically\./);
  // batched and sequential paths both confirm through waitItemsLive
  assert.equal((addJs.match(/await waitItemsLive\(/g) || []).length, 2);
});

test('reads retry with backoff on rate limits and fall back to the wallet provider', () => {
  assert.match(addJs, /READ_BACKOFF_MS = \[600, 1200, 2400, 4000, 6000\]/);
  assert.match(addJs, /-32007/);
  assert.match(addJs, /walletReader = new ethers\.BrowserProvider\(window\.ethereum/);
  assert.match(addJs, /providers\.push\(\{ name: 'wallet provider'/);
});

test('Multicall3 aggregate3 calldata round-trips owner() + itemInfo(id) for all 56 items', () => {
  const ids = [...addJs.matchAll(/\{\s*id:\s*(\d+),\s*category:\s*\d+,\s*name:/g)].map((m) => Number(m[1]));
  assert.equal(ids.length, 56);
  const shop = new ethers.Interface([
    'function owner() view returns (address)',
    'function itemInfo(uint256 itemId) view returns (uint8 category, uint256 price, bool active)',
  ]);
  const mc = new ethers.Interface([
    'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
  ]);
  const SHOP = '0xa015b179dAcC052502C0c75A03e4e2150CC8c822';
  const calls = [{ target: SHOP, allowFailure: false, callData: shop.encodeFunctionData('owner', []) }];
  for (const id of ids) calls.push({ target: SHOP, allowFailure: false, callData: shop.encodeFunctionData('itemInfo', [id]) });
  const data = mc.encodeFunctionData('aggregate3', [calls]);
  const decoded = mc.decodeFunctionData('aggregate3', data)[0];
  assert.equal(decoded.length, 57);
  assert.equal(shop.decodeFunctionData('owner', decoded[0].callData).length, 0);
  decoded.slice(1).forEach((c, i) => assert.equal(Number(shop.decodeFunctionData('itemInfo', c.callData)[0]), ids[i]));

  // Encode a fake aggregate3 result and decode it the way the page does
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const ownerRet = coder.encode(['address'], ['0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30']);
  const itemRet = coder.encode(['uint8', 'uint256', 'bool'], [7, ethers.parseEther('15'), true]);
  const results = [[true, ownerRet], ...ids.map(() => [true, itemRet])];
  const raw = coder.encode(['tuple(bool success, bytes returnData)[]'], [results]);
  const [out] = mc.decodeFunctionResult('aggregate3', raw);
  assert.equal(out.length, 57);
  assert.equal(ethers.getAddress(shop.decodeFunctionResult('owner', out[0].returnData)[0]), '0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30');
  const [cat, price, active] = shop.decodeFunctionResult('itemInfo', out[1].returnData);
  assert.equal(Number(cat), 7);
  assert.equal(price, ethers.parseEther('15'));
  assert.equal(active, true);
});

const live = process.env.BASE_RPC_LIVE === '1';
test('live Base: one Multicall3 call returns the CosmeticShop owner', { skip: !live }, async () => {
  const provider = new ethers.JsonRpcProvider('https://mainnet.base.org', { chainId: 8453, name: 'base' }, { staticNetwork: true, batchMaxCount: 1 });
  const shop = new ethers.Interface(['function owner() view returns (address)', 'function itemInfo(uint256 itemId) view returns (uint8 category, uint256 price, bool active)']);
  const mc = new ethers.Interface(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
  const SHOP = '0xa015b179dAcC052502C0c75A03e4e2150CC8c822';
  const ids = [...addJs.matchAll(/\{\s*id:\s*(\d+),\s*category:\s*\d+,\s*name:/g)].map((m) => Number(m[1]));
  const calls = [{ target: SHOP, allowFailure: false, callData: shop.encodeFunctionData('owner', []) },
    ...ids.map((id) => ({ target: SHOP, allowFailure: false, callData: shop.encodeFunctionData('itemInfo', [id]) }))];
  const raw = await provider.call({ to: '0xcA11bde05977b3631167028862bE2a173976CA11', data: mc.encodeFunctionData('aggregate3', [calls]) });
  const [out] = mc.decodeFunctionResult('aggregate3', raw);
  assert.equal(out.length, 31);
  assert.ok(out.every((r) => r.success));
  assert.equal(ethers.getAddress(shop.decodeFunctionResult('owner', out[0].returnData)[0]), '0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30');
});
