// Unit tests for the game's send helper (sendAndConfirm + error mapping), run against mock EIP-1193 wallets.
// The code lives in game.js between "BEGIN tx-send" / "END tx-send"; it is extracted and evaluated here.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gameJs = readFileSync(new URL("../../game.js", import.meta.url), "utf8");
const region = gameJs.slice(gameJs.indexOf("// BEGIN tx-send"), gameJs.indexOf("// END tx-send"));
assert.ok(region.length > 1000, "tx-send region found");

const SUFFIX = "62635f78376433377437370b0080218021802180218021802180218021";
const LB = "0x" + "11".repeat(20), USDC = "0x" + "22".repeat(20), ME = "0x60a1" + "00".repeat(16) + "87f7";
const withTimeout = (p) => Promise.resolve(p);

function load({ balance = 10n ** 15n } = {}) {
  const log = [];
  const factory = new Function("env", `
    const { withTimeout, readProvider, console } = env;
    let userAddress = null;
    const leaderboardAddress = env.LB;
    ${region}
    return {
      sendAndConfirm, friendlyTxMessage, explainTxError,
      setWallet(w, a) { walletEip1193 = w; userAddress = a; sendCallsSupported = null; },
      setHook(f) { onNeedsGas = f; },
      setPaymaster(u) { paymasterUrl = u; },
      setSponsoredHook(f) { onSponsoredTx = f; },
    };
  `);
  const api = factory({
    withTimeout, LB,
    console: { log() {}, warn() {}, error() {} },
    readProvider: () => ({ getBalance: async () => balance, getTransactionReceipt: async () => null }),
  });
  return { api, log };
}

// Mock wallet. handlers: method -> fn(params) | value | Error to throw
function wallet(kind, handlers, log) {
  return {
    __astKind: kind,
    request: async ({ method, params }) => {
      log.push({ method, params });
      const h = handlers[method];
      if (h === undefined) throw Object.assign(new Error(`Method ${method} not supported`), { code: 4200 });
      const v = typeof h === "function" ? h(params) : h;
      if (v instanceof Error) throw v;
      return v;
    },
  };
}
const methods = (log) => log.map((l) => l.method);
const calls2 = [
  { to: USDC, data: "0xaaaa", check: async () => true },
  { to: LB, data: "0xbbbb" },
];

test("CDP smart account: one wallet_sendCalls batch (approve+buy), builder code kept, never eth_sendTransaction", async () => {
  const { api, log } = load();
  const hash = "0x" + "ab".repeat(32);
  api.setWallet(wallet("cdp", {
    wallet_sendCalls: () => "0x" + "cd".repeat(32),
    wallet_getCallsStatus: () => ({ status: 200, receipts: [{ transactionHash: hash, status: "" }] }),
  }, log), ME);
  const sent = await api.sendAndConfirm(calls2, async () => true, "Buy lives");
  assert.ok(!methods(log).includes("eth_sendTransaction"));
  const sendCalls = log.filter((l) => l.method === "wallet_sendCalls");
  assert.equal(sendCalls.length, 1, "approve+buy are ONE call batch");
  const p = sendCalls[0].params[0];
  assert.equal(p.chainId, "0x2105"); assert.equal(p.calls.length, 2); assert.equal(p.from, ME);
  assert.ok(p.calls.every((c) => c.data.endsWith(SUFFIX)), "Builder Code suffix appended to every call");
  assert.equal(p.capabilities.dataSuffix.value, "0x" + SUFFIX);
  assert.equal(sent.kind, "calls"); assert.equal(sent.txHash, hash, "real tx hash resolved from getCallsStatus");
  assert.ok(!methods(log).includes("wallet_getCapabilities"), "CDP is known to be smart: no capability probe needed");
});

test("CDP smart account: a failing wallet_sendCalls shows the real reason, not the eth_sendTransaction 'not supported' error", async () => {
  const { api, log } = load({ balance: 10n ** 16n });
  api.setWallet(wallet("cdp", {
    wallet_sendCalls: Object.assign(new Error("User operation failed"), { code: -32003 }),
    eth_sendTransaction: new Error("eth_sendTransaction is not supported with smart accounts. Use wallet_sendCalls instead."),
  }, log), ME);
  await assert.rejects(api.sendAndConfirm([calls2[1]], async () => true, "Claim daily life"), (e) => {
    assert.ok(!/eth_sendTransaction|smart account/i.test(e.message), e.message);
    return true;
  });
  assert.ok(!methods(log).includes("eth_sendTransaction"), "no fallback to eth_sendTransaction for smart accounts");
});

