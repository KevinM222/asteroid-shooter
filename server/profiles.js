// Leaderboard profiles: custom nicknames, auto Basename / ENS names and opt-in country flags.
// Presentation only: no contract calls that change state, no gameplay, scoring or cosmetics changes.
// Nicknames/flags are saved only after a free personal_sign (EIP-191) from the wallet itself.
import { randomBytes } from "node:crypto";
import {
  getAddress, isAddress, verifyMessage, hashMessage, Interface, JsonRpcProvider, AbiCoder, namehash,
} from "ethers";
import { RejectError } from "./signer.js";

// ---------------------------------------------------------------- storage (Upstash REST / in-memory fallback)
// Reuses the same env vars as the rate limiter (UPSTASH_REDIS_REST_URL/_TOKEN). Vercel's Upstash integration
// may name them KV_REST_API_URL/_TOKEN instead, so both are accepted.
export function kvConfig(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

export class MemoryKV {
  constructor() { this.m = new Map(); }
  _live(k, now = Date.now()) { const e = this.m.get(k); if (!e) return null; if (e.exp && e.exp <= now) { this.m.delete(k); return null; } return e; }
  async get(keys) { return keys.map((k) => this._live(k)?.v ?? null); }
  async set(k, v, ttlSec) { this.m.set(k, { v, exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 }); }
  async del(k) { this.m.delete(k); }
  async incr(k, ttlSec) { const e = this._live(k); if (e) { e.v = String(Number(e.v) + 1); return Number(e.v); } this.m.set(k, { v: "1", exp: Date.now() + ttlSec * 1000 }); return 1; }
}

export class UpstashKV {
  constructor(url, token) { this.url = url; this.token = token; }
  async pipe(cmds) {
    const r = await fetch(this.url + "/pipeline", {
      method: "POST",
      headers: { Authorization: "Bearer " + this.token, "content-type": "application/json" },
      body: JSON.stringify(cmds),
    });
    if (!r.ok) throw new Error("profile store " + r.status);
    const out = await r.json();
    return out.map((x) => { if (x.error) throw new Error("profile store error"); return x.result; });
  }
  // pipe() returns one result per command, so MGET's result is the first (only) element: [[v1, v2, ...]].
  // Unwrap it so get() returns the same flat array as MemoryKV.get().
  async get(keys) {
    if (!keys.length) return [];
    const [vals] = await this.pipe([["MGET", ...keys]]);
    if (!Array.isArray(vals)) return keys.map(() => null);
    return keys.map((_, i) => (vals[i] === undefined ? null : vals[i]));
  }
  async set(k, v, ttlSec) { await this.pipe([ttlSec ? ["SET", k, v, "EX", String(ttlSec)] : ["SET", k, v]]); }
  async del(k) { await this.pipe([["DEL", k]]); }
  async incr(k, ttlSec) { const [n] = await this.pipe([["INCR", k], ["EXPIRE", k, String(ttlSec), "NX"]]); return Number(n); }
}

let _kv, _kvKey;
export function getKV(env = process.env) {
  const c = kvConfig(env);
  const key = c ? c.url : "memory";
  if (!_kv || _kvKey !== key) { _kv = c ? new UpstashKV(c.url, c.token) : sharedMemory(); _kvKey = key; }
  return _kv;
}
// Without Upstash, keep one in-memory store per warm instance (best effort only).
const G = globalThis;
function sharedMemory() { return (G.__astProfileMem ||= new MemoryKV()); }

// ---------------------------------------------------------------- nickname validation
export const NICK_MIN = 3, NICK_MAX = 16;
const NICK_RE = /^[A-Za-z0-9 _-]+$/;

// Reserved / impersonation words (checked against the name with spaces, _ and - removed).
const RESERVED = [
  "admin", "administrator", "moderator", "official", "owner", "support", "staff", "system", "asteroidshooter",
  "asteroids", "asteroid", "team", "developer", "dev", "null", "undefined", "anonymous", "you",
];

// Profanity / slur filter. Matched on a normalised form (lowercase, leetspeak folded, separators removed).
const BAD_SUBSTRINGS = [
  "fuck", "shit", "bitch", "cunt", "asshole", "dick", "pussy", "cock", "slut", "whore", "bastard", "damn",
  "nigg", "faggot", "fag", "retard", "tranny", "chink", "spic", "kike", "wetback", "gook",
  "nazi", "hitler", "rape", "rapist", "pedo", "porn", "penis", "vagina", "dildo", "jerkoff",
  "motherf", "jackass", "dumbass", "wanker", "twat", "bollocks", "beaner",
];
// Short words that are only bad on their own (avoid false positives inside normal names).
const BAD_EXACT = ["ass", "cum", "tit", "tits", "hoe", "kkk", "anal"];

const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b", 9: "g", "@": "a", $: "s", "!": "i" };
export function normalizeForFilter(s) {
  return String(s).toLowerCase().replace(/[ _\-]/g, "").replace(/[01345789@$!]/g, (c) => LEET[c]).replace(/(.)\1{2,}/g, "$1$1");
}

/** Returns the cleaned nickname ("" means clear), or throws RejectError(400). */
export function validateNickname(input) {
  if (input == null) return "";
  if (typeof input !== "string") throw new RejectError(400, "Nickname must be text.");
  const n = input.replace(/\s+/g, " ").trim();
  if (n === "") return "";
  if (!NICK_RE.test(n)) throw new RejectError(400, "Use only letters, numbers, spaces, _ and -.");
  if (n.length < NICK_MIN || n.length > NICK_MAX) throw new RejectError(400, "Nickname must be " + NICK_MIN + "-" + NICK_MAX + " characters.");
  if (!/[A-Za-z0-9]/.test(n)) throw new RejectError(400, "Nickname needs at least one letter or number.");
  if (/^0x/i.test(n)) throw new RejectError(400, "Nickname can't look like a wallet address.");
  const norm = normalizeForFilter(n);
  const squash = n.toLowerCase().replace(/[ _-]/g, "");
  for (const r of RESERVED) if (norm === r || squash === r || squash.replace(/\d/g, "") === r) throw new RejectError(400, "That nickname is reserved.");
  if (BAD_EXACT.includes(norm) || BAD_EXACT.includes(squash)) throw new RejectError(400, "Please pick a different nickname.");
  for (const b of BAD_SUBSTRINGS) if (norm.includes(b) || squash.includes(b)) throw new RejectError(400, "Please pick a different nickname.");
  return n;
}

// ---------------------------------------------------------------- country codes
// ISO 3166-1 alpha-2 (officially assigned codes).
export const COUNTRY_CODES = new Set(("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
  "NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW").split(" "));

/** "" / null = no flag. Returns an upper-case code or throws. */
export function validateCountry(input) {
  if (input == null) return "";
  if (typeof input !== "string") throw new RejectError(400, "Bad country.");
  const c = input.trim().toUpperCase();
  if (c === "" || c === "NONE") return "";
  if (!/^[A-Z]{2}$/.test(c) || !COUNTRY_CODES.has(c)) throw new RejectError(400, "Unknown country.");
  return c;
}

export function suggestedCountry(headers = {}) {
  const h = headers["x-vercel-ip-country"];
  const c = String((Array.isArray(h) ? h[0] : h) || "").trim().toUpperCase();
  return COUNTRY_CODES.has(c) ? c : null;
}

// ---------------------------------------------------------------- signed message
export const NONCE_TTL_SEC = 10 * 60;
export const PROFILE_DOMAIN = "asteroidsshooter.app";

export function profileMessage({ address, nickname, country, nonce, issuedAt, expiresAt }) {
  return [
    "Asteroid Shooter: update leaderboard profile",
    "",
    "Wallet: " + getAddress(address),
    "Nickname: " + (nickname ? nickname : "(none)"),
    "Country flag: " + (country ? country : "(none)"),
    "Nonce: " + nonce,
    "Issued: " + new Date(issuedAt).toISOString(),
    "Expires: " + new Date(expiresAt).toISOString(),
    "",
    "This is a free signature. It does not send a transaction or cost gas.",
    "Site: " + PROFILE_DOMAIN,
  ].join("\n");
}

const nonceKey = (a) => "prof:nonce:" + a.toLowerCase();
const profKey = (a) => "prof:p:" + a.toLowerCase();
const ensKey = (a) => "prof:ens:" + a.toLowerCase();

export async function issueNonce(kv, address, now = Date.now()) {
  const a = getAddress(address);
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = now + NONCE_TTL_SEC * 1000;
  await kv.set(nonceKey(a), JSON.stringify({ nonce, issuedAt: now, expiresAt }), NONCE_TTL_SEC);
  return { address: a, nonce, issuedAt: now, expiresAt };
}

// ---------------------------------------------------------------- signature verification (EOA + smart wallets)
const ERC1271_MAGIC = "0x1626ba7e";
const ERC6492_MAGIC = "6492649264926492649264926492649264926492649264926492649264926492";

const i1271 = new Interface(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]);

