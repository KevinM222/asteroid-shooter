// UpstashKV against a mocked fetch that speaks the real Upstash REST /pipeline response shape:
// one entry per command, e.g. [{"result":[v1,v2]}] for MGET, [{"result":1},{"result":0}] for INCR+EXPIRE.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Wallet, getAddress } from "ethers";
import {
  MemoryKV, UpstashKV, getKV, profileMessage, issueNonce, saveProfile, getProfiles, getStoredProfile, resolveNames,
} from "../profiles.js";
import handler from "../../api/profile.js";

function mockUpstash() {
  const db = new Map(); // key -> { v, exp }
  const calls = [];
  const live = (k) => { const e = db.get(k); if (!e) return null; if (e.exp && e.exp <= Date.now()) { db.delete(k); return null; } return e; };
  const run = (cmd) => {
    const [op, ...a] = cmd;
    switch (String(op).toUpperCase()) {
      case "MGET": return a.map((k) => live(k)?.v ?? null);
      case "GET": return live(a[0])?.v ?? null;
      case "SET": {
        let ttl = 0;
        for (let i = 2; i < a.length; i++) if (String(a[i]).toUpperCase() === "EX") ttl = Number(a[i + 1]);
        db.set(a[0], { v: String(a[1]), exp: ttl ? Date.now() + ttl * 1000 : 0 });
        return "OK";
      }
      case "DEL": { let n = 0; for (const k of a) if (db.delete(k)) n++; return n; }
      case "INCR": { const e = live(a[0]); const n = e ? Number(e.v) + 1 : 1; db.set(a[0], { v: String(n), exp: e ? e.exp : 0 }); return n; }
      case "EXPIRE": { const e = live(a[0]); if (!e) return 0; const nx = a.slice(2).some((x) => String(x).toUpperCase() === "NX"); if (nx && e.exp) return 0; e.exp = Date.now() + Number(a[1]) * 1000; return 1; }
      default: throw new Error("unsupported " + op);
    }
  };
  const fetchImpl = async (url, init) => {
    assert.match(String(url), /\/pipeline$/);
    assert.match(init.headers.Authorization, /^Bearer /);
    const cmds = JSON.parse(init.body);
    calls.push(cmds);
    const out = cmds.map((c) => { try { return { result: run(c) }; } catch (e) { return { error: e.message }; } });
    return { ok: true, status: 200, json: async () => out };
  };
  return { db, calls, fetchImpl };
}

async function withMock(fn) {
  const m = mockUpstash();
  const orig = globalThis.fetch;
  globalThis.fetch = m.fetchImpl;
  try { return await fn(m); } finally { globalThis.fetch = orig; }
}

