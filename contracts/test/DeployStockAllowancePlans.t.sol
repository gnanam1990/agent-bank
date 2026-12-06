// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {DeployStockAllowancePlans} from "../script/DeployStockAllowancePlans.s.sol";
import {StockAllowancePlans} from "../src/StockAllowancePlans.sol";
import {BaseSepolia} from "../src/BaseSepolia.sol";

/// @notice Unit tests for the Base Sepolia deploy script. The chain is simulated by setting the
///         chain ID and placing code at the Base Sepolia manager and USDC addresses.
contract DeployStockAllowancePlansTest is Test {
    DeployStockAllowancePlans internal script;
    address internal signer = makeAddr("observationSigner");

    function setUp() public {
        vm.chainId(BaseSepolia.CHAIN_ID);
        vm.etch(BaseSepolia.SPEND_PERMISSION_MANAGER, hex"00");
        vm.etch(BaseSepolia.USDC, hex"00");
        script = new DeployStockAllowancePlans();
    }

    function _cfg(address obsSigner, uint48 maxAge) internal pure returns (DeployStockAllowancePlans.Config memory) {
        return DeployStockAllowancePlans.Config({observationSigner: obsSigner, maxObservationAge: maxAge});
    }

    function test_deploy_wiresBaseSepoliaManagerUsdcAndSigner() public {
        StockAllowancePlans plans = script.deploy(_cfg(signer, 90_000));
        assertEq(address(plans.MANAGER()), BaseSepolia.SPEND_PERMISSION_MANAGER);
        assertEq(plans.TOKEN(), BaseSepolia.USDC);
        assertEq(plans.OBSERVATION_SIGNER(), signer);
        assertEq(plans.MAX_OBSERVATION_AGE(), 90_000);
        assertEq(plans.planCount(), 0);
    }

    function test_defaultObservationAgeCoversTheServiceFreshnessWindow() public view {
        // services/market-data DEFAULT_POLICY.maxSourceAgeSec is 25 hours.
        assertEq(script.MIN_OBSERVATION_AGE(), 25 hours);
    }

    function test_validate_rejectsWrongChain() public {
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(DeployStockAllowancePlans.WrongChain.selector, 8453));
        script.deploy(_cfg(signer, 90_000));
    }

    function test_validate_rejectsZeroObservationSigner() public {
        vm.expectRevert(DeployStockAllowancePlans.ZeroObservationSigner.selector);
        script.deploy(_cfg(address(0), 90_000));
    }

    function test_validate_rejectsObservationAgeBelowServiceWindow() public {
        vm.expectRevert(abi.encodeWithSelector(DeployStockAllowancePlans.ObservationAgeOutOfRange.selector, 86_400));
        script.deploy(_cfg(signer, 86_400));
    }

    function test_validate_rejectsObservationAgeAboveLimit() public {
        uint48 tooLong = uint48(7 days + 1);
        vm.expectRevert(abi.encodeWithSelector(DeployStockAllowancePlans.ObservationAgeOutOfRange.selector, tooLong));
        script.deploy(_cfg(signer, tooLong));
    }

    function test_validate_rejectsMissingManagerCode() public {
        vm.etch(BaseSepolia.SPEND_PERMISSION_MANAGER, "");
        vm.expectRevert(
            abi.encodeWithSelector(DeployStockAllowancePlans.NoCodeAt.selector, BaseSepolia.SPEND_PERMISSION_MANAGER)
        );
        script.deploy(_cfg(signer, 90_000));
    }

    function test_validate_rejectsMissingUsdcCode() public {
        vm.etch(BaseSepolia.USDC, "");
        vm.expectRevert(abi.encodeWithSelector(DeployStockAllowancePlans.NoCodeAt.selector, BaseSepolia.USDC));
        script.deploy(_cfg(signer, 90_000));
    }

    function test_validate_rejectsSignerThatIsTheDeployer() public {
        vm.expectRevert(DeployStockAllowancePlans.SignerIsDeployer.selector);
        script.deployFrom(_cfg(signer, 90_000), signer);
    }

    function test_config_prefersExplicitSignerAddressOverKey() public {
        DeployStockAllowancePlans.Config memory cfg =
            script.configFrom(vm.toString(signer), "", "");
        assertEq(cfg.observationSigner, signer);
        assertEq(cfg.maxObservationAge, 90_000);
    }

    function test_config_derivesSignerFromKeyAndReadsAge() public {
        DeployStockAllowancePlans.Config memory cfg =
            script.configFrom("", vm.toString(bytes32(uint256(0xB5))), "100000");
        assertEq(cfg.observationSigner, vm.addr(0xB5));
        assertEq(cfg.maxObservationAge, 100_000);
    }

    function test_config_rejectsAddressThatDisagreesWithKey() public {
        vm.expectRevert(
            abi.encodeWithSelector(DeployStockAllowancePlans.SignerMismatch.selector, signer, vm.addr(0xB5))
        );
        script.configFrom(vm.toString(signer), vm.toString(bytes32(uint256(0xB5))), "");
    }

    function test_config_acceptsAddressThatMatchesKey() public view {
        DeployStockAllowancePlans.Config memory cfg =
            script.configFrom(vm.toString(vm.addr(0xB5)), vm.toString(bytes32(uint256(0xB5))), "");
        assertEq(cfg.observationSigner, vm.addr(0xB5));
    }

    function test_runWith_rejectsSignerEqualToDeployer() public {
        uint256 deployerKey = 0xD4;
        vm.expectRevert(DeployStockAllowancePlans.SignerIsDeployer.selector);
        script.runWith(deployerKey, _cfg(vm.addr(deployerKey), 90_000));
    }

    function test_runWith_deploysFromTheGivenKey() public {
        uint256 deployerKey = 0xD5;
        StockAllowancePlans plans = script.runWith(deployerKey, _cfg(signer, 90_000));
        assertEq(plans.OBSERVATION_SIGNER(), signer);
        assertEq(vm.getNonce(vm.addr(deployerKey)), 1, "deployed by the deployer key");
    }

    function test_config_requiresSomeSigner() public {
        vm.expectRevert(DeployStockAllowancePlans.ZeroObservationSigner.selector);
        script.configFrom("", "", "");
    }

    function test_config_rejectsAgeBeyondUint48() public {
        vm.expectRevert(
            abi.encodeWithSelector(DeployStockAllowancePlans.ObservationAgeOutOfRange.selector, type(uint48).max)
        );
        script.configFrom(vm.toString(signer), "", "281474976710656");
    }

    // Only the run() tests touch the process environment, which tests share and may run in parallel. Both
    // set every value run() reads to the same values (empty means unset), so neither can disturb the other.
    function _setRunEnv() internal {
        vm.setEnv("DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(uint256(0xD3))));
        vm.setEnv("OBSERVATION_SIGNER_ADDRESS", vm.toString(signer));
        vm.setEnv("OBSERVATION_SIGNER_PRIVATE_KEY", "");
        vm.setEnv("MAX_OBSERVATION_AGE", "");
    }

    function test_run_readsSettingsFromEnvironment() public {
        _setRunEnv();
        StockAllowancePlans plans = script.run();
        assertEq(plans.OBSERVATION_SIGNER(), signer);
        assertEq(plans.MAX_OBSERVATION_AGE(), 90_000);
        assertEq(vm.getNonce(vm.addr(0xD3)), 1, "deployed by the deployer key");
    }

    function test_run_writesNoDeploymentRecord() public {
        // The record is written by scripts/deploy-base-sepolia.ps1 from the mined receipt, never by the script.
        // Once a real deployment is recorded the file exists, so check the script leaves it exactly as it was.
        string memory record = string.concat(vm.projectRoot(), "/deployments/base-sepolia.json");
        bool existed = vm.exists(record);
        string memory before = existed ? vm.readFile(record) : "";
        _setRunEnv();
        script.run();
        assertEq(vm.exists(record), existed, "the script created or removed the deployment record");
        if (existed) assertEq(vm.readFile(record), before, "the script rewrote the deployment record");
    }
}
