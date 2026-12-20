import { test } from "node:test";
import assert from "node:assert/strict";
import { cosmeticShopAddress, cosmeticsPublicConfig } from "../cosmetics.js";

test("cosmeticShopAddress returns null when unset, zero, or invalid", () => {
  assert.equal(cosmeticShopAddress({}), null);
  assert.equal(cosmeticShopAddress({ COSMETIC_SHOP_ADDRESS: "not-an-address" }), null);
  assert.equal(cosmeticShopAddress({ COSMETIC_SHOP_ADDRESS: "0x0000000000000000000000000000000000000000" }), null);
  assert.deepEqual(cosmeticsPublicConfig({}), { cosmeticShopAddress: null });
});

test("cosmeticShopAddress checksums valid COSMETIC_SHOP_ADDRESS and falls back to SHIP_SKINS_ADDRESS", () => {
  const lower = "0xccf3b3678f00f5ad8036897cf17d0b5de67efeca";
  const expected = "0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca";
  assert.equal(cosmeticShopAddress({ COSMETIC_SHOP_ADDRESS: lower }), expected);
  assert.equal(cosmeticShopAddress({ SHIP_SKINS_ADDRESS: lower }), expected);
  assert.deepEqual(cosmeticsPublicConfig({ COSMETIC_SHOP_ADDRESS: lower }), { cosmeticShopAddress: expected });
});
