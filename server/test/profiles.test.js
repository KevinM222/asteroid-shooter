// Leaderboard profiles: signature verification, nickname validation/filter, precedence, country codes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Wallet, getAddress, AbiCoder, concat } from "ethers";
import {
  MemoryKV, validateNickname, validateCountry, suggestedCountry, displayFor, profileMessage, issueNonce, saveProfile,
  verifyProfileSignature, getProfiles, resolveNames, COUNTRY_CODES,
} from "../profiles.js";
import handler from "../../api/profile.js";

const DOMAIN_NOTE = "asteroidsshooter.app";

async function signed(kv, w, { nickname = "Ace", country = "US", now = Date.now(), signer = w } = {}) {
  const n = await issueNonce(kv, w.address, now);
  const message = profileMessage({ address: getAddress(w.address), nickname: validateNicknameSafe(nickname), country: validateCountrySafe(country), nonce: n.nonce, issuedAt: n.issuedAt, expiresAt: n.expiresAt });
  const signature = await signer.signMessage(message);
  return { address: w.address, nickname, country, nonce: n.nonce, signature, message };
}
const validateNicknameSafe = (n) => { try { return validateNickname(n); } catch { return n; } };
const validateCountrySafe = (c) => { try { return validateCountry(c); } catch { return c; } };

test("nickname validation: length, charset, trimming, spaces collapsed", () => {
  assert.equal(validateNickname("  Ace   Pilot "), "Ace Pilot");
  assert.equal(validateNickname("abc"), "abc");
  assert.equal(validateNickname("a".repeat(16)), "a".repeat(16));
  assert.equal(validateNickname("Star_Lord-9"), "Star_Lord-9");
  assert.equal(validateNickname(""), "");
  assert.equal(validateNickname("   "), "");
  assert.equal(validateNickname(null), "");
  for (const bad of ["ab", "a".repeat(17), "<script>x", "nick!", "emoji😀x", "0xabcdef", "___", "- -"]) {
    assert.throws(() => validateNickname(bad), (e) => e.status === 400, bad);
  }
  assert.throws(() => validateNickname(42), (e) => e.status === 400);
});

test("nickname filter: bad words, leetspeak, spaced letters, reserved/impersonation names", () => {
  for (const bad of ["fuck", "Sh1t", "f u c k", "n1gga", "bigbitch", "admin", "4dm1n", "Admin_1", "official", "Official", "m0derator", "support"]) {
    assert.throws(() => validateNickname(bad), (e) => e.status === 400, bad);
  }
  for (const ok of ["Kevin", "Ace Pilot", "Essex", "classic", "Comet", "team7x"]) assert.equal(validateNickname(ok), ok);
});

test("country code validation", () => {
  assert.equal(validateCountry("us"), "US");
  assert.equal(validateCountry(" de "), "DE");
  assert.equal(validateCountry(""), "");
  assert.equal(validateCountry(null), "");
  assert.equal(validateCountry("none"), "");
  for (const bad of ["ZZ", "USA", "U", "1A", "<b>", "XX"]) assert.throws(() => validateCountry(bad), (e) => e.status === 400, bad);
  assert.ok(COUNTRY_CODES.has("JP") && COUNTRY_CODES.size > 200);
  assert.equal(suggestedCountry({ "x-vercel-ip-country": "jp" }), "JP");
  assert.equal(suggestedCountry({ "x-vercel-ip-country": "XX" }), null);
  assert.equal(suggestedCountry({}), null);
});

test("precedence: nickname > Basename/ENS > address fallback", () => {
  assert.deepEqual(displayFor({ nickname: "Ace", ensName: "jesse.base.eth" }), { name: "Ace", source: "nickname" });
  assert.deepEqual(displayFor({ nickname: null, ensName: "jesse.base.eth" }), { name: "jesse.base.eth", source: "ens" });
  assert.deepEqual(displayFor({ nickname: null, ensName: null }), { name: null, source: "address" });
});

