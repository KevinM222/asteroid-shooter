// Farcaster manifest + embed: everything except Kevin's accountAssociation signature is ready and valid.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Wallet } from "ethers";
import { checkManifest, verifyAssociation, isPlaceholder, DOMAIN } from "../../scripts/farcaster-association.mjs";

const root = (p) => new URL("../../" + p, import.meta.url);
const manifest = JSON.parse(readFileSync(root(".well-known/farcaster.json"), "utf8"));
const html = readFileSync(root("index.html"), "utf8");
const pngSize = (f) => { const b = readFileSync(root(f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: b[25] === 4 || b[25] === 6 }; };
const b64u = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

test("manifest fields are valid for asteroidsshooter.app", () => {
  assert.deepEqual(checkManifest(manifest), []);
  assert.equal(manifest.miniapp.canonicalDomain, DOMAIN);
  assert.deepEqual(manifest.miniapp.requiredChains, ["eip155:8453"]);
});

test("images meet the Farcaster size rules", () => {
  assert.deepEqual(pngSize("icon.png"), { w: 1024, h: 1024, alpha: false });
  assert.deepEqual(pngSize("splash.png"), { w: 200, h: 200, alpha: false });
  assert.deepEqual({ w: pngSize("hero.png").w, h: pngSize("hero.png").h }, { w: 1200, h: 630 });
  const e = pngSize("embed.png"); assert.equal(e.w / e.h, 1.5, "embed image is 3:2");
});

test("fc:miniapp embed meta tag is valid (and fc:frame matches for older clients)", () => {
  for (const name of ["fc:miniapp", "fc:frame"]) {
    const m = html.match(new RegExp(`<meta name="${name}" content='([^']+)'`));
    assert.ok(m, name + " present");
    const e = JSON.parse(m[1]);
    assert.equal(e.version, "1");
    assert.equal(e.imageUrl, "https://asteroidsshooter.app/embed.png");
    assert.ok(e.button.title.length <= 32);
    assert.equal(e.button.action.type, "launch_frame");
    assert.equal(e.button.action.url, "https://asteroidsshooter.app/");
    assert.equal(e.button.action.name, "Asteroid Shooter");
  }
});

test("accountAssociation is either the placeholder (waiting for Kevin) or a valid signature for asteroidsshooter.app", () => {
  const a = manifest.accountAssociation;
  if (isPlaceholder(a.header) && isPlaceholder(a.payload) && isPlaceholder(a.signature)) return;
  assert.equal(verifyAssociation(a).ok, true, verifyAssociation(a).errors.join("; "));
});

test("verifyAssociation accepts a genuine JFS signature and rejects wrong domain / key / garbage", async () => {
  const w = Wallet.createRandom();
  const header = b64u({ fid: 1234, type: "custody", key: w.address });
  const mk = async (domain, signer = w) => { const payload = b64u({ domain }); return { header, payload, signature: b64u(await signer.signMessage(`${header}.${payload}`)) }; };
  assert.equal(verifyAssociation(await mk(DOMAIN)).ok, true);
  const raw = await mk(DOMAIN); raw.signature = await w.signMessage(`${raw.header}.${raw.payload}`);
  assert.equal(verifyAssociation(raw).ok, true, "raw 0x signature accepted too");
  assert.match(verifyAssociation(await mk("other.example")).errors.join(), /payload.domain/);
  assert.match(verifyAssociation(await mk(DOMAIN, Wallet.createRandom())).errors.join(), /does not match header.key/);
  assert.equal(verifyAssociation({ header: "x", payload: "y", signature: "z" }).ok, false);
});

test("verifyAssociation matches the official Farcaster docs example (format check)", () => {
  const ok = {
    header: "eyJmaWQiOjkxNTIsInR5cGUiOiJjdXN0b2R5Iiwia2V5IjoiMHgwMmVmNzkwRGQ3OTkzQTM1ZkQ4NDdDMDUzRURkQUU5NDBEMDU1NTk2In0",
    payload: "eyJkb21haW4iOiJyZXdhcmRzLndhcnBjYXN0LmNvbSJ9",
    signature: "MHgxMGQwZGU4ZGYwZDUwZTdmMGIxN2YxMTU2NDI1MjRmZTY0MTUyZGU4ZGU1MWU0MThiYjU4ZjVmZmQxYjRjNDBiNGVlZTRhNDcwNmVmNjhlMzQ0ZGQ5MDBkYmQyMmNlMmVlZGY5ZGQ0N2JlNWRmNzMwYzUxNjE4OWVjZDJjY2Y0MDFj",
  };
  assert.equal(verifyAssociation(ok, "rewards.warpcast.com").ok, true);
  assert.equal(verifyAssociation(ok).ok, false, "valid signature but for another domain is rejected");
});