test("CDP smart account with 0 ETH: friendly gas message before any signing, Add funds hook fired", async () => {
  const { api, log } = load({ balance: 0n });
  let hooked = 0; api.setHook(() => { hooked++; });
  api.setWallet(wallet("cdp", { wallet_sendCalls: "0x01" }, log), ME);
  await assert.rejects(api.sendAndConfirm([calls2[1]], async () => true, "Claim daily life"), (e) => {
    assert.equal(e.needsGas, true);
    assert.match(api.friendlyTxMessage(e), /ETH/); assert.match(e.message, /Add funds/); assert.match(e.message, /\$3 ETH/);
    return true;
  });
  assert.equal(methods(log).length, 0, "wallet never asked to send");
  assert.equal(hooked, 1);
});

test("CDP smart account with a little ETH but a fee failure: mapped to the gas message", async () => {
  const { api, log } = load({ balance: 5n * 10n ** 13n }); // 0.00005 ETH
  api.setWallet(wallet("cdp", { wallet_sendCalls: Object.assign(new Error("AA21 didn't pay prefund"), { code: -32003 }) }, log), ME);
  await assert.rejects(api.sendAndConfirm([calls2[1]], async () => true, "Claim"), (e) => e.needsGas === true);
});

test("CDP: userOp reported failed by wallet_getCallsStatus with no ETH -> gas message, not 'failed on-chain'", async () => {
  const { api, log } = load({ balance: 1n });
  api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "01".repeat(32), wallet_getCallsStatus: { status: 400, receipts: [] } }, log), ME);
  await assert.rejects(api.sendAndConfirm([calls2[1]], async () => false, "Claim"), (e) => e.needsGas === true);
});

test("injected EOA wallet (no capabilities): approve then buy via eth_sendTransaction, as before", async () => {
  const { api, log } = load();
  api.setWallet(wallet(null, {
    wallet_getCapabilities: {},
    eth_chainId: "0x2105",
    eth_sendTransaction: () => "0x" + "ee".repeat(32),
  }, log), ME);
  const sent = await api.sendAndConfirm(calls2, async () => true, "Buy lives");
  assert.deepEqual(methods(log).filter((m) => m === "eth_sendTransaction").length, 2);
  assert.ok(!methods(log).includes("wallet_sendCalls"));
  assert.equal(sent.kind, "tx");
  const txs = log.filter((l) => l.method === "eth_sendTransaction");
  assert.ok(txs.every((t) => t.params[0].data.endsWith(SUFFIX)), "builder code on EOA txs too");
});

test("injected smart wallet (atomic supported): wallet_sendCalls batch", async () => {
  const { api, log } = load();
  api.setWallet(wallet(null, {
    wallet_getCapabilities: { "0x2105": { atomic: { status: "supported" } } },
    wallet_sendCalls: () => ({ id: "0xabc" }),
    wallet_getCallsStatus: { status: 200, receipts: [] },
  }, log), ME);
  await api.sendAndConfirm(calls2, async () => true, "Buy lives");
  assert.equal(methods(log).filter((m) => m === "wallet_sendCalls").length, 1);
  assert.ok(!methods(log).includes("eth_sendTransaction"));
});

test("injected wallet that claims atomic support but rejects wallet_sendCalls: falls back to eth_sendTransaction", async () => {
  const { api, log } = load();
  api.setWallet(wallet(null, {
    wallet_getCapabilities: { "0x2105": { atomic: { status: "supported" } } },
    wallet_sendCalls: Object.assign(new Error("Method not supported"), { code: 5710 }),
    eth_chainId: "0x2105",
    eth_sendTransaction: "0x" + "ee".repeat(32),
  }, log), ME);
  const sent = await api.sendAndConfirm([calls2[1]], async () => true, "Start game");
  assert.equal(sent.kind, "tx");
});

