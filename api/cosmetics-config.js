// GET /api/cosmetics-config -> { cosmeticShopAddress: "0x..." | null }
// Tells the Hangar UI whether CosmeticShop is live on Base mainnet. Public value only.
import { strictCors } from "../server/http.js";
import { cosmeticsPublicConfig } from "../server/cosmetics.js";

export default function handler(req, res, { env = process.env } = {}) {
  if (strictCors(req, res, { methods: "GET", env })) return;
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.status(200).json(cosmeticsPublicConfig(env));
}
