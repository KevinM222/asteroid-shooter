# Asteroid Shooter (Base mini app)
Single-file Phaser 3 + ethers v6 game, deployed on Vercel at https://asteroidsshooter.app (the original https://asteroid-shooter-alpha.vercel.app still serves the same deployment).
- `index.html` – game (canonical, Rev 4.64 lineage; v2.12 fixes to be ported, see cleanup-plan)
- `assets/` – sprites
- `contracts/` – Leaderboard + AsteroidToken source (solc 0.8.20, OZ 5.0.2). NOTE: closest local source, NOT byte-identical to mainnet deployments; deployments are unverified.
- `deployments.json` – mainnet addresses.
- `contracts/LeaderboardV2.sol`, `test/`, `scripts/foundry/` – economy v2 (Foundry; `forge install && forge test`). See `docs/ECONOMY-V2.md`.
- `api/` + `server/` – score-signing Vercel functions for v2 (inactive until env vars are set; see docs/DEPLOY_V2.md).
- `vendor/miniapp-sdk.js` – self-hosted Farcaster mini-app SDK (`npm run build:sdk`).
- `ISSUES.md` – running list of issues to fix before the demo.
No secrets belong in this repo; see .gitignore.

## Security config (Rev 4.64)
- `vercel.json` sets X-Content-Type-Options, Referrer-Policy, Permissions-Policy, HSTS and CSP.
  - Enforced CSP: `frame-ancestors` (Farcaster/Warpcast/Base hosts + self), `object-src 'none'`, `base-uri`, `form-action`.
    Do **not** add X-Frame-Options – it would break embedding in Farcaster / Base app.
  - Full CSP (script/connect/img/...) ships as `Content-Security-Policy-Report-Only`. Check the browser console for
    `[Report Only]` violations while testing wallet flows; when clean, rename the header to `Content-Security-Policy`.
  - The inline `<script>` is allowed by a sha256 hash. **After editing the inline script run**
    `python3 scripts/update-csp-hash.py` (otherwise the policy reports/blocks the script).
- CDN scripts are pinned and use Subresource Integrity. To bump a version, recompute:
  `curl -sL <url> | openssl dgst -sha384 -binary | openssl base64 -A`
- Static files served as-is (no SPA fallback): `/.well-known/farcaster.json`, `/robots.txt`, `/favicon.ico`,
  `/icon.png` (1024x1024), `/splash.png` (200x200), `/hero.png` (1200x630). Unknown paths now 404.

## Manifest (`/.well-known/farcaster.json`)
**Current status and exact signing steps for Kevin: [docs/FARCASTER-SIGNING.md](docs/FARCASTER-SIGNING.md).** Check with `node scripts/farcaster-association.mjs check`; apply the signed values with `node scripts/farcaster-association.mjs apply <header> <payload> <signature>`.

`accountAssociation` contains placeholders and must be signed by Kevin's account:
1. Deploy (merge) so the manifest is live at https://asteroidsshooter.app/.well-known/farcaster.json
2. Generate the association with either
   - Base.dev: https://www.base.dev/preview?tab=account -> enter `asteroidsshooter.app` -> Submit -> Verify -> Sign, or
   - Farcaster: https://farcaster.xyz/~/developers/mini-apps/manifest (sign with the Farcaster account that owns the app).
3. Paste `header`, `payload`, `signature` into the file, commit, redeploy.
   The association is bound to one domain: sign it for `asteroidsshooter.app` (the `canonicalDomain`), not the old vercel.app host.

Note: since April 2026 the Base App treats apps as standard web apps and reads metadata from the Base.dev project,
not from farcaster.json; the manifest is still used by Farcaster clients.

## Base app / Coinbase Wallet bookmark icon and name
The Base app (Coinbase Wallet) takes a site's bookmark icon and name from its base.dev app registry, keyed by the
`<meta name="base:app_id" content="…">` tag (that is how the Accumulator app gets its icon). To enable it:
1. base.dev → Register new app → name "Asteroid Shooter", icon = `icon.png` (1024×1024).
2. Paste the generated `base:app_id` meta tag into `<head>` of index.html (server-rendered, as plain HTML), then deploy to production.
3. base.dev → Verify & Add URL → `https://asteroidsshooter.app/`.
4. Optionally add a matching `/.well-known/farcaster.json` `app` block with the same `base:app_id`.
Then delete and re-add the bookmark.
