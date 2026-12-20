# Deploying CosmeticShop on Base Mainnet

- **Contract:** `contracts/CosmeticShop.sol` (Solidity `0.8.24`, optimizer ON `200` runs, EVM `cancun`)
- **Network:** Base Mainnet (`chainId 8453`)
- **AST Token:** `0xcEFB2484932595ffFC809a27B8A5b106A8E1715A`
- **Treasury (50%):** `0xA26F179e42836Bc4aE0cea997fdFc9602D5b8147`
- **Burn Sink (50%):** `0x000000000000000000000000000000000000dEaD` (`burnBps = 5000`, odd-wei remainder goes to burn)
- **Owner:** Connected deployer wallet (explicit `_owner` constructor arg; `Ownable2Step`, `renounceOwnership` disabled)
- **Seeded Items:** 12 items seeded in constructor (5 Ship Skins: 25–600 AST; 4 Lasers: 15–350 AST; 3 Shields: 20–250 AST).

## Deployment Record (Dec 19, 2026)
- **Status:** Deployed by Kevin from his wallet via the one-tap CREATE2 page (`/deploy-cosmetics/`).
- **CosmeticShop (Base 8453):** [`0xa015b179dAcC052502C0c75A03e4e2150CC8c822`](https://basescan.org/address/0xa015b179dAcC052502C0c75A03e4e2150CC8c822) ([Blockscout](https://base.blockscout.com/address/0xa015b179dAcC052502C0c75A03e4e2150CC8c822))
- **Owner:** `0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30`
- **Treasury (50%):** `0xA26F179e42836Bc4aE0cea997fdFc9602D5b8147`
- **burnBps:** `5000` (50% burn / 50% treasury)
- **Items:** 12 seeded (ships 1–5, lasers 101–104, shields 201–203), all active with the agreed prices.
- **Vercel:** `COSMETIC_SHOP_ADDRESS` set for Production and Preview; production redeployed (`dpl_EthDigHjCyb5G54i2hGtUXoSiUmM`). `/api/cosmetics-config` returns the address.
- **Source verification:** [Sourcify exact match](https://repo.sourcify.dev/8453/0xa015b179dAcC052502C0c75A03e4e2150CC8c822) (creation + runtime `exact_match`, verified Dec 19, 2026, 9:37 PM ET). Basescan does not show it as verified yet; verify there with `forge verify-contract` once an `ETHERSCAN_API_KEY` is available, or via the flattened-source fallback above.

## 1. One-Tap Deploy (MetaMask Mobile or Base App)
Open `https://asteroidsshooter.app/deploy-cosmetics/` in the wallet's in-app browser on Base Mainnet, connect, review the parameters, and tap **Deploy CosmeticShop**. Uses the canonical CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C` so both EOAs and smart accounts work identically.

## 2. Activate in Vercel
Set `COSMETIC_SHOP_ADDRESS=<deployed_address>` in Vercel Production environment variables and redeploy. `/api/cosmetics-config` then returns the address and unlocks the Hangar shop.

## 3. Verify Source on Basescan
Using Foundry + Etherscan V2 API key (`ETHERSCAN_API_KEY`):
```bash
forge verify-contract <DEPLOYED_ADDRESS> contracts/CosmeticShop.sol:CosmeticShop \
  --chain-id 8453 \
  --etherscan-api-key "$ETHERSCAN_API_KEY" \
  --constructor-args $(cast abi-encode "constructor(address,address,address)" \
    0xcEFB2484932595ffFC809a27B8A5b106A8E1715A \
    <OWNER_ADDRESS> \
    0xA26F179e42836Bc4aE0cea997fdFc9602D5b8147)
```
Fallback: upload `deploy-cosmetics/CosmeticShop.flat.sol` on Basescan (Single file, `v0.8.24+commit.e11b9ed9`, Optimization Yes / 200 runs, EVM `cancun`).
