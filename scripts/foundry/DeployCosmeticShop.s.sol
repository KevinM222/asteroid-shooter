// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CosmeticShop} from "../../contracts/CosmeticShop.sol";

/// Deploys CosmeticShop on Base mainnet with Kevin's wallet as owner and 50/50 burn/treasury split.
/// TREASURY is required (no default) and must be provided via environment variable.
///
///   # Dry-run (no broadcast):
///   TREASURY=0x... forge script scripts/foundry/DeployCosmeticShop.s.sol --rpc-url base
///
///   # Mainnet deploy (ONLY after Kevin's explicit approval):
///   TREASURY=0x... forge script scripts/foundry/DeployCosmeticShop.s.sol \
///     --rpc-url base --account kevin --sender 0xacfca8bc6567e7db35ad8c814756695dad1cfb30 \
///     --broadcast --verify
contract DeployCosmeticShop is Script {
    address constant AST = 0xcEFB2484932595ffFC809a27B8A5b106A8E1715A;   // live AsteroidToken
    address constant OWNER = 0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30; // Kevin

    function run() external returns (CosmeticShop shop) {
        require(block.chainid == 8453, "Base mainnet only (chainId 8453)");
        require(AST.code.length > 0, "AST token has no code");
        address treasury = vm.envAddress("TREASURY"); // required: no default
        require(treasury != address(0), "TREASURY required");

        vm.startBroadcast();
        shop = new CosmeticShop(AST, OWNER, treasury);
        vm.stopBroadcast();

        require(shop.owner() == OWNER, "owner mismatch");
        require(address(shop.astToken()) == AST, "AST mismatch");
        require(shop.treasury() == treasury, "treasury mismatch");
        require(shop.burnBps() == 5000, "burnBps mismatch");
        console2.log("CosmeticShop deployed at", address(shop));
        console2.log("Treasury:", treasury, "Burn bps:", shop.burnBps());
        console2.log("constructor args (for verification):");
        console2.logBytes(abi.encode(AST, OWNER, treasury));
    }
}
