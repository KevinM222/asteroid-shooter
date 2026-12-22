// Free-gas proxy (/api/paymaster), countdown counter, and /api/config exposure. Mocked upstream + counters, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { handlePaymasterRpc, MemoryCounter, UpstashCounter, gasStatus, freeGasBudget, paymasterUrl, proxyUrlFor, getCounter,
  COUNTER_KEY, DEFAULT_BUDGET, EXHAUSTED_MSG } from "../paymaster.js";
import paymasterHandler from "../../api/paymaster.js";
import configHandler from "../../api/config.js";
import { MemoryStore } from "../guards.js";

const UPSTREAM = "https://api.developer.coinbase.com/rpc/v1/base/SECRETKEY_abcdef123456";
const ENV = { CDP_PAYMASTER_URL: UPSTREAM, FREE_GAS_TX_BUDGET: "3" };
const SENDER = "0x60a1000000000000000000000000000000000087", EP = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const params = (extra = {}) => [{ sender: SENDER, callData: "0xafb81dc2", nonce: "0x0", ...extra }, EP, "0x2105", { policyId: "x" }];
const rpc = (method, p = params(), id = 7) => ({ jsonrpc: "2.0", id, method, params: p });
const fakeRes = () => ({ statusCode: 200, h: {}, body: undefined, setHeader(k, v) { this.h[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } });

function upstream(handler = () => ({ jsonrpc: "2.0", id: 7, result: { paymasterAndData: "0xabc" } })) {
  const calls = [];
  const fn = async (url, init) => { const body = JSON.parse(init.body); calls.push({ url, body }); const out = handler(body); if (out instanceof Error) throw out; return { ok: out.__status ? out.__status < 400 : true, status: out.__status || 200, json: async () => out }; };
  fn.calls = calls; return fn;
}
const run = (body, { env = ENV, counter = new MemoryCounter(), fetchImpl = upstream(), store = null } = {}) => handlePaymasterRpc({ body, env, counter, fetchImpl, store });

test("default budget is 50,000 free transactions; env var makes it configurable; 0 or junk disables", () => {
  assert.equal(DEFAULT_BUDGET, 50000);
  assert.equal(freeGasBudget({}), 50000);
  assert.equal(freeGasBudget({ FREE_GAS_TX_BUDGET: "" }), 50000);
  assert.equal(freeGasBudget({ FREE_GAS_TX_BUDGET: "2500" }), 2500);
  assert.equal(freeGasBudget({ FREE_GAS_TX_BUDGET: " 7 " }), 7);
  assert.equal(freeGasBudget({ FREE_GAS_TX_BUDGET: "0" }), 0);
  for (const junk of ["-5", "1.5", "abc", "1e6", "99999999999999"]) assert.equal(freeGasBudget({ FREE_GAS_TX_BUDGET: junk }), 0, junk);
});

test("CDP_PAYMASTER_URL: only a CDP https Base endpoint is accepted", () => {
  assert.equal(paymasterUrl({ CDP_PAYMASTER_URL: UPSTREAM }), UPSTREAM);
  assert.equal(paymasterUrl({ CDP_PAYMASTER_URL: "  " + UPSTREAM + " " }), UPSTREAM);
  assert.equal(paymasterUrl({}), null);
  for (const bad of ["http://api.developer.coinbase.com/rpc/v1/base/AbCdEf123456", "https://evil.example.com/rpc/v1/base/AbCdEf123456",
    "https://api.developer.coinbase.com.evil.com/rpc/v1/base/AbCdEf123456", "https://u:p@api.developer.coinbase.com/rpc/v1/base/AbCdEf123456",
    "https://api.developer.coinbase.com/rpc/v1/base-sepolia/AbCdEf123456", "https://api.developer.coinbase.com/other", "javascript:alert(1)", "nope"])
    assert.equal(paymasterUrl({ CDP_PAYMASTER_URL: bad }), null, bad);
});

test("pm_getPaymasterStubData checks the budget and never burns the count", async () => {
  const counter = new MemoryCounter(); const f = upstream();
  for (let i = 0; i < 10; i++) { const out = await run(rpc("pm_getPaymasterStubData"), { counter, fetchImpl: f }); assert.equal(out.json.error, undefined); assert.ok(out.json.result); }
  assert.equal(await counter.get(), 0, "stub calls do not count");
  assert.equal(f.calls.length, 10);
  assert.equal(f.calls[0].url, UPSTREAM);
  assert.equal(f.calls[0].body.method, "pm_getPaymasterStubData");
  counter.n = 3; // budget used up
  const out = await run(rpc("pm_getPaymasterStubData"), { counter, fetchImpl: f });
  assert.equal(out.json.error.message, EXHAUSTED_MSG); assert.equal(out.json.error.code, -32001);
  assert.equal(f.calls.length, 10, "exhausted: upstream is not even called");
  assert.equal(await counter.get(), 3);
});

test("pm_getPaymasterData counts one free transaction each, then stops exactly at the budget", async () => {
  const counter = new MemoryCounter(); const f = upstream();
  for (let i = 1; i <= 3; i++) { const out = await run(rpc("pm_getPaymasterData"), { counter, fetchImpl: f }); assert.ok(out.json.result, "tx " + i); assert.equal(await counter.get(), i); }
  const out = await run(rpc("pm_getPaymasterData"), { counter, fetchImpl: f });
  assert.equal(out.json.error.message, EXHAUSTED_MSG);
  assert.equal(await counter.get(), 3, "the over-budget increment is rolled back");
  assert.equal(f.calls.length, 3, "no upstream call once exhausted");
  assert.equal(out.json.id, 7);
});

test("upstream error or outage refunds the count (failed calls do not burn the countdown)", async () => {
  const counter = new MemoryCounter();
  let out = await run(rpc("pm_getPaymasterData"), { counter, fetchImpl: upstream(() => ({ jsonrpc: "2.0", id: 7, error: { code: -32001, message: "request denied - target address not in allowed contracts" } })) });
  assert.equal(out.json.error.code, -32001); assert.match(out.json.error.message, /not in allowed contracts/);
  assert.equal(await counter.get(), 0);
  out = await run(rpc("pm_getPaymasterData"), { counter, fetchImpl: upstream(() => new Error("socket hang up")) });
  assert.equal(out.json.error.message, "paymaster unavailable"); assert.equal(await counter.get(), 0);
  out = await run(rpc("pm_getPaymasterData"), { counter, fetchImpl: upstream(() => ({ __status: 502, nope: 1 })) });
  assert.ok(out.json.error); assert.equal(await counter.get(), 0);
  out = await run(rpc("pm_getPaymasterData"), { counter, fetchImpl: upstream() });
  assert.ok(out.json.result); assert.equal(await counter.get(), 1, "a success still counts");
});

test("only the two ERC-7677 methods are allowed; everything else is rejected before any upstream call", async () => {
  const f = upstream(), counter = new MemoryCounter();
  for (const m of ["eth_sendUserOperation", "eth_chainId", "pm_sponsorUserOperation", "pm_getPaymasterData ", "", "eth_call", "pimlico_getUserOperationGasPrice"]) {
    const out = await run(rpc(m), { fetchImpl: f, counter });
    assert.equal(out.json.error.code, -32601, m); assert.equal(out.json.error.message, "method not allowed");
  }
  assert.equal(f.calls.length, 0); assert.equal(await counter.get(), 0);
});

test("malformed requests are rejected: batch, bad jsonrpc, missing/invalid params, wrong chain, junk callData", async () => {
  const f = upstream();
  const bad = [[rpc("pm_getPaymasterData")], "not json", null, 5, { method: "pm_getPaymasterData" }, { ...rpc("pm_getPaymasterData"), jsonrpc: "1.0" },
    rpc("pm_getPaymasterData", []), rpc("pm_getPaymasterData", [params()[0]]), rpc("pm_getPaymasterData", params({ sender: "0x123" })),
    rpc("pm_getPaymasterData", [params()[0], "nope", "0x2105"]), rpc("pm_getPaymasterData", [params()[0], EP, "0x1"]),
    rpc("pm_getPaymasterData", params({ callData: "0xzz" })), rpc("pm_getPaymasterData", params({ callData: "0x" + "00".repeat(30000) })),
    rpc("pm_getPaymasterData", [null, EP, "0x2105"]), "x".repeat(200000)];
  for (const b of bad) { const out = await run(b, { fetchImpl: f }); assert.ok(out.json.error, JSON.stringify(b).slice(0, 60)); assert.ok([-32600, -32602].includes(out.json.error.code)); }
  assert.equal(f.calls.length, 0);
  assert.ok((await run(JSON.stringify(rpc("pm_getPaymasterStubData")))).json.result, "a JSON string body is parsed");
});

test("sponsorship off: no CDP_PAYMASTER_URL, or FREE_GAS_TX_BUDGET=0, answers an error and calls nothing", async () => {
  for (const env of [{ FREE_GAS_TX_BUDGET: "5" }, { CDP_PAYMASTER_URL: UPSTREAM, FREE_GAS_TX_BUDGET: "0" }, { CDP_PAYMASTER_URL: "http://bad" }]) {
    const f = upstream(); const out = await run(rpc("pm_getPaymasterData"), { env, fetchImpl: f });
    assert.equal(out.json.error.message, "sponsorship is off"); assert.equal(f.calls.length, 0);
  }
});

test("concurrent pm_getPaymasterData calls never exceed the budget", async () => {
  const counter = new MemoryCounter(); const f = upstream();
  const outs = await Promise.all(Array.from({ length: 20 }, () => run(rpc("pm_getPaymasterData"), { counter, fetchImpl: f, env: { ...ENV, FREE_GAS_TX_BUDGET: "5" } })));
  assert.equal(outs.filter((o) => o.json.result).length, 5);
  assert.equal(await counter.get(), 5);
});

test("per-sender rate limit answers an error instead of sponsoring", async () => {
  const store = new MemoryStore(); const f = upstream(); const counter = new MemoryCounter();
  let limited = 0;
  for (let i = 0; i < 125; i++) { const o = await run(rpc("pm_getPaymasterStubData"), { store, fetchImpl: f, counter, env: { ...ENV, FREE_GAS_TX_BUDGET: "1000" } }); if (o.json.error?.message === "rate limit, slow down") limited++; }
  assert.equal(limited, 5);
});

test("Upstash counter: atomic GET / INCR / DECR on the non-expiring key, Bearer auth, no EXPIRE", async () => {
  const calls = []; let n = 0;
  const fetchImpl = async (url, init) => { const cmd = JSON.parse(init.body); calls.push({ url, auth: init.headers.Authorization, cmd });
    const r = cmd[0] === "INCR" ? ++n : cmd[0] === "DECR" ? --n : (n === 0 ? null : String(n)); return { ok: true, status: 200, json: async () => ({ result: r }) }; };
  const c = new UpstashCounter("https://redis.example.upstash.io/", "TOK", COUNTER_KEY, fetchImpl);
  assert.equal(COUNTER_KEY, "gas:sponsored:used");
  assert.equal(await c.get(), 0); assert.equal(await c.incr(), 1); assert.equal(await c.incr(), 2); assert.equal(await c.decr(), 1); assert.equal(await c.get(), 1);
  assert.deepEqual(calls.map((x) => x.cmd), [["GET", COUNTER_KEY], ["INCR", COUNTER_KEY], ["INCR", COUNTER_KEY], ["DECR", COUNTER_KEY], ["GET", COUNTER_KEY]]);
  assert.ok(calls.every((x) => x.auth === "Bearer TOK" && x.url === "https://redis.example.upstash.io"));
  const failing = new UpstashCounter("https://r.example", "T", COUNTER_KEY, async () => ({ ok: false, status: 500, json: async () => ({}) }));
  await assert.rejects(failing.get());
});

test("counter store outage fails closed: no sponsorship, no crash", async () => {
  const broken = { get: async () => { throw new Error("redis down"); }, incr: async () => { throw new Error("redis down"); }, decr: async () => { throw new Error("redis down"); } };
  const f = upstream();
  for (const m of ["pm_getPaymasterStubData", "pm_getPaymasterData"]) { const o = await run(rpc(m), { counter: broken, fetchImpl: f }); assert.equal(o.json.error.code, -32603); }
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await gasStatus(ENV, broken), { gasCountdown: null, upstream: UPSTREAM });
});

