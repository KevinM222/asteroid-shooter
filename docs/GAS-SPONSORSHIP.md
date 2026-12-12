# Free gas for smart-account players (CDP Paymaster + live countdown)

Smart-account wallets (email / SMS sign-in via the CDP Embedded Wallet, and Sign in with Base) pay network fees in ETH from the
account itself, and a brand-new account has 0 ETH. Sponsorship gives players a pool of **free transactions** (default **50,000**).
The page shows a live pill, "Free gas: 49,842 left", that ticks down with every sponsored transaction. When it hits 0 the pill
reads "Free gas ended" and players pay a few cents of ETH (the "+ Add funds → $3 ETH for gas" flow) as before.

**It costs real money** (actual gas × 1.07, billed monthly to the CDP account, covered by Kevin's $100 CDP credits first). It is OFF until
`CDP_PAYMASTER_URL` is set in Vercel. Nothing changes for players or for the EOA wallet path until then.

## How it works
```
wallet_sendCalls  --paymasterService.url = https://<site>/api/paymaster-->  CDP Embedded Wallet / bundler
                                                    |
                                            api/paymaster.js  (ERC-7677 proxy, counts free transactions)
                                                    |
                                      CDP_PAYMASTER_URL (server-only secret, never sent to the browser)
```
- `server/paymaster.js` + `api/paymaster.js`: accept only `pm_getPaymasterStubData` and `pm_getPaymasterData` for a Base (0x2105) user
  operation; everything else gets JSON-RPC `-32601`. Requests are rate limited per sender (120/hour).
  - `pm_getPaymasterStubData`: checks `used < budget`, **never** changes the count.
  - `pm_getPaymasterData`: atomically `INCR`s `gas:sponsored:used`; if the new value is over budget it `DECR`s back and answers
    `-32001 "free gas credits exhausted"`. If the CDP paymaster errors or is unreachable the count is `DECR`ed back, so failed calls do not burn the countdown.
- `/api/config` returns `gasCountdown: { total, used, remaining, active, persistent }` when `CDP_PAYMASTER_URL` is set (else `null`), and
  `paymasterUrl: "https://<this-host>/api/paymaster"` **only while `active`**. The CDP URL is never in any response. The page reads it every
  30 s and 1.5 s after each sponsored transaction (it also ticks the number down immediately).
- `game.js` (`// BEGIN tx-send`): for CDP and Base Account wallets only, and only for the game's own actions on LeaderboardV2 (`startGame`,
  `claimDailyLives`, `submitScore`, `claimLifeGrant`), `wallet_sendCalls` carries `capabilities.paymasterService = { url }` plus the Builder
  Code suffix (bc_x7d37t77). Buying lives (approve + `buyLives`) is never sponsored. If the sponsored send fails for any reason except the
  player rejecting it (credits at 0, policy cap hit, paymaster down), it is retried once unsponsored; a wallet with 0 ETH then gets the
  friendly "needs a little ETH → + Add funds → $3 ETH" prompt. EOA wallets keep `eth_sendTransaction`.
- A "free transaction" = one `pm_getPaymasterData` that CDP accepted, i.e. one user operation (a claim + start batch is one). An operation
  that is sponsored but later dropped by the bundler still counts (small overcount, never undercount).