test("smart wallet that did not advertise batching: eth_sendTransaction says 'smart account' -> retried with wallet_sendCalls", async () => {
  const { api, log } = load();
  api.setWallet(wallet(null, {
    wallet_getCapabilities: {},
    eth_chainId: "0x2105",
    eth_sendTransaction: new Error("eth_sendTransaction is not supported with smart accounts. Use wallet_sendCalls instead."),
    wallet_sendCalls: "0x" + "55".repeat(32),
    wallet_getCallsStatus: { status: 200, receipts: [] },
  }, log), ME);
  const sent = await api.sendAndConfirm([calls2[1]], async () => true, "Claim daily life");
  assert.equal(sent.kind, "calls");
  assert.deepEqual(methods(log).filter((m) => /send/.test(m)), ["eth_sendTransaction", "wallet_sendCalls"]);
});

test("Sign in with Base (@base-org/account): wallet_sendCalls first, eth_sendTransaction only if that is unsupported", async () => {
  let r = load(); 
  r.api.setWallet(wallet("base", { wallet_sendCalls: "0xdef", wallet_getCallsStatus: { status: 200, receipts: [] } }, r.log), ME);
  await r.api.sendAndConfirm([calls2[1]], async () => true, "Claim");
  assert.ok(methods(r.log).includes("wallet_sendCalls") && !methods(r.log).includes("eth_sendTransaction"));
  r = load();
  r.api.setWallet(wallet("base", { eth_chainId: "0x2105", eth_sendTransaction: "0x" + "77".repeat(32) }, r.log), ME);
  const s = await r.api.sendAndConfirm([calls2[1]], async () => true, "Claim");
  assert.equal(s.kind, "tx");
});

test("user rejection is final on every path (no fallback, friendly text)", async () => {
  for (const kind of ["cdp", "base", null]) {
    const { api, log } = load();
    api.setWallet(wallet(kind, {
      wallet_getCapabilities: { "0x2105": { atomic: { status: "supported" } } },
      wallet_sendCalls: Object.assign(new Error("User rejected the request."), { code: 4001 }),
      eth_sendTransaction: "0x" + "99".repeat(32),
    }, log), ME);
    await assert.rejects(api.sendAndConfirm([calls2[1]], async () => true, "Claim"), (e) => api.friendlyTxMessage(e) === "Transaction rejected in wallet.");
    assert.ok(!methods(log).includes("eth_sendTransaction"), String(kind));
  }
});

test("error mapping: raw RPC / SDK errors become plain sentences", () => {
  const { api } = load();
  const f = (m, extra = {}) => api.friendlyTxMessage(Object.assign(new Error(m), extra));
  assert.match(f("eth_sendTransaction is not supported with smart accounts. Use wallet_sendCalls instead."), /could not send/);
  assert.match(f("Claim daily life (wallet approval) timed out after 300000 ms"), /did not respond/);
  assert.match(f("AA21 didn't pay prefund"), /ETH/);
  assert.match(f("execution reverted: ERC20: transfer amount exceeds balance"), /refused/);
  assert.match(f("HTTP 401 Unauthorized"), /sign-in expired/);
  assert.match(f("Failed to fetch"), /Network problem/);
  assert.match(f("Internal JSON-RPC error", { code: -32603 }), /hiccup/);
  assert.equal(f("x", { code: 4001 }), "Transaction rejected in wallet.");
  assert.equal(f("Not enough USDC: need 0.02, have 0"), "Not enough USDC: need 0.02, have 0", "our own messages pass through");
  for (const raw of ["eth_sendTransaction is not supported with smart accounts. Use wallet_sendCalls instead.", "Method wallet_foo not supported"])
    assert.doesNotMatch(f(raw), /eth_sendTransaction|wallet_sendCalls|Method /);
});

// ---- gas sponsorship (paymaster): built but OFF unless the server flag (paymasterUrl) is set ----
const PM = "https://api.developer.coinbase.com/rpc/v1/base/testkey1234";
const okStatus = { status: 200, receipts: [] };
// Calls the paymaster may sponsor: the game's own actions on LeaderboardV2 (real selectors)
const claim = { to: LB, data: "0xafb81dc2", check: async () => true };
const start = { to: LB, data: "0xd65ab5f2" };
const buyCalls = [{ to: USDC, data: "0x095ea7b3" + "00".repeat(64), check: async () => true }, { to: LB, data: "0xd78ca4cc" + "00".repeat(32) }];

