// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {StockAllowancePlans} from "../src/StockAllowancePlans.sol";
import {ISpendPermissionManager} from "../src/interfaces/ISpendPermissionManager.sol";
import {BaseSepolia} from "../src/BaseSepolia.sol";

/// @notice Deploys StockAllowancePlans to Base Sepolia against the real SpendPermissionManager and test USDC.
///
/// Environment (normally loaded from the repo's .env by scripts/deploy-base-sepolia.ps1):
///   DEPLOYER_PRIVATE_KEY            required; pays gas, gets no authority over plans
///   OBSERVATION_SIGNER_ADDRESS      optional; if the key below is also set, the two must agree
///   OBSERVATION_SIGNER_PRIVATE_KEY  optional; only its address is used
///   MAX_OBSERVATION_AGE             optional; seconds, default 90000 (25 hours)
///
/// This script writes no files. Under --broadcast forge simulates before sending, so a record written here could
/// describe a deployment that was never mined; scripts/deploy-base-sepolia.ps1 records it from the receipt.
contract DeployStockAllowancePlans is Script {
    /// Matches services/market-data DEFAULT_POLICY.maxSourceAgeSec (25 hours): anything shorter would make
    /// the contract reject observations the service correctly signs.
    uint48 public constant MIN_OBSERVATION_AGE = 25 hours;
    /// Upper bound so a typo cannot deploy a contract that accepts week-old prices.
    uint48 public constant MAX_OBSERVATION_AGE_LIMIT = 7 days;

    struct Config {
        address observationSigner;
        uint48 maxObservationAge;
    }

    error WrongChain(uint256 chainId);
    error NoCodeAt(address target);
    error ZeroObservationSigner();
    error SignerIsDeployer();
    error SignerMismatch(address configured, address fromKey);
    error ObservationAgeOutOfRange(uint48 maxObservationAge);

    function run() external returns (StockAllowancePlans) {
        return runWith(vm.envUint("DEPLOYER_PRIVATE_KEY"), configFromEnv());
    }

    /// @notice Validate, then deploy from `deployerKey`. Only the CREATE happens inside the broadcast.
    function runWith(uint256 deployerKey, Config memory cfg) public returns (StockAllowancePlans plans) {
        _validate(cfg, vm.addr(deployerKey));
        vm.startBroadcast(deployerKey);
        plans = _create(cfg);
        vm.stopBroadcast();
    }

    /// @notice Validate and deploy from the caller. Used by tests and fork checks.
    function deploy(Config memory cfg) public returns (StockAllowancePlans) {
        _validate(cfg, address(0));
        return _create(cfg);
    }

    /// @notice As `deploy`, also refusing an observation signer that equals the deployer.
    function deployFrom(Config memory cfg, address deployer) public returns (StockAllowancePlans) {
        _validate(cfg, deployer);
        return _create(cfg);
    }

    function configFromEnv() public view returns (Config memory) {
        return configFrom(
            vm.envOr("OBSERVATION_SIGNER_ADDRESS", string("")),
            vm.envOr("OBSERVATION_SIGNER_PRIVATE_KEY", string("")),
            vm.envOr("MAX_OBSERVATION_AGE", string(""))
        );
    }

    /// @notice Parse raw settings; empty strings mean "not set".
    function configFrom(string memory signerAddress, string memory signerKey, string memory maxAge)
        public
        pure
        returns (Config memory cfg)
    {
        address fromKey = bytes(signerKey).length != 0 ? vm.addr(uint256(vm.parseBytes32(signerKey))) : address(0);
        if (bytes(signerAddress).length != 0) {
            cfg.observationSigner = vm.parseAddress(signerAddress);
            if (fromKey != address(0) && fromKey != cfg.observationSigner) {
                revert SignerMismatch(cfg.observationSigner, fromKey);
            }
        } else {
            cfg.observationSigner = fromKey;
        }
        if (cfg.observationSigner == address(0)) revert ZeroObservationSigner();

        uint256 age = bytes(maxAge).length != 0 ? vm.parseUint(maxAge) : MIN_OBSERVATION_AGE;
        if (age > type(uint48).max) revert ObservationAgeOutOfRange(type(uint48).max);
        cfg.maxObservationAge = uint48(age);
    }

    function _validate(Config memory cfg, address deployer) internal view {
        if (block.chainid != BaseSepolia.CHAIN_ID) revert WrongChain(block.chainid);
        if (BaseSepolia.SPEND_PERMISSION_MANAGER.code.length == 0) revert NoCodeAt(BaseSepolia.SPEND_PERMISSION_MANAGER);
        if (BaseSepolia.USDC.code.length == 0) revert NoCodeAt(BaseSepolia.USDC);
        if (cfg.observationSigner == address(0)) revert ZeroObservationSigner();
        if (deployer != address(0) && cfg.observationSigner == deployer) revert SignerIsDeployer();
        if (cfg.maxObservationAge < MIN_OBSERVATION_AGE || cfg.maxObservationAge > MAX_OBSERVATION_AGE_LIMIT) {
            revert ObservationAgeOutOfRange(cfg.maxObservationAge);
        }
    }

    function _create(Config memory cfg) internal returns (StockAllowancePlans) {
        return new StockAllowancePlans(
            ISpendPermissionManager(BaseSepolia.SPEND_PERMISSION_MANAGER),
            BaseSepolia.USDC,
            cfg.observationSigner,
            cfg.maxObservationAge
        );
    }
}
