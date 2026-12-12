// Gas sponsorship: a server-side ERC-7677 proxy in front of the CDP Paymaster, plus a persistent "free transactions" countdown.
// Pure node (fetch only), unit-tested with a mocked upstream and counter. The CDP paymaster URL is a server-only secret:
// it is never returned to the browser (the page only ever sees <origin>/api/paymaster).
//
// Env (Vercel, never in git):
//   CDP_PAYMASTER_URL    CDP Paymaster & Bundler endpoint (https://api.developer.coinbase.com/rpc/v1/base/<key>). Unset = sponsorship OFF.
//   FREE_GAS_TX_BUDGET   integer, how many sponsored transactions to give away in total. Default 50000. 0 = sponsorship off.
//                        Anything that is not a whole number >= 0 is treated as 0 (fail closed).
//   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN   persistent, shared counter. Without them the counter lives in the
//                        memory of one serverless instance (resets on cold start, not shared): fine for a preview, not for production.
import { isAddress } from "ethers";
import { RejectError } from "./signer.js";
import { limit } from "./guards.js";

export const COUNTER_KEY = "gas:sponsored:used"; // never expires
export const DEFAULT_BUDGET = 50000;
export const BASE_CHAIN_HEX = "0x2105";
export const ALLOWED_METHODS = ["pm_getPaymasterStubData", "pm_getPaymasterData"];
export const PM_LIMITS = { perSenderPerHour: 120 };
const MAX_BODY_CHARS = 100_000;

// ---------------------------------------------------------------- env
// CDP Paymaster & Bundler endpoint, e.g. https://api.developer.coinbase.com/rpc/v1/base/<client-key>. Base mainnet only.
export const PAYMASTER_HOSTS = ["api.developer.coinbase.com", "api.cdp.coinbase.com"];
export function paymasterUrl(env = process.env) {
  const raw = String(env.CDP_PAYMASTER_URL || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash || !PAYMASTER_HOSTS.includes(u.hostname)) return null;
    if (!/^\/rpc\/v1\/base(\/[A-Za-z0-9_-]{8,128})?\/?$/.test(u.pathname)) return null;
    return u.toString();
  } catch { return null; }
}

export function freeGasBudget(env = process.env) {
  const raw = env.FREE_GAS_TX_BUDGET;
  if (raw === undefined || String(raw).trim() === "") return DEFAULT_BUDGET;
  const s = String(raw).trim();
  return /^\d{1,12}$/.test(s) ? Number(s) : 0;
}

export const persistent = (env = process.env) => Boolean(env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN);

// ---------------------------------------------------------------- counters
export class MemoryCounter {
  constructor() { this.n = 0; }
  async get() { return this.n; }
  async incr() { return ++this.n; }
  async decr() { return --this.n; }
}