test("paymaster OFF (default): no paymasterService capability is sent", async () => {
  const { api, log } = load();
  api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "ab".repeat(32), wallet_getCallsStatus: okStatus }, log), ME);
  await api.sendAndConfirm([claim], async () => true, "Claim");
  const caps = log.find((l) => l.method === "wallet_sendCalls").params[0].capabilities;
  assert.equal(caps.paymasterService, undefined);
  assert.ok(caps.dataSuffix);
});

test("paymaster ON, CDP smart account: paymasterService.url + Builder Code suffix, even at 0 ETH (no gas message)", async () => {
  const { api, log } = load({ balance: 0n });
  api.setPaymaster(PM);
  api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "ab".repeat(32), wallet_getCallsStatus: okStatus }, log), ME);
  await api.sendAndConfirm([claim, start], async () => true, "Claim + start");
  const sends = log.filter((l) => l.method === "wallet_sendCalls");
  assert.equal(sends.length, 1);
  const p = sends[0].params[0];
  assert.deepEqual(p.capabilities.paymasterService, { url: PM });
  assert.equal(p.capabilities.dataSuffix.value, "0x" + SUFFIX);
  assert.ok(p.calls.every((c) => c.data.endsWith(SUFFIX)));
  assert.ok(!methods(log).includes("eth_sendTransaction"));
});

test("paymaster ON, Base Account: also sponsored", async () => {
  const { api, log } = load();
  api.setPaymaster(PM);
  api.setWallet(wallet("base", { wallet_sendCalls: "0xdef", wallet_getCallsStatus: okStatus }, log), ME);
  await api.sendAndConfirm([claim], async () => true, "Claim");
  assert.deepEqual(log.find((l) => l.method === "wallet_sendCalls").params[0].capabilities.paymasterService, { url: PM });
});

test("paymaster ON, injected EOA wallet: never gets the capability, still eth_sendTransaction", async () => {
  const { api, log } = load();
  api.setPaymaster(PM);
  api.setWallet(wallet(null, { wallet_getCapabilities: {}, eth_chainId: "0x2105", eth_sendTransaction: "0x" + "ee".repeat(32) }, log), ME);
  const sent = await api.sendAndConfirm([claim], async () => true, "Claim");
  assert.equal(sent.kind, "tx");
  assert.ok(!methods(log).includes("wallet_sendCalls"));
});

test("paymaster ON, injected smart wallet (atomic supported): not sponsored (kind unknown)", async () => {
  const { api, log } = load();
  api.setPaymaster(PM);
  api.setWallet(wallet(null, { wallet_getCapabilities: { "0x2105": { atomic: { status: "supported" } } }, wallet_sendCalls: "0xabc", wallet_getCallsStatus: okStatus }, log), ME);
  await api.sendAndConfirm([claim], async () => true, "Claim");
  assert.equal(log.find((l) => l.method === "wallet_sendCalls").params[0].capabilities.paymasterService, undefined);
});

test("paymaster ON but the policy rejects the sponsored call: retried once unsponsored (player pays gas)", async () => {
  const { api, log } = load({ balance: 10n ** 16n });
  api.setPaymaster(PM);
  let n = 0;
  api.setWallet(wallet("cdp", {
    wallet_sendCalls: (params) => (++n === 1 ? Object.assign(new Error("request denied - rejected by paymaster policy"), { code: -32003 }) : "0x" + "ab".repeat(32)),
    wallet_getCallsStatus: okStatus,
  }, log), ME);
  const sent = await api.sendAndConfirm([claim], async () => true, "Claim");
  const sends = log.filter((l) => l.method === "wallet_sendCalls");
  assert.equal(sends.length, 2);
  assert.ok(sends[0].params[0].capabilities.paymasterService);
  assert.equal(sends[1].params[0].capabilities.paymasterService, undefined);
  assert.ok(sends[1].params[0].capabilities.dataSuffix, "Builder Code kept on the unsponsored retry");
  assert.equal(sent.kind, "calls");
});

test("paymaster ON, sponsor fails AND 0 ETH: falls back to the friendly 'add ETH' message", async () => {
  const { api, log } = load({ balance: 0n });
  api.setPaymaster(PM);
  api.setWallet(wallet("cdp", { wallet_sendCalls: Object.assign(new Error("AA21 didn't pay prefund"), { code: -32003 }) }, log), ME);
  await assert.rejects(api.sendAndConfirm([claim], async () => true, "Claim"), (e) => e.needsGas === true);
  assert.equal(log.filter((l) => l.method === "wallet_sendCalls").length, 2, "sponsored try, then unsponsored try");
});

