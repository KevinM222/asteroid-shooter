// Public config for the on-chain CosmeticShop contract (ship skins, lasers, shields).
// Pure node, unit-tested, zero secrets.
// Env (Vercel, never in git):
//   COSMETIC_SHOP_ADDRESS  Deployed CosmeticShop address on Base mainnet (alias: SHIP_SKINS_ADDRESS).
//                          Unset or invalid -> shop stays gated in "Coming soon" mode.
import { getAddress, isAddress } from "ethers";

export function cosmeticShopAddress(env = process.env) {
  const raw = String(env.COSMETIC_SHOP_ADDRESS || env.SHIP_SKINS_ADDRESS || "").trim();
  if (!raw || !isAddress(raw)) return null;
  const addr = getAddress(raw);
  if (addr === "0x0000000000000000000000000000000000000000") return null;
  return addr;
}

export function cosmeticsPublicConfig(env = process.env) {
  return { cosmeticShopAddress: cosmeticShopAddress(env) };
}