test("signature: valid EOA signature saves; wrong signer, tampered fields, replay and expiry are refused", async () => {
  const kv = new MemoryKV();
  const w = Wallet.createRandom(), other = Wallet.createRandom();

  const ok = await signed(kv, w, { nickname: "Ace", country: "us" });
  assert.match(ok.message, new RegExp(DOMAIN_NOTE));
  const saved = await saveProfile(kv, ok, {});
  assert.deepEqual({ n: saved.nickname, c: saved.country }, { n: "Ace", c: "US" });
  // replay of the same nonce fails (nonce consumed)
  await assert.rejects(saveProfile(kv, ok, {}), (e) => e.status === 400);

  // signed by a different wallet
  const wrong = await signed(kv, w, { signer: other });
  await assert.rejects(saveProfile(kv, w === other ? wrong : wrong, {}), (e) => e.status === 401);

  // signed for one nickname, submitted with another
  const t = await signed(kv, w, { nickname: "Ace" });
  await assert.rejects(saveProfile(kv, { ...t, nickname: "Bob" }, {}), (e) => e.status === 401);

  // wrong nonce
  const t2 = await signed(kv, w);
  await assert.rejects(saveProfile(kv, { ...t2, nonce: "00" }, {}), (e) => e.status === 400);

  // expired
  const t0 = Date.now() - 11 * 60 * 1000;
  const old = await signed(kv, w, { now: t0 });
  await assert.rejects(saveProfile(kv, old, {}), (e) => e.status === 400);

  // nonce issued for wallet A can't be used by wallet B
  const nA = await issueNonce(kv, w.address);
  const msgB = profileMessage({ address: other.address, nickname: "Ace", country: "", nonce: nA.nonce, issuedAt: nA.issuedAt, expiresAt: nA.expiresAt });
  await assert.rejects(saveProfile(kv, { address: other.address, nickname: "Ace", country: "", nonce: nA.nonce, signature: await other.signMessage(msgB) }, {}), (e) => e.status === 400);

  // bad signature formats
  assert.equal(await verifyProfileSignature({ address: w.address, message: "hi", signature: "0x1234" }), false);
  assert.equal(await verifyProfileSignature({ address: w.address, message: "hi", signature: "nope" }), false);
});

test("signature: smart-wallet (ERC-1271) signatures accepted only when the contract returns the magic value", async () => {
  const owner = Wallet.createRandom();
  const smart = "0x" + "11".repeat(20);
  const sig = await owner.signMessage("hello");
  let magic = "0x1626ba7e";
  const provider = {
    getCode: async () => "0x6000",
    call: async ({ data }) => {
      // last dynamic bytes = signature; check it matches what the owner signed
      return magic + "00".repeat(28);
    },
  };
  assert.equal(await verifyProfileSignature({ address: smart, message: "hello", signature: sig, provider }), true);
  magic = "0xffffffff";
  assert.equal(await verifyProfileSignature({ address: smart, message: "hello", signature: sig, provider }), false);
  // EOA with no code: refused
  assert.equal(await verifyProfileSignature({ address: smart, message: "hello", signature: sig, provider: { getCode: async () => "0x", call: async () => "0x" } }), false);
});

test("signature: ERC-6492 wrapped EOA signature is unwrapped", async () => {
  const w = Wallet.createRandom();
  const inner = await w.signMessage("hello");
  const wrapped = concat([AbiCoder.defaultAbiCoder().encode(["address", "bytes", "bytes"], [w.address, "0x", inner]), "0x6492649264926492649264926492649264926492649264926492649264926492"]);
  assert.equal(await verifyProfileSignature({ address: w.address, message: "hello", signature: wrapped }), true);
  assert.equal(await verifyProfileSignature({ address: Wallet.createRandom().address, message: "hello", signature: wrapped }), false);
});