test("paymaster ON: user rejection is final, no unsponsored retry", async () => {
  const { api, log } = load();
  api.setPaymaster(PM);
  api.setWallet(wallet("cdp", { wallet_sendCalls: Object.assign(new Error("User rejected the request."), { code: 4001 }) }, log), ME);
  await assert.rejects(api.sendAndConfirm([claim], async () => true, "Claim"));
  assert.equal(log.filter((l) => l.method === "wallet_sendCalls").length, 1);
});

test("paymaster ON: wallet that rejects capabilities entirely still ends up sending (suffix ladder intact)", async () => {
  const { api, log } = load();
  api.setPaymaster(PM);
  api.setWallet(wallet("base", {
    wallet_sendCalls: (params) => (params[0].capabilities ? Object.assign(new Error("unsupported capability"), { code: 5700 }) : "0xdef"),
    wallet_getCallsStatus: okStatus,
  }, log), ME);
  await api.sendAndConfirm([claim], async () => true, "Claim");
  const sends = log.filter((l) => l.method === "wallet_sendCalls").map((l) => Object.keys(l.params[0].capabilities || {}));
  assert.deepEqual(sends, [["dataSuffix", "paymasterService"], ["dataSuffix"], []]);
});

test("paymaster ON: buying lives (approve + buyLives) is never sponsored, 0-ETH check still applies", async () => {
  const { api, log } = load({ balance: 0n });
  api.setPaymaster(PM);
  api.setWallet(wallet("cdp", { wallet_sendCalls: "0x01" }, log), ME);
  await assert.rejects(api.sendAndConfirm(buyCalls, async () => true, "Buy lives"), (e) => e.needsGas === true);
  assert.equal(methods(log).length, 0, "no wallet call, no sponsor attempt");
  const r = load({ balance: 10n ** 16n });
  r.api.setPaymaster(PM);
  r.api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "ab".repeat(32), wallet_getCallsStatus: okStatus }, r.log), ME);
  await r.api.sendAndConfirm(buyCalls, async () => true, "Buy lives");
  assert.equal(r.log.find((l) => l.method === "wallet_sendCalls").params[0].capabilities.paymasterService, undefined);
});

test("paymaster ON: submitScore and claimLifeGrant selectors are sponsorable; unknown selector is not", async () => {
  for (const [sel, expect] of [["0xa807a1e0", true], ["0x7172e21e", true], ["0xdeadbeef", false]]) {
    const { api, log } = load();
    api.setPaymaster(PM);
    api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "ab".repeat(32), wallet_getCallsStatus: okStatus }, log), ME);
    await api.sendAndConfirm([{ to: LB, data: sel + "00".repeat(32) }], async () => true, "x");
    const caps = log.find((l) => l.method === "wallet_sendCalls").params[0].capabilities;
    assert.equal(!!caps.paymasterService, expect, sel);
  }
});

test("countdown hook fires after a sponsored transaction only", async () => {
  let n = 0;
  let r = load(); r.api.setPaymaster(PM); r.api.setSponsoredHook(() => n++);
  r.api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "ab".repeat(32), wallet_getCallsStatus: okStatus }, r.log), ME);
  await r.api.sendAndConfirm([claim], async () => true, "Claim");
  assert.equal(n, 1);
  r = load(); r.api.setSponsoredHook(() => n++); // sponsorship off
  r.api.setWallet(wallet("cdp", { wallet_sendCalls: "0x" + "ab".repeat(32), wallet_getCallsStatus: okStatus }, r.log), ME);
  await r.api.sendAndConfirm([claim], async () => true, "Claim");
  assert.equal(n, 1, "unsponsored send does not tick the countdown");
  r = load({ balance: 10n ** 16n }); r.api.setPaymaster(PM); r.api.setSponsoredHook(() => n++);
  let k = 0;
  r.api.setWallet(wallet("cdp", { wallet_sendCalls: () => (++k === 1 ? Object.assign(new Error("request denied - free gas credits exhausted"), { code: -32001 }) : "0x" + "ab".repeat(32)), wallet_getCallsStatus: okStatus }, r.log), ME);
  await r.api.sendAndConfirm([claim], async () => true, "Claim");
  assert.equal(n, 1, "sponsor refused then the player paid: not a free transaction");
});
