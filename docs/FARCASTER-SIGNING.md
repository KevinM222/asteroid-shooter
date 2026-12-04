# Farcaster manifest: what is ready and what Kevin must sign

Live manifest: https://asteroidsshooter.app/.well-known/farcaster.json (200, `application/json`, CORS open).
Everything is filled in and valid (`node scripts/farcaster-association.mjs check`): name, icon (1024x1024 PNG, no alpha),
splash (200x200), hero (1200x630), subtitle/description/tagline within the limits, tags, `requiredChains: eip155:8453`,
`canonicalDomain: asteroidsshooter.app`. This PR also adds the cast **embed** (`fc:miniapp` + `fc:frame` meta tags in
`index.html`, 3:2 image `embed.png`) so a pasted game link renders as a card with a "Play Asteroid Shooter" button.

The only missing piece is `accountAssociation` (header / payload / signature). It proves a Farcaster account owns
`asteroidsshooter.app`, and only that account can sign it. Nobody else (including this bot) can.

## Steps for Kevin (about 3 minutes, on a phone or computer)
1. Make sure you have a Farcaster account (the Farcaster / Warpcast app). The account you sign with becomes the app's owner
   (it is also who receives Farcaster developer rewards). If you have none, create one first.
2. Open **https://farcaster.xyz/~/developers/mini-apps/manifest** (same tool as warpcast.com/~/developers/mini-apps/manifest)
   and sign in with that Farcaster account. If it says Developer Tools are off, enable them in the Farcaster app
   (Settings → Developer Tools / Developer mode) and reload.
3. In the domain field type exactly `asteroidsshooter.app` (no `https://`, no `www.`, no path). The signature is bound to this one
   domain and cannot be changed later.
4. Tap the generate/verify button and approve the signing request in your Farcaster app.
5. The tool shows a JSON object with three values: `header`, `payload`, `signature`. Copy all three, complete and unedited, and send them
   to us in one message. They are public values (they will sit in a public file), not secrets. Never send a recovery phrase or private key.

We then run `node scripts/farcaster-association.mjs apply <header> <payload> <signature>`. It refuses anything whose payload
domain is not asteroidsshooter.app or whose signature does not recover to the key in the header, writes the manifest, and opens
a PR. After you approve and merge, the manifest is verified once deployed. Check it at
https://farcaster.xyz/~/developers/mini-apps/manifest (it re-reads the live file).

## Alternative: Farcaster-hosted manifest (not used)
The tool can host the manifest for you; the site then redirects `/.well-known/farcaster.json` (HTTP 307) to
`https://api.farcaster.xyz/miniapps/hosted-manifest/<id>`. That would replace the file in this repo, so we kept the file.

## Base app
The Base app reads app metadata from the Base.dev project (see README → "Base app / Coinbase Wallet bookmark icon"), not from
this file. That is a separate step and is not covered here.