function unwrap6492(sig) {
  const hex = sig.toLowerCase().replace(/^0x/, "");
  if (!hex.endsWith(ERC6492_MAGIC) || hex.length <= 64) return sig;
  try {
    const [, , inner] = AbiCoder.defaultAbiCoder().decode(["address", "bytes", "bytes"], "0x" + hex.slice(0, -64));
    return inner;
  } catch { return sig; }
}

/** True if signature is a valid personal_sign of message by address (EOA, or ERC-1271 / ERC-6492 smart wallet). */
export async function verifyProfileSignature({ address, message, signature, provider }) {
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]*$/.test(signature) || signature.length < 4 || signature.length > 16386) return false;
  const want = getAddress(address);
  try { if (getAddress(verifyMessage(message, signature)) === want) return true; } catch {}
  const inner = unwrap6492(signature);
  if (inner !== signature) { try { if (getAddress(verifyMessage(message, inner)) === want) return true; } catch {} }
  if (!provider) return false;
  try {
    const code = await provider.getCode(want);
    if (!code || code === "0x") return false;
    const hash = hashMessage(message);
    for (const sig of inner !== signature ? [inner, signature] : [signature]) {
      try {
        const ret = await provider.call({ to: want, data: i1271.encodeFunctionData("isValidSignature", [hash, sig]) });
        if (ret && ret.slice(0, 10).toLowerCase() === ERC1271_MAGIC) return true;
      } catch {}
    }
  } catch {}
  return false;
}

