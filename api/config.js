// GET /api/config -> { onramp, cdpProjectId, bundles, gasCountdown, paymasterUrl? }
// Tells the page which optional sign-in / Add funds / free-gas features are set up. Public values only (no secrets).
// gasCountdown is null unless CDP_PAYMASTER_URL is configured (the CDP URL itself is never sent); paymasterUrl is our own
// /api/paymaster proxy and is only present while free gas remains.
import { strictCors } from "../server/http.js";
import { publicConfig } from "../server/onramp.js";
import { gasStatus, getCounter, proxyUrlFor } from "../server/paymaster.js";

export default async function handler(req, res, { env = process.env, counter = getCounter(env) } = {}) {
  if (strictCors(req, res, { methods: "GET", env })) return;
  const cfg = publicConfig(env);
  const { gasCountdown } = await gasStatus(env, counter);
  cfg.gasCountdown = gasCountdown;
  if (gasCountdown?.active) { const u = proxyUrlFor(req); if (u) cfg.paymasterUrl = u; }
  // A live countdown must not be cached; the plain config can be.
  res.setHeader("Cache-Control", gasCountdown ? "no-store" : "public, max-age=60");
  return res.status(200).json(cfg);
}