## Environment variables (Vercel → asteroid-shooter → Settings → Environment Variables)
| Name | Required | Notes |
|---|---|---|
| `CDP_PAYMASTER_URL` | to turn sponsorship on | CDP Portal → Paymaster → Configuration → RPC URL, `https://api.developer.coinbase.com/rpc/v1/base/<key>`. Mark **Sensitive**. Unset = off. |
| `FREE_GAS_TX_BUDGET` | no | Whole number of free transactions. Default **50000**. `0` turns sponsorship off. A non-number is treated as `0` (fail closed). |
| `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | **yes for production** | Persistent shared counter (`gas:sponsored:used`, never expires, atomic `INCR`/`DECR`). Same variables the rate limiter already uses. Without them the counter lives in one serverless instance's memory, resets on every cold start and is not shared, so the countdown would be wrong and could over-spend. `gasCountdown.persistent` tells you which mode is live. |

Upstash: create a free Redis at https://console.upstash.com (or Vercel → Storage → Upstash Redis), copy the REST URL and REST token into the two variables
for Production and Preview.

## CDP Portal policy (Onchain Tools → Paymaster → Configuration, Base Mainnet)
1. Enable the Paymaster for **Base Mainnet** and copy the RPC URL (that is `CDP_PAYMASTER_URL`).
2. Allowlist contract **LeaderboardV2 `0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca`** with exactly these functions:

| Action in the game | Function signature to enter | Selector |
|---|---|---|
| Start game | `startGame()` | `0xd65ab5f2` |
| Daily free life | `claimDailyLives()` | `0xafb81dc2` |
| Submit score | `submitScore(uint256,uint256,string,uint256,bytes)` | `0xa807a1e0` |
| One-time task life | `claimLifeGrant(uint256,uint256,uint256,bytes)` | `0x7172e21e` |

   Do **not** allowlist `buyLives(uint256)` (`0xd78ca4cc`), USDC `approve`, or any `onlyOwner` function. The Builder Code suffix is appended after the
   ABI-encoded arguments, so selectors still match. Claim + start go as one batch; both are allowlisted.
3. Limits (the portal is the hard backstop behind the 50,000 counter):

| Limit | Suggested start | Why |
|---|---|---|
| Per UserOperation max | $0.05 | A claim is ~73k gas ≈ $0.001 at Base's ~0.007 gwei; a first op from a new smart account adds account-deploy gas, still under a cent |
| Per user, USD | $0.10 per day | ~10+ operations/day |
| Per user, operations | 20 per day | claim+start is 1 op, submit is 1 op, so ~10 games/day |
| Global, USD | **$50 total** (monthly cycle), raise later | 50,000 operations × ~$0.001-$0.004 ≈ $50-$200 worst case, so keep this cap **below the $100 credit** until real costs are known |

## Cost
Billed monthly: **actual gas used × ETH price + 7%**. At ETH ≈ $1,590 and Base gas ≈ 0.007 gwei one operation costs roughly $0.001–$0.01 all-in, so
**50,000 free transactions ≈ $50–$500 worst case, most likely ~$75–$150**. The $100 credit probably covers a large part; the portal global cap is what actually
protects the credit. Watch the first few hundred sponsored operations in the portal analytics and compare with the counter, then raise or lower
`FREE_GAS_TX_BUDGET` (it can be changed any time; `used` is kept).

## Risks to weigh
- Free email sign-ups make accounts at no cost, so free gas makes farming the daily life + AST rewards cheaper. The global cap and the 50,000 counter are
  the backstops; the contract's per-game and daily AST mint caps and the score signer still apply.
- `/api/paymaster` is a public URL (CDP's backend calls it), so anyone can send it requests. Only well-formed Base user operations are forwarded, only
  policy-allowed ones succeed upstream (failed ones are refunded), and each sender is limited to 120 requests/hour.
- Preview deployments are behind Vercel Deployment Protection, so CDP's servers cannot reach a preview's `/api/paymaster`. Test real sponsorship on
  production (or a preview with protection bypass) once, with a tiny `FREE_GAS_TX_BUDGET`.

## Turn on / off
- **On:** add Upstash vars → set `CDP_PAYMASTER_URL` (and optionally `FREE_GAS_TX_BUDGET`) → redeploy → open `/api/config` and check `gasCountdown.active: true`,
  `persistent: true` and a `paymasterUrl` ending in `/api/paymaster` → sign in with a fresh email account with 0 ETH and tap Claim Daily Life; the pill should drop by 1.
- **Pause:** set `FREE_GAS_TX_BUDGET=0` and redeploy (pill disappears, players pay gas).
- **Off:** delete `CDP_PAYMASTER_URL` and redeploy. To restart the countdown, delete the `gas:sponsored:used` key in Upstash.
