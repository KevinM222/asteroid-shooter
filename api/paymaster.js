// POST /api/paymaster  ERC-7677 JSON-RPC (pm_getPaymasterStubData, pm_getPaymasterData) -> proxied to the CDP Paymaster.
// The page hands this URL to the smart-account wallet as the EIP-5792 paymasterService capability. It enforces the free-gas
// budget (FREE_GAS_TX_BUDGET) with a persistent counter and never reveals CDP_PAYMASTER_URL.
// Env: CDP_PAYMASTER_URL (secret), FREE_GAS_TX_BUDGET, UPSTASH_REDIS_REST_URL/_TOKEN.
import { getStore } from "../server/guards.js";
import { strictCors } from "../server/http.js";
import { handlePaymasterRpc, getCounter } from "../server/paymaster.js";

export default async function handler(req, res, { env = process.env, fetchImpl = fetch, counter = getCounter(env), store = getStore(env) } = {}) {
  if (strictCors(req, res, { env })) return;
  try {
    const out = await handlePaymasterRpc({ body: req.body, env, counter, store, fetchImpl });
    return res.status(out.status).json(out.json);
  } catch (e) {
    console.error("paymaster error", e?.name || "Error");
    return res.status(200).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "internal error" } });
  }
}
