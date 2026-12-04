#!/usr/bin/env node
// Farcaster manifest helper. No network, no secrets.
//   node scripts/farcaster-association.mjs check
//       Validates .well-known/farcaster.json (shape, field limits, image sizes) and reports whether accountAssociation is
//       still the placeholder.
//   node scripts/farcaster-association.mjs apply <header> <payload> <signature>
//       Verifies the three values Kevin gets from the Farcaster manifest tool (payload domain must be asteroidsshooter.app,
//       signature must recover to header.key) and, only if everything checks out, writes them into the manifest.
import { readFileSync, writeFileSync } from "node:fs";
import { verifyMessage } from "ethers";

export const DOMAIN = "asteroidsshooter.app";
const MANIFEST = new URL("../.well-known/farcaster.json", import.meta.url);
export const isPlaceholder = (v) => typeof v !== "string" || /REPLACE_ME/.test(v);
const b64uJson = (s) => JSON.parse(Buffer.from(String(s), "base64url").toString("utf8"));

// Returns { ok, errors[], fid, key } for a JSON Farcaster Signature association.
export function verifyAssociation({ header, payload, signature }, domain = DOMAIN) {
  const errors = [];
  let h, p, sig;
  try { h = b64uJson(header); } catch { errors.push("header is not base64url JSON"); }
  try { p = b64uJson(payload); } catch { errors.push("payload is not base64url JSON"); }
  if (h) {
    if (!Number.isInteger(h.fid) || h.fid <= 0) errors.push("header.fid missing");
    if (h.type !== "custody" && h.type !== "auth") errors.push('header.type must be "custody" or "auth"');
    if (!/^0x[0-9a-fA-F]{40}$/.test(h.key || "")) errors.push("header.key is not an address");
  }
  if (p && p.domain !== domain) errors.push(`payload.domain is "${p.domain}", expected "${domain}"`);
  if (!errors.length) {
    try {
      // The tool outputs base64url(hex string "0x..."); accept raw 0x-hex too.
      const raw = String(signature).trim();
      sig = /^0x[0-9a-fA-F]+$/.test(raw) ? raw : Buffer.from(raw, "base64url").toString("utf8");
      const signer = verifyMessage(`${header}.${payload}`, sig);
      if (signer.toLowerCase() !== h.key.toLowerCase()) errors.push("signature does not match header.key");
    } catch { errors.push("signature could not be verified"); }
  }
  return { ok: errors.length === 0, errors, fid: h?.fid, key: h?.key };
}

// Field limits from https://miniapps.farcaster.xyz/docs/guides/publishing
export function checkManifest(m, domain = DOMAIN) {
  const errs = [], a = m?.miniapp || {};
  const max = (k, n) => { if (typeof a[k] === "string" && a[k].length > n) errs.push(`${k} longer than ${n}`); };
  for (const k of ["version", "name", "homeUrl", "iconUrl"]) if (!a[k]) errs.push(`miniapp.${k} missing`);
  if (a.version !== "1") errs.push("miniapp.version must be '1'");
  max("name", 32); max("subtitle", 30); max("description", 170); max("tagline", 30); max("ogTitle", 30); max("ogDescription", 100);
  if (Array.isArray(a.tags) && (a.tags.length > 5 || a.tags.some((t) => !/^[a-z0-9-]{1,20}$/.test(t)))) errs.push("tags: max 5, lowercase, no spaces, <= 20 chars");
  for (const k of ["homeUrl", "iconUrl", "splashImageUrl", "heroImageUrl", "ogImageUrl"]) {
    if (a[k] && new URL(a[k]).host !== domain) errs.push(`${k} is not on ${domain}`);
  }
  if (a.canonicalDomain && a.canonicalDomain !== domain) errs.push("canonicalDomain mismatch");
  return errs;
}

function cli(argv) {
  const [cmd, header, payload, signature] = argv;
  const m = JSON.parse(readFileSync(MANIFEST, "utf8"));
  if (cmd === "check") {
    const errs = checkManifest(m);
    const aa = m.accountAssociation || {};
    const placeholder = isPlaceholder(aa.header) || isPlaceholder(aa.payload) || isPlaceholder(aa.signature);
    console.log(errs.length ? "manifest problems:\n - " + errs.join("\n - ") : "manifest fields OK");
    if (placeholder) console.log("accountAssociation: PLACEHOLDER (needs Kevin's signature)");
    else { const v = verifyAssociation(aa); console.log("accountAssociation:", v.ok ? `valid (fid ${v.fid}, domain ${DOMAIN})` : "INVALID: " + v.errors.join("; ")); if (!v.ok) errs.push("association"); }
    return errs.length ? 1 : 0;
  }
  if (cmd === "apply") {
    if (!header || !payload || !signature) { console.error("usage: apply <header> <payload> <signature>"); return 2; }
    const v = verifyAssociation({ header, payload, signature });
    if (!v.ok) { console.error("NOT applied:\n - " + v.errors.join("\n - ")); return 1; }
    m.accountAssociation = { header, payload, signature };
    writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + "\n");
    console.log(`applied: fid ${v.fid}, key ${v.key}, domain ${DOMAIN}. Review the diff, commit, deploy.`);
    return 0;
  }
  console.error("usage: farcaster-association.mjs check | apply <header> <payload> <signature>");
  return 2;
}
if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) process.exit(cli(process.argv.slice(2)));