function mockRes() {
  const r = { statusCode: 200, headers: {}, body: null };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

const failingProviders = { base: { call: async () => { throw new Error("x"); } }, mainnet: { lookupAddress: async () => { throw new Error("x"); } } };

test("UpstashKV: get/set/del/incr return the same shapes as MemoryKV (pipeline results unwrapped)", async () => {
  await withMock(async (m) => {
    const up = new UpstashKV("https://example.upstash.io", "tok");
    const mem = new MemoryKV();
    assert.deepEqual(await up.get([]), []);
    assert.deepEqual(await up.get(["a", "b"]), [null, null]);
    for (const kv of [up, mem]) { await kv.set("a", "one", 60); await kv.set("b", "two"); }
    const g1 = await up.get(["a", "b", "missing"]);
    assert.deepEqual(g1, ["one", "two", null]);
    assert.deepEqual(g1, await mem.get(["a", "b", "missing"]));
    assert.deepEqual(await up.get(["b"]), ["two"]);
    assert.deepEqual(m.calls.at(-1), [["MGET", "b"]]);
    const seq = [];
    for (const kv of [up, mem]) { const r = []; for (let i = 0; i < 3; i++) r.push(await kv.incr("rl", 60)); seq.push(r); }
    assert.deepEqual(seq[0], [1, 2, 3]);
    assert.deepEqual(seq[0], seq[1]);
    assert.equal(typeof seq[0][0], "number");
    await up.del("a"); await mem.del("a");
    assert.deepEqual(await up.get(["a"]), [null]);
    assert.deepEqual(await up.get(["a"]), await mem.get(["a"]));
  });
});

test("UpstashKV: getProfiles returns Basename strings (cached and fresh), nicknames win, no arrays", async () => {
  await withMock(async (m) => {
    const up = new UpstashKV("https://example.upstash.io", "tok");
    const a = "0x" + "22".repeat(20), b = "0x" + "33".repeat(20), c = "0x" + "55".repeat(20);
    await up.set("prof:ens:" + a, "comet.base.eth", 60);
    await up.set("prof:ens:" + b, "-", 60);
    await up.set("prof:p:" + b, JSON.stringify({ n: "Nova", c: "DE" }));
    let out = await getProfiles(up, [a, b, c], { providers: failingProviders });
    assert.deepEqual([out[a].name, out[a].source], ["comet.base.eth", "ens"]);
    assert.deepEqual([out[b].name, out[b].source, out[b].nickname, out[b].country], ["Nova", "nickname", "Nova", "DE"]);
    assert.deepEqual([out[c].name, out[c].source, out[c].ensName], [null, "address", null]);
    for (const p of Object.values(out)) for (const k of ["name", "ensName", "nickname"]) assert.ok(p[k] === null || typeof p[k] === "string", k);
    // Fresh lookup (cache miss) path with a stubbed Basename resolver.
    const d = "0x" + "66".repeat(20);
    const names = await resolveNames(up, [d], { providers: { base: { call: async () => { throw new Error("x"); } }, mainnet: {} }, timeoutMs: 50 });
    assert.equal(names[d], null);
    // Stored profile read back through getStoredProfile.
    await up.set("prof:p:" + a, JSON.stringify({ n: "Ace", c: "US" }));
    assert.deepEqual(await getStoredProfile(up, getAddress(a)), { nickname: "Ace", country: "US" });
    assert.deepEqual(await getStoredProfile(up, getAddress(c)), { nickname: null, country: null });
    void m;
  });
});

test("UpstashKV: name fallback still looks up when the cache holds a non-string value", async () => {
  const weird = { async get(keys) { return keys.map(() => [null]); }, async set() {} };
  const a = "0x" + "77".repeat(20);
  const names = await resolveNames(weird, [a], { providers: failingProviders });
  assert.equal(names[a], null);
  const out = await getProfiles(weird, [a], { providers: failingProviders });
  assert.equal(out[a].name, null);
  assert.equal(out[a].source, "address");
});

test("UpstashKV: nonce issue -> signed save -> nonce consumed; missing nonce is a 400, not a 500", async () => {
  await withMock(async () => {
    const up = new UpstashKV("https://example.upstash.io", "tok");
    const w = Wallet.createRandom();
    // No nonce issued yet: proper 4xx.
    await assert.rejects(
      saveProfile(up, { address: w.address, nickname: "Ace", country: "US", nonce: "nope", signature: "0x" }, {}),
      (e) => e.status === 400 && /expired/i.test(e.message),
    );
    const n = await issueNonce(up, w.address);
    assert.match(n.nonce, /^[0-9a-f]{32}$/);
    const storedRaw = (await up.get(["prof:nonce:" + w.address.toLowerCase()]))[0];
    assert.equal(typeof storedRaw, "string");
    assert.equal(JSON.parse(storedRaw).nonce, n.nonce);
    // Wrong nonce string -> 400.
    await assert.rejects(
      saveProfile(up, { address: w.address, nickname: "Ace", country: "US", nonce: "wrong", signature: "0x" }, {}),
      (e) => e.status === 400,
    );
    const message = profileMessage({ address: getAddress(w.address), nickname: "Ace", country: "US", nonce: n.nonce, issuedAt: n.issuedAt, expiresAt: n.expiresAt });
    const signature = await w.signMessage(message);
    const saved = await saveProfile(up, { address: w.address, nickname: "Ace", country: "us", nonce: n.nonce, signature }, {});
    assert.deepEqual([saved.nickname, saved.country], ["Ace", "US"]);
    const p = (await getProfiles(up, [w.address], { providers: failingProviders }))[w.address.toLowerCase()];
    assert.deepEqual([p.name, p.source, p.nickname, p.country], ["Ace", "nickname", "Ace", "US"]);
    // Replay: nonce consumed -> 400.
    await assert.rejects(
      saveProfile(up, { address: w.address, nickname: "Ace", country: "US", nonce: n.nonce, signature }, {}),
      (e) => e.status === 400 && /expired/i.test(e.message),
    );
  });
});

test("API over Upstash: list returns string names; save without a nonce returns 400; rate limit counts up", async () => {
  await withMock(async (m) => {
    const savedEnv = { u: process.env.KV_REST_API_URL, t: process.env.KV_REST_API_TOKEN, u2: process.env.UPSTASH_REDIS_REST_URL, t2: process.env.UPSTASH_REDIS_REST_TOKEN };
    delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.KV_REST_API_URL = "https://mock-api-test.upstash.io";
    process.env.KV_REST_API_TOKEN = "tok";
    try {
      const kv = getKV();
      assert.ok(kv instanceof UpstashKV, "handler uses Upstash when KV_REST_API_* are set");
      const a = "0xacfca8bc6567e7db35ad8c814756695dad1cfb30";
      await kv.set("prof:ens:" + a, "testwallet001.base.eth", 60);
      let res = mockRes();
      await handler({ method: "GET", url: "/api/profile?addresses=" + a, headers: { "x-forwarded-for": "203.0.113.9" } }, res);
      assert.equal(res.statusCode, 200);
      const p = res.body.profiles[a];
      assert.equal(typeof p.name, "string");
      assert.equal(p.name, "testwallet001.base.eth");
      assert.equal(p.source, "ens");

      // Nonce via API, then signed save via API.
      const w = Wallet.createRandom();
      res = mockRes();
      await handler({ method: "GET", url: "/api/profile?nonce=1&address=" + w.address, headers: { "x-forwarded-for": "203.0.113.9" } }, res);
      assert.equal(res.statusCode, 200);
      const n = res.body;
      assert.match(n.nonce, /^[0-9a-f]{32}$/);
      const message = profileMessage({ address: getAddress(w.address), nickname: "Rocket", country: "", nonce: n.nonce, issuedAt: n.issuedAt, expiresAt: n.expiresAt });
      res = mockRes();
      await handler({ method: "POST", url: "/api/profile", headers: { "x-forwarded-for": "203.0.113.9" }, body: { address: w.address, nickname: "Rocket", country: "", nonce: n.nonce, signature: await w.signMessage(message) } }, res);
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal(res.body.storage, "upstash");

      // Save with no nonce outstanding (fresh wallet) -> 400 "expired", never 500.
      const w2 = Wallet.createRandom();
      res = mockRes();
      await handler({ method: "POST", url: "/api/profile", headers: { "x-forwarded-for": "203.0.113.10" }, body: { address: w2.address, nickname: "Ghost", country: "", nonce: "abc", signature: "0x" + "11".repeat(65) } }, res);
      assert.equal(res.statusCode, 400, JSON.stringify(res.body));
      assert.match(res.body.error, /expired/i);

      // Rate limiter: profile list allows 120 per IP per minute, the 121st is 429.
      let last = 0;
      for (let i = 0; i < 121; i++) {
        res = mockRes();
        await handler({ method: "GET", url: "/api/profile?addresses=" + a, headers: { "x-forwarded-for": "198.51.100.7" } }, res);
        last = res.statusCode;
        if (i === 0) assert.equal(res.statusCode, 200);
      }
      assert.equal(last, 429);
      const incrCalls = m.calls.filter((c) => c[0][0] === "INCR" && String(c[0][1]).includes("198.51.100.7"));
      assert.equal(incrCalls.length, 121);
    } finally {
      if (savedEnv.u === undefined) delete process.env.KV_REST_API_URL; else process.env.KV_REST_API_URL = savedEnv.u;
      if (savedEnv.t === undefined) delete process.env.KV_REST_API_TOKEN; else process.env.KV_REST_API_TOKEN = savedEnv.t;
      if (savedEnv.u2 !== undefined) process.env.UPSTASH_REDIS_REST_URL = savedEnv.u2;
      if (savedEnv.t2 !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = savedEnv.t2;
    }
  });
});
