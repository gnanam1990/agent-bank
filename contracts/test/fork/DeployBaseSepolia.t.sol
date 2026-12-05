// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {DeployStockAllowancePlans} from "../../script/DeployStockAllowancePlans.s.sol";
import {StockAllowancePlans} from "../../src/StockAllowancePlans.sol";
import {BaseSepolia} from "../../src/BaseSepolia.sol";

/// @notice Runs the deploy against a local fork of real Base Sepolia (no broadcast, no keys).
///         Skipped unless BASE_SEPOLIA_RPC_URL is set.
contract DeployBaseSepoliaForkTest is Test {
    function setUp() public {
        string memory rpc = vm.envOr("BASE_SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
    }

    function test_fork_deployValidatesAgainstRealContracts() public {
        DeployStockAllowancePlans script = new DeployStockAllowancePlans();
        address signer = makeAddr("observationSigner");
        StockAllowancePlans plans = script.deploy(
            DeployStockAllowancePlans.Config({observationSigner: signer, maxObservationAge: 90_000})
        );
        assertEq(address(plans.MANAGER()), BaseSepolia.SPEND_PERMISSION_MANAGER);
        assertEq(plans.TOKEN(), BaseSepolia.USDC);
        assertGt(address(plans).code.length, 0);
    }
}
