// /api/profile
//   GET  /api/profile?addresses=0x..,0x..  -> { profiles: { "0x..": { name, source, nickname, ensName, country } }, suggestedCountry, storage }
//   GET  /api/profile?address=0x..&nonce=1 -> { address, nonce, issuedAt, expiresAt }  (one-time, 10 min)
//   POST /api/profile { address, nickname, country, nonce, signature } -> saved profile
// Nicknames and flags are off-chain in the free Upstash database. Saving needs a free personal_sign from the wallet;
// no transaction, no gas. Without Upstash env vars, data lives only in the function's memory (best effort).
import { getAddress, isAddress } from "ethers";
import { RejectError } from "../server/signer.js";
import { clientIp } from "../server/guards.js";
import { strictCors } from "../server/http.js";
import {
  getKV, kvConfig, issueNonce, saveProfile, getProfiles, getStoredProfile, suggestedCountry, LIMITS, nameProviders,
} from "../server/profiles.js";

async function rl(kv, key, max, ttl) {
  const n = await kv.incr("prof:rl:" + key, ttl);
  if (n > max) throw new RejectError(429, "Too many tries. Please wait a bit and try again.");
}

export default async function handler(req, res) {
  if (strictCors(req, res, { methods: "GET, POST" })) return;
  try {
    const kv = getKV();
    const url = new URL(req.url || "/", "http://x");
    const ip = clientIp(req);
    if (req.method === "GET") {
      if (url.searchParams.get("nonce")) {
        const address = url.searchParams.get("address") || "";
        if (!isAddress(address)) throw new RejectError(400, "Bad wallet address.");
        await rl(kv, "nonce:ip:" + ip, LIMITS.noncePerIpPerMin, 60);
        const out = await issueNonce(kv, address);
        const prof = await getStoredProfile(kv, getAddress(address));
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({ ...out, profile: prof, suggestedCountry: suggestedCountry(req.headers) });
      }
      const list = String(url.searchParams.get("addresses") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (list.length > 25) throw new RejectError(400, "Too many addresses.");
      await rl(kv, "get:ip:" + ip, 120, 60);
      const profiles = await getProfiles(kv, list);
      res.setHeader("Cache-Control", "public, max-age=30");
      return res.status(200).json({ profiles });
    }
    // POST
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    if (!isAddress(body.address)) throw new RejectError(400, "Bad wallet address.");
    await rl(kv, "save:ip:" + ip, LIMITS.savesPerIpPerHour, 3600);
    await rl(kv, "save:w:" + getAddress(body.address).toLowerCase(), LIMITS.savesPerWalletPerHour, 3600);
    const out = await saveProfile(kv, body, { provider: nameProviders().base });
    return res.status(200).json({ ok: true, ...out, storage: kvConfig() ? "upstash" : "memory" });
  } catch (e) {
    const status = e instanceof RejectError ? e.status : e instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error("profile error", e?.message);
    return res.status(status).json({ error: status === 500 ? "internal error" : e.message });
  }
}