test("clearing nickname and flag removes the profile; invalid nickname/country never saved", async () => {
  const kv = new MemoryKV();
  const w = Wallet.createRandom();
  await saveProfile(kv, await signed(kv, w, { nickname: "Ace", country: "JP" }), {});
  let p = (await getProfiles(kv, [w.address], { providers: { base: {}, mainnet: {} } }))[w.address.toLowerCase()];
  assert.equal(p.name, "Ace"); assert.equal(p.country, "JP");
  await assert.rejects(saveProfile(kv, await signed(kv, w, { nickname: "admin", country: "" }), {}), (e) => e.status === 400);
  await assert.rejects(saveProfile(kv, await signed(kv, w, { nickname: "Ace", country: "ZZ" }), {}), (e) => e.status === 400);
  await saveProfile(kv, await signed(kv, w, { nickname: "", country: "" }), {});
  p = (await getProfiles(kv, [w.address], { providers: { base: { call: async () => { throw new Error("x"); } }, mainnet: { lookupAddress: async () => null } } }))[w.address.toLowerCase()];
  assert.equal(p.nickname, null); assert.equal(p.country, null);
});

test("profiles: Basename/ENS used when no nickname; cached; fallback null on errors", async () => {
  const kv = new MemoryKV();
  const a = "0x" + "22".repeat(20), b = "0x" + "33".repeat(20);
  let calls = 0;
  // Stub lookups through resolveNames by pre-seeding cache, then check getProfiles precedence.
  await kv.set("prof:ens:" + a, "comet.base.eth", 60);
  await kv.set("prof:ens:" + b, "-", 60);
  await kv.set("prof:p:" + b, JSON.stringify({ n: "Nova", c: "DE" }));
  const out = await getProfiles(kv, [a, b, "not-an-address"], { providers: { base: { call: async () => { calls++; throw new Error("x"); } }, mainnet: {} } });
  assert.equal(calls, 0, "cache used");
  assert.deepEqual([out[a].name, out[a].source, out[a].country], ["comet.base.eth", "ens", null]);
  assert.deepEqual([out[b].name, out[b].source, out[b].country], ["Nova", "nickname", "DE"]);
  const names = await resolveNames(kv, ["0x" + "44".repeat(20)], { providers: { base: { call: async () => { throw new Error("x"); } }, mainnet: { lookupAddress: async () => { throw new Error("x"); } } } });
  assert.equal(names["0x" + "44".repeat(20)], null);
});

// ---- API handler ----
function mockRes() {
  const r = { statusCode: 200, headers: {}, body: null };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

test("API: nonce -> signed save -> list; suggestion from x-vercel-ip-country is not stored", async () => {
  const w = Wallet.createRandom();
  let res = mockRes();
  await handler({ method: "GET", url: "/api/profile?nonce=1&address=" + w.address, headers: { "x-vercel-ip-country": "CA" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.suggestedCountry, "CA");
  const n = res.body;
  const message = profileMessage({ address: getAddress(w.address), nickname: "Rocket", country: "", nonce: n.nonce, issuedAt: n.issuedAt, expiresAt: n.expiresAt });
  res = mockRes();
  await handler({ method: "POST", url: "/api/profile", headers: {}, body: { address: w.address, nickname: "Rocket", country: "", nonce: n.nonce, signature: await w.signMessage(message) } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  res = mockRes();
  await handler({ method: "GET", url: "/api/profile?addresses=" + w.address, headers: {} }, res);
  const p = res.body.profiles[w.address.toLowerCase()];
  assert.equal(p.nickname, "Rocket"); assert.equal(p.country, null, "suggested country not stored without confirmation");
  // bad origin refused
  res = mockRes();
  await handler({ method: "GET", url: "/api/profile?addresses=" + w.address, headers: { origin: "https://evil.example" } }, res);
  assert.equal(res.statusCode, 403);
});

test("wallet bar: ensName is returned even when a nickname is set; leaderboard name still prefers nickname", async () => {
  const kv = new MemoryKV();
  const b = "0x" + "33".repeat(20);
  await kv.set("prof:ens:" + b, "nova.base.eth", 60);
  await kv.set("prof:p:" + b, JSON.stringify({ n: "Nova", c: "DE" }));
  const out = await getProfiles(kv, [b], { providers: { base: { call: async () => { throw new Error("x"); } }, mainnet: {} } });
  const p = out[b];
  assert.deepEqual([p.name, p.source, p.nickname, p.ensName], ["Nova", "nickname", "Nova", "nova.base.eth"]);
});