export class UpstashCounter {
  constructor(url, token, key = COUNTER_KEY, fetchImpl = fetch) { this.url = url.replace(/\/$/, ""); this.token = token; this.key = key; this.fetch = fetchImpl; }
  async cmd(...args) {
    const r = await this.fetch(this.url, { method: "POST", headers: { Authorization: `Bearer ${this.token}`, "content-type": "application/json" }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(`counter store ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error("counter store error");
    return j.result;
  }
  async get() { const v = await this.cmd("GET", this.key); return v === null || v === undefined ? 0 : Number(v); }
  async incr() { return Number(await this.cmd("INCR", this.key)); }
  async decr() { return Number(await this.cmd("DECR", this.key)); }
}

let _counter, _counterKey;
export function getCounter(env = process.env) {
  const k = persistent(env) ? env.UPSTASH_REDIS_REST_URL : "memory";
  if (!_counter || _counterKey !== k) {
    _counter = persistent(env) ? new UpstashCounter(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN) : new MemoryCounter();
    _counterKey = k;
  }
  return _counter;
}

// ---------------------------------------------------------------- public status (what /api/config shows)
// Returns { gasCountdown, upstream }. gasCountdown is null when sponsorship is not configured (or the counter cannot be read:
// fail closed, no free gas). upstream is the validated secret URL (server side only).
export async function gasStatus(env = process.env, counter = getCounter(env)) {
  const upstream = paymasterUrl(env);
  if (!upstream) return { gasCountdown: null, upstream: null };
  const total = freeGasBudget(env);
  let used;
  try { used = Math.max(0, await counter.get()); } catch { console.error("gas counter unreadable"); return { gasCountdown: null, upstream }; }
  const remaining = Math.max(0, total - used);
  return { gasCountdown: { total, used: Math.min(used, total), remaining, active: remaining > 0, persistent: persistent(env) }, upstream };
}

// Our own proxy URL for the page (same host the page was loaded from). Never the CDP URL.
export function proxyUrlFor(req) {
  const host = String(req.headers?.["x-forwarded-host"] || req.headers?.host || "").split(",")[0].trim().toLowerCase();
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/.test(host)) return null;
  return `https://${host}/api/paymaster`;
}

// ---------------------------------------------------------------- ERC-7677 proxy
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
export const EXHAUSTED_MSG = "free gas credits exhausted";

// Returns { status, json }. JSON-RPC level problems answer HTTP 200 with an error object, like a real node.
export async function handlePaymasterRpc({ body, env = process.env, counter = getCounter(env), store = null, fetchImpl = fetch }) {
  let req;
  try { req = typeof body === "string" ? (body.length > MAX_BODY_CHARS ? null : JSON.parse(body || "null")) : body; } catch { req = null; }
  if (!req || typeof req !== "object" || Array.isArray(req) || req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return { status: 200, json: rpcError(req && typeof req === "object" ? req.id : null, -32600, "invalid request") };
  }
  const id = req.id;
  if (!ALLOWED_METHODS.includes(req.method)) return { status: 200, json: rpcError(id, -32601, "method not allowed") };

  // ERC-7677: params = [userOp, entryPoint, chainId, context?]
  const p = req.params;
  const op = Array.isArray(p) ? p[0] : null;
  const okParams = Array.isArray(p) && p.length >= 3 && p.length <= 4 && op && typeof op === "object" && !Array.isArray(op)
    && isAddress(String(op.sender || "")) && isAddress(String(p[1] || "")) && String(p[2]).toLowerCase() === BASE_CHAIN_HEX
    && (op.callData === undefined || (typeof op.callData === "string" && /^0x([0-9a-fA-F]{2})*$/.test(op.callData) && op.callData.length <= 40_000));
  if (!okParams) return { status: 200, json: rpcError(id, -32602, "invalid params (Base mainnet user operation required)") };

  const upstream = paymasterUrl(env);
  const budget = freeGasBudget(env);
  if (!upstream || budget === 0) return { status: 200, json: rpcError(id, -32001, "sponsorship is off") };
  if (store) {
    try { await limit(store, `pm:s:${String(op.sender).toLowerCase()}`, PM_LIMITS.perSenderPerHour, 3600); }
    catch (e) { if (e instanceof RejectError) return { status: 200, json: rpcError(id, -32001, "rate limit, slow down") }; throw e; }
  }

  const isData = req.method === "pm_getPaymasterData";
  let counted = false;
  try {
    if (isData) {
      const n = await counter.incr();
      counted = true;
      if (n > budget) { await counter.decr().catch(() => {}); counted = false; return { status: 200, json: rpcError(id, -32001, EXHAUSTED_MSG) }; }
    } else {
      const used = await counter.get();
      if (used >= budget) return { status: 200, json: rpcError(id, -32001, EXHAUSTED_MSG) };
    }
  } catch {
    console.error("gas counter unavailable");
    return { status: 200, json: rpcError(id, -32603, "sponsorship temporarily unavailable") };
  }

  // Forward exactly the validated request. A failed upstream call must not burn a free transaction.
  const refund = async () => { if (counted) { counted = false; await counter.decr().catch(() => {}); } };
  try {
    const r = await fetchImpl(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method: req.method, params: p }) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || typeof j !== "object" || j.error || j.result === undefined) {
      await refund();
      const msg = j?.error?.message && typeof j.error.message === "string" ? String(j.error.message).slice(0, 200) : "paymaster rejected the request";
      return { status: 200, json: rpcError(id, typeof j?.error?.code === "number" ? j.error.code : -32001, msg) };
    }
    return { status: 200, json: { jsonrpc: "2.0", id, result: j.result } };
  } catch {
    await refund();
    console.error("paymaster upstream failed");
    return { status: 200, json: rpcError(id, -32603, "paymaster unavailable") };
  }
}