export const LIMITS = { savesPerWalletPerHour: 10, savesPerIpPerHour: 40, noncePerIpPerMin: 20 };

/**
 * Save (or clear) a profile. body: { address, nickname, country, nonce, signature }.
 * The message is rebuilt on the server from the stored nonce, so the client can't sign something else.
 */
export async function saveProfile(kv, body, { provider, now = Date.now() } = {}) {
  if (!isAddress(body?.address)) throw new RejectError(400, "Bad wallet address.");
  const address = getAddress(body.address);
  const nickname = validateNickname(body.nickname);
  const country = validateCountry(body.country);
  const expired = () => new RejectError(400, "Sign-in request expired. Please try again.");
  const [raw] = await kv.get([nonceKey(address)]);
  if (typeof raw !== "string" || !raw) throw expired();
  let stored;
  try { stored = JSON.parse(raw); } catch { throw expired(); }
  if (!stored || typeof stored !== "object") throw expired();
  if (typeof body.nonce !== "string" || body.nonce !== stored.nonce) throw new RejectError(400, "Sign-in request expired. Please try again.");
  if (now > stored.expiresAt) { await kv.del(nonceKey(address)); throw new RejectError(400, "Sign-in request expired. Please try again."); }
  const message = profileMessage({ address, nickname, country, nonce: stored.nonce, issuedAt: stored.issuedAt, expiresAt: stored.expiresAt });
  const ok = await verifyProfileSignature({ address, message, signature: body.signature, provider });
  if (!ok) throw new RejectError(401, "Signature doesn't match this wallet.");
  await kv.del(nonceKey(address)); // one-time use
  if (!nickname && !country) await kv.del(profKey(address));
  else await kv.set(profKey(address), JSON.stringify({ n: nickname, c: country, t: now }));
  return { address, nickname: nickname || null, country: country || null };
}

export async function getStoredProfile(kv, address) {
  const [raw] = await kv.get([profKey(address)]);
  if (typeof raw !== "string" || !raw) return { nickname: null, country: null };
  try {
    const p = JSON.parse(raw);
    return {
      nickname: typeof p?.n === "string" && p.n ? p.n : null,
      country: typeof p?.c === "string" && p.c ? p.c : null,
    };
  } catch { return { nickname: null, country: null }; }
}

// ---------------------------------------------------------------- Basename / ENS names
export const ENS_TTL_SEC = 24 * 60 * 60;
const BASENAMES_REGISTRY = "0xb94704422c2a1e396835a571837aa5ae53285a95";
const regIface = new Interface(["function resolver(bytes32 node) view returns (address)"]);
const nameIface = new Interface(["function name(bytes32 node) view returns (string)"]);
const addrIface = new Interface(["function addr(bytes32 node) view returns (address)"]);

let _baseProv, _mainProv;
export function nameProviders(env = process.env) {
  if (!_baseProv) _baseProv = new JsonRpcProvider(env.BASE_RPC_URL || "https://mainnet.base.org", 8453, { staticNetwork: true });
  if (!_mainProv) _mainProv = new JsonRpcProvider(env.MAINNET_RPC_URL || "https://ethereum-rpc.publicnode.com", 1, { staticNetwork: true });
  return { base: _baseProv, mainnet: _mainProv };
}

async function call(p, to, data) { return p.call({ to, data }); }

async function registryResolver(p, registry, node) {
  const r = await call(p, registry, regIface.encodeFunctionData("resolver", [node]));
  const a = regIface.decodeFunctionResult("resolver", r)[0];
  return a === "0x0000000000000000000000000000000000000000" ? null : a;
}

