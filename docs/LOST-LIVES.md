# Lost lives after the smart-account bug: read-only audit (Dec 4, 2026)

Script: `node scripts/ops/scan-lost-lives.mjs [--json out.json]` (read-only: Etherscan v2 log index + current-state RPC reads; no keys,
no signing, no transactions). Uses `ETHERSCAN_API_KEY` from the environment if set (never printed), otherwise Etherscan's
keyless read-only MCP. Public Base RPCs refuse or silently empty historical `eth_getLogs`, hence the Etherscan index.

## What the chain shows (LeaderboardV2 0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca, created Oct 25, block 53,078,014)
- 84 events ever: 22 GameStarted, 18 ScoreSubmitted, 5 LivesBought, 5 DailyLivesClaimed, 4 LivesGranted, 0 LivesAwarded.
- **2 wallets have ever used the contract** (Kevin's owner wallet `0xACfC…fB30`, an EIP-7702 delegated EOA, and the Coinbase Smart
  Wallet `0xda66…3839`). Last activity before Nov 22.
- **0 wallets and 0 events since the bug window opened** (Nov 28 23:30 UTC, when email/SMS sign-in went live). Nobody has an on-chain
  trace from that period.

## Why nobody "lost" lives
The bug ("eth_sendTransaction is not supported with smart accounts", really a 0-ETH smart account) rejected the send **before** anything
reached the chain. So `lastDailyClaim` and `playerLives` never changed: a player whose Claim Daily Life failed still has that claim
available and can use it once the account has a little ETH. Failed sends also leave no server trace (the API only logs 500s, no addresses),
so affected sign-ins cannot be listed. The only affected sign-in we know of is Kevin's email wallet, which never reached the chain.

## Games that spent a life without a recorded score (all before the bug)
| Wallet | Game ids | When (UTC) | Likely reason |
|---|---|---|---|
| `0xACfC…fB30` (owner) | 6 | Oct 25 | testing / abandoned |
| `0xda66…3839` | 2, 3, 8 | Nov 18 (31 s apart), Nov 21 | testing / abandoned (submit not sent) |

These are not caused by the smart-account bug (they predate it) and cannot be told apart from abandoned games.

## awardFreeLives plan (not executed)
`awardFreeLives(address player, uint256 lives)` exists, `onlyOwner` (owner = `0xACfC…fB30`), emits `LivesAwarded`, no cap, no USDC cost.
Simulated with `eth_estimateGas` from the owner: **31,227 gas per call, about 1.9e-7 ETH at today's ~0.006 gwei** (a fraction of a cent, plus
a tiny L1 data fee); the owner holds about 0.0013 ETH, enough for hundreds of calls. If Kevin wants to compensate: 1 call for `0xACfC…`
(1 life) and 1 call for `0xda66…` (3 lives) = about $0.001 total. **Recommendation: no award needed.** Revisit only if a real user reports a
spent life without a score, or after paymaster/launch when failed sends become visible.