test("getCounter: in-memory fallback without Upstash env, shared Upstash counter with it", () => {
  assert.ok(getCounter({}) instanceof MemoryCounter);
  assert.equal(getCounter({}), getCounter({}), "same instance per process");
  assert.ok(getCounter({ UPSTASH_REDIS_REST_URL: "https://r.example", UPSTASH_REDIS_REST_TOKEN: "t" }) instanceof UpstashCounter);
  assert.ok(getCounter({ UPSTASH_REDIS_REST_URL: "https://r.example" }) instanceof MemoryCounter, "URL without token is not enough");
});

// ------------------------------------------------------------------ /api/config
const call = async (env, counter, headers = { host: "asteroidsshooter.app" }) => { const res = fakeRes(); await configHandler({ method: "GET", headers }, res, { env, counter }); return res; };
const flat = (r) => JSON.stringify(r.body) + JSON.stringify(r.h);

test("/api/config: unset CDP_PAYMASTER_URL -> gasCountdown null, no paymasterUrl (off by default)", async () => {
  const r = await call({}, new MemoryCounter());
  assert.equal(r.statusCode, 200); assert.equal(r.body.gasCountdown, null); assert.equal("paymasterUrl" in r.body, false);
  assert.equal(r.h["Cache-Control"], "public, max-age=60");
});