const NAME_OK = (n) => typeof n === "string" && n.length > 0 && n.length <= 64 && /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(n);

/** Basename primary name via Base L2 reverse (80002105.reverse, then legacy addr.reverse), forward-verified. */
export async function lookupBasename(address, p) {
  const a = getAddress(address);
  const label = a.slice(2).toLowerCase();
  for (const ns of ["80002105.reverse", "addr.reverse"]) {
    try {
      const node = namehash(label + "." + ns);
      const res = await registryResolver(p, BASENAMES_REGISTRY, node);
      if (!res) continue;
      const name = nameIface.decodeFunctionResult("name", await call(p, res, nameIface.encodeFunctionData("name", [node])))[0];
      if (!NAME_OK(name) || !name.toLowerCase().endsWith(".base.eth")) continue;
      const fwdRes = await registryResolver(p, BASENAMES_REGISTRY, namehash(name.toLowerCase()));
      if (!fwdRes) continue;
      const fwd = addrIface.decodeFunctionResult("addr", await call(p, fwdRes, addrIface.encodeFunctionData("addr", [namehash(name.toLowerCase())])))[0];
      if (getAddress(fwd) === a) return name;
    } catch {}
  }
  return null;
}

/** ENS primary name on Ethereum mainnet (forward-verified by the resolver lookup). */
export async function lookupEns(address, p) {
  try {
    const n = await p.lookupAddress(getAddress(address));
    return NAME_OK(n) ? n : null;
  } catch { return null; }
}

const withTimeout = (pr, ms) => Promise.race([pr, new Promise((r) => setTimeout(() => r(undefined), ms))]);

/** Returns { [lowercase address]: name|null }. Cached ~24h in KV. Never throws. */
export async function resolveNames(kv, addresses, { providers, timeoutMs = 6000 } = {}) {
  const out = {};
  const addrs = [...new Set(addresses.map((a) => a.toLowerCase()))];
  let cached = [];
  try { cached = await kv.get(addrs.map(ensKey)); } catch {}
  const misses = [];
  addrs.forEach((a, i) => {
    const c = cached[i];
    // Only trust plain strings from the cache; anything else is treated as a miss and looked up again.
    if (typeof c === "string") out[a] = c === "-" ? null : c;
    else misses.push(a);
  });
  if (misses.length) {
    const prov = providers || nameProviders();
    await Promise.all(misses.map(async (a) => {
      let name = null, failed = false;
      try {
        const bn = await withTimeout(lookupBasename(a, prov.base), timeoutMs);
        if (bn === undefined) failed = true;
        name = bn || null;
        if (!name) {
          const en = await withTimeout(lookupEns(a, prov.mainnet), timeoutMs);
          if (en === undefined) failed = true;
          name = en || null;
        }
      } catch { failed = true; }
      out[a] = name;
      // Don't cache failures/timeouts for long.
      try { await kv.set(ensKey(a), name || "-", failed && !name ? 10 * 60 : ENS_TTL_SEC); } catch {}
    }));
  }
  return out;
}

/** nickname > Basename/ENS > null (client then shows the row exactly as today). */
export function displayFor({ nickname, ensName }) {
  if (typeof nickname === "string" && nickname) return { name: nickname, source: "nickname" };
  if (typeof ensName === "string" && ensName) return { name: ensName, source: "ens" };
  return { name: null, source: "address" };
}

export async function getProfiles(kv, addresses, opts = {}) {
  const addrs = [...new Set(addresses.filter((a) => isAddress(a)).map((a) => getAddress(a).toLowerCase()))].slice(0, 25);
  let stored = [];
  try { stored = await kv.get(addrs.map(profKey)); } catch {}
  const profs = {};
  addrs.forEach((a, i) => {
    let p = {};
    try { p = typeof stored[i] === "string" && stored[i] ? JSON.parse(stored[i]) : {}; } catch {}
    if (!p || typeof p !== "object") p = {};
    profs[a] = {
      nickname: typeof p.n === "string" && p.n ? p.n : null,
      country: typeof p.c === "string" && COUNTRY_CODES.has(p.c) ? p.c : null,
    };
  });
  // Look up Basename/ENS for everyone (cached ~24h) so ensName is filled in even when a nickname is set;
  // the wallet bar shows the Basename first. The leaderboard "name" below still prefers the nickname.
  const names = addrs.length ? await resolveNames(kv, addrs, opts) : {};
  const out = {};
  for (const a of addrs) {
    const d = displayFor({ nickname: profs[a].nickname, ensName: names[a] || null });
    out[a] = { name: d.name, source: d.source, nickname: profs[a].nickname, ensName: names[a] || null, country: profs[a].country };
  }
  return out;
}
