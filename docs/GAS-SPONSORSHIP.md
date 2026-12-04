# Gas sponsorship (CDP Paymaster): built, OFF by default

Smart-account wallets (email / SMS sign-in via the CDP Embedded Wallet, and Sign in with Base) pay network fees in ETH from
the account itself. A brand-new account has 0 ETH, so its first claim fails until the player buys the "$3 ETH for gas" bundle.
Sponsorship removes that step. **It costs real money and is not enabled.** Nothing changes until Kevin sets
`CDP_PAYMASTER_URL` in Vercel.

## What the code does
- `server/onramp.js` → `/api/config` returns `paymasterUrl` **only** when `CDP_PAYMASTER_URL` is set to a valid CDP endpoint
  (`https://api.developer.coinbase.com/rpc/v1/base/<key>` or the `api.cdp.coinbase.com` equivalent, https, Base mainnet).
  Unset or invalid = the key is omitted and the response is exactly what it was before.
- `game.js` (`// BEGIN tx-send`): for **CDP and Base Account** wallets only, `wallet_sendCalls` carries
  `capabilities.paymasterService = { url }` next to the Builder Code `dataSuffix` (bc_x7d37t77). The CDP SDK reads
  `capabilities.paymasterService.url` and attaches it to the user operation.
- If the sponsored send fails for any reason except the player rejecting it (policy denied, caps hit, paymaster down), the
  same calls are retried once **without** the paymaster. The 0-ETH message and the Add funds ($3 ETH) flow still apply then.
- Injected EOA wallets (MetaMask, Coinbase Wallet extension, Farcaster) never get the capability and keep `eth_sendTransaction`.
- While sponsorship is active, the pre-send "0 ETH" check is skipped (the paymaster pays).

The paymaster URL is public by design (it goes through the browser to the wallet). Protect it with the portal allowlist and
caps below, and restrict the key to the game's domain in the CDP Portal if the portal offers that.

## CDP Portal policy (Onchain Tools → Paymaster → Configuration, Base Mainnet)
1. Enable the Paymaster for **Base Mainnet** and copy the RPC URL (that is `CDP_PAYMASTER_URL`).
2. Allowlist contract **LeaderboardV2 `0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca`** with exactly these functions:

| Action in the game | Function signature to enter | Selector |
|---|---|---|
| Start game | `startGame()` | `0xd65ab5f2` |
| Daily free life | `claimDailyLives()` | `0xafb81dc2` |
| Submit score | `submitScore(uint256,uint256,string,uint256,bytes)` | `0xa807a1e0` |
| One-time task life (optional, same cost class) | `claimLifeGrant(uint256,uint256,uint256,bytes)` | `0x7172e21e` |

   Do **not** allowlist `buyLives(uint256)` (`0xd78ca4cc`) or USDC `approve`: buying lives is a paid action and the buyer can
   cover a fraction of a cent of gas. Do not allowlist any `onlyOwner` function. The Builder Code suffix is appended after
   the ABI-encoded arguments, so selectors still match.
   Claim + start are sent as one batch of two calls; both functions are allowlisted, so the batch is sponsored.
3. Suggested limits (start small, raise after a week of data):

| Limit | Suggested start | Why |
|---|---|---|
| Per UserOperation max | $0.05 | A claim is ~73k gas (estimateGas on Base, Dec 4 2026) ≈ $0.001 at the current ~0.007 gwei; a first-ever op from a new smart account adds account-deploy gas, still well under a cent |
| Per user, USD | $0.10 per day | ~10+ operations/day at typical cost |
| Per user, operations | 20 per day | claim+start is 1 op, submit is 1 op, so ~10 games/day |
| Global, USD | $25 per month | Roughly 5,000-20,000 operations at current prices; hard stop if abused |
| (Optional) Global alert | 50% of the global cap | Check the portal analytics weekly |

## Cost
Billed monthly through the CDP account: **actual gas used × ETH price + 7%**. At today's prices (ETH ≈ $1,590, Base gas
≈ 0.007 gwei) one operation costs roughly $0.001-$0.01 including the 7% fee, so 1,000 players doing 10 operations a day
would be about $10-$100 a month. CDP also lists up to $15k/month mainnet sponsorship and credits by application.

## Risks to weigh before turning it on
- Free email sign-ups make accounts at no cost, so sponsored gas makes farming the daily life + AST rewards cheaper. The
  global cap is the backstop; the contract's per-game and daily AST mint caps and the score signer still apply.
- The first sponsored op per new account also deploys the smart account (more gas than a normal op); the per-op cap above covers it.

## Turn on / off (needs Kevin's OK, this is the step that can cost money)
- **On, preview first:** Vercel → asteroid-shooter → Settings → Environment Variables → add `CDP_PAYMASTER_URL`
  (Preview only), redeploy the preview, open `/api/config` and confirm it now includes `paymasterUrl`, then sign in with
  email on the preview with a 0-ETH account and tap Claim Daily Life. It should succeed with no ETH. Check the portal
  analytics for one sponsored operation.
- **On, production:** add the same variable to Production and redeploy.
- **Off:** delete the variable and redeploy. `/api/config` drops `paymasterUrl` and the game goes back to player-pays gas.