test("/api/config: configured -> countdown numbers and OUR proxy URL, never CDP_PAYMASTER_URL", async () => {
  const counter = new MemoryCounter(); counter.n = 1;
  const r = await call(ENV, counter);
  assert.deepEqual(r.body.gasCountdown, { total: 3, used: 1, remaining: 2, active: true, persistent: false });
  assert.equal(r.body.paymasterUrl, "https://asteroidsshooter.app/api/paymaster");
  assert.ok(!flat(r).includes("SECRETKEY") && !flat(r).includes("developer.coinbase.com") && !flat(r).includes("rpc/v1"));
  assert.equal(r.h["Cache-Control"], "no-store", "live countdown is not cached");
});

test("/api/config: default budget shows 50,000 and persistent flag follows the Upstash env", async () => {
  const env = { CDP_PAYMASTER_URL: UPSTREAM, UPSTASH_REDIS_REST_URL: "https://r.example", UPSTASH_REDIS_REST_TOKEN: "t" };
  const counter = new MemoryCounter(); counter.n = 158;
  const r = await call(env, counter);
  assert.deepEqual(r.body.gasCountdown, { total: 50000, used: 158, remaining: 49842, active: true, persistent: true });
  assert.ok(!flat(r).includes("SECRETKEY") && !flat(r).includes("UPSTASH"));
});

test("/api/config: exhausted -> remaining 0, active false, paymasterUrl omitted; used is capped at total", async () => {
  const counter = new MemoryCounter(); counter.n = 3;
  let r = await call(ENV, counter);
  assert.deepEqual(r.body.gasCountdown, { total: 3, used: 3, remaining: 0, active: false, persistent: false });
  assert.equal("paymasterUrl" in r.body, false);
  counter.n = 99; r = await call(ENV, counter);
  assert.equal(r.body.gasCountdown.used, 3); assert.equal(r.body.gasCountdown.remaining, 0);
});

test("/api/config: FREE_GAS_TX_BUDGET=0 -> configured but inactive, no proxy URL", async () => {
  const r = await call({ CDP_PAYMASTER_URL: UPSTREAM, FREE_GAS_TX_BUDGET: "0" }, new MemoryCounter());
  assert.deepEqual(r.body.gasCountdown, { total: 0, used: 0, remaining: 0, active: false, persistent: false });
  assert.equal("paymasterUrl" in r.body, false);
});

test("/api/config: invalid CDP URL is treated as unset; counter outage hides free gas; proxy URL ignores a bad Host header", async () => {
  assert.equal((await call({ CDP_PAYMASTER_URL: "https://evil.example.com/x" }, new MemoryCounter())).body.gasCountdown, null);
  const broken = { get: async () => { throw new Error("down"); } };
  const r = await call(ENV, broken); assert.equal(r.body.gasCountdown, null); assert.equal("paymasterUrl" in r.body, false);
  const r2 = await call(ENV, new MemoryCounter(), { host: 'evil.com/"><script>' }); assert.equal("paymasterUrl" in r2.body, false);
  assert.equal(proxyUrlFor({ headers: { "x-forwarded-host": "asteroid-shooter-abc.vercel.app, other" } }), "https://asteroid-shooter-abc.vercel.app/api/paymaster");
});

test("/api/config never leaks any env secret (CDP key, Upstash token, paymaster URL)", async () => {
  const env = { ...ENV, CDP_API_KEY_ID: "kid-123", CDP_API_KEY_SECRET: "sek-456", UPSTASH_REDIS_REST_URL: "https://r.example", UPSTASH_REDIS_REST_TOKEN: "upstash-tok-789" };
  const counter = new MemoryCounter();
  const s = flat(await call(env, counter));
  for (const secret of ["kid-123", "sek-456", "upstash-tok-789", "SECRETKEY", "r.example"]) assert.ok(!s.includes(secret), secret);
});

// ------------------------------------------------------------------ /api/paymaster handler
test("/api/paymaster handler: POST only, JSON-RPC in/out, counts a sponsored tx, hides the upstream URL", async () => {
  const counter = new MemoryCounter(); const f = upstream();
  const res = fakeRes(); await paymasterHandler({ method: "POST", headers: {}, body: rpc("pm_getPaymasterData") }, res, { env: ENV, counter, fetchImpl: f, store: new MemoryStore() });
  assert.equal(res.statusCode, 200); assert.ok(res.body.result); assert.equal(await counter.get(), 1);
  assert.ok(!JSON.stringify(res.body).includes("SECRETKEY"));
  const g = fakeRes(); await paymasterHandler({ method: "GET", headers: {} }, g, { env: ENV, counter, fetchImpl: f });
  assert.equal(g.statusCode, 405);
  const bad = fakeRes(); await paymasterHandler({ method: "POST", headers: { origin: "https://evil.example" }, body: rpc("pm_getPaymasterData") }, bad, { env: ENV, counter, fetchImpl: f });
  assert.equal(bad.statusCode, 403); assert.equal(await counter.get(), 1, "disallowed origin does not count");
  const e = fakeRes(); await paymasterHandler({ method: "POST", headers: {}, body: rpc("eth_sendUserOperation") }, e, { env: ENV, counter, fetchImpl: f });
  assert.equal(e.body.error.code, -32601);
});
