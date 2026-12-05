// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {StockAllowancePlans} from "../src/StockAllowancePlans.sol";
import {ISpendPermissionManager} from "../src/interfaces/ISpendPermissionManager.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockSpendPermissionManager} from "./mocks/MockSpendPermissionManager.sol";

/// @notice Proves the TypeScript observation signer (services/market-data) and the contract agree on
///         the EIP-712 encoding: a TS-signed observation of the real TSLAc reading settles a debit.
///         Regenerate the fixture with `npm run fixtures:contracts` in services/market-data.
contract ObservationSignerCompatTest is Test {
    uint256 internal constant UNIT = 1e6;
    uint48 internal constant WEEK = 604800;
    uint256 internal constant SEPOLIA = 84532;

    string internal json;
    StockAllowancePlans internal plans;
    MockUSDC internal usdc;
    MockSpendPermissionManager internal manager;

    uint256 internal ownerKey = 0xA11CE;
    uint256 internal agentKey = 0xA;
    address internal owner;
    address internal payee = makeAddr("payee");

    function setUp() public {
        json = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/ts-observation.json"));
        vm.chainId(SEPOLIA);
        owner = vm.addr(ownerKey);

        usdc = new MockUSDC();
        manager = new MockSpendPermissionManager();
        deployCodeTo(
            "StockAllowancePlans.sol:StockAllowancePlans",
            abi.encode(
                manager,
                address(usdc),
                vm.parseJsonAddress(json, ".signer"),
                uint48(vm.parseJsonUint(json, ".maxObservationAge"))
            ),
            vm.parseJsonAddress(json, ".plansContract")
        );
        plans = StockAllowancePlans(vm.parseJsonAddress(json, ".plansContract"));

        usdc.mint(owner, 100 * UNIT);
        vm.prank(owner);
        usdc.approve(address(manager), type(uint256).max);
    }

    function _obs() internal view returns (StockAllowancePlans.Observation memory) {
        return StockAllowancePlans.Observation({
            planId: vm.parseJsonUint(json, ".observation.planId"),
            requestId: vm.parseJsonBytes32(json, ".observation.requestId"),
            version: uint32(vm.parseJsonUint(json, ".observation.version")),
            asset: vm.parseJsonAddress(json, ".observation.asset"),
            sourceChainId: vm.parseJsonUint(json, ".observation.sourceChainId"),
            feed: vm.parseJsonAddress(json, ".observation.feed"),
            roundId: uint80(vm.parseJsonUint(json, ".observation.roundId")),
            price: vm.parseJsonInt(json, ".observation.price"),
            priceDecimals: uint8(vm.parseJsonUint(json, ".observation.priceDecimals")),
            sourceTimestamp: uint48(vm.parseJsonUint(json, ".observation.sourceTimestamp")),
            expiry: uint48(vm.parseJsonUint(json, ".observation.expiry"))
        });
    }

    function _createPlan(StockAllowancePlans.Observation memory obs) internal returns (uint256 planId) {
        ISpendPermissionManager.SpendPermission memory sp = ISpendPermissionManager.SpendPermission({
            account: owner,
            spender: address(plans),
            token: address(usdc),
            allowance: uint160(20 * UNIT),
            period: WEEK,
            start: obs.sourceTimestamp,
            end: obs.sourceTimestamp + 52 * WEEK,
            salt: 1,
            extraData: ""
        });
        vm.startPrank(owner);
        manager.approve(sp);
        planId = plans.createPlan(sp, vm.addr(agentKey), payee, obs.asset);
        vm.stopPrank();
    }

    function _request(StockAllowancePlans.Observation memory obs)
        internal
        view
        returns (StockAllowancePlans.SpendRequest memory)
    {
        return StockAllowancePlans.SpendRequest({
            planId: obs.planId,
            version: obs.version,
            stock: obs.asset,
            amount: uint160(12 * UNIT),
            period: 0,
            recipient: payee,
            expiry: uint48(vm.getBlockTimestamp() + 1 hours),
            requestId: obs.requestId
        });
    }

    function _agentSig(StockAllowancePlans.SpendRequest memory req) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, plans.hashRequest(req));
        return abi.encodePacked(r, s, v);
    }

    function test_tsDigestMatchesContract() public view {
        assertEq(plans.hashObservation(_obs()), vm.parseJsonBytes32(json, ".digest"));
    }

    function test_tsSignedObservationSettlesDebit() public {
        StockAllowancePlans.Observation memory obs = _obs();
        vm.warp(obs.sourceTimestamp + 120);
        assertEq(_createPlan(obs), obs.planId);

        StockAllowancePlans.SpendRequest memory req = _request(obs);
        plans.execute(req, _agentSig(req), obs, vm.parseJsonBytes(json, ".signature"));

        assertEq(usdc.balanceOf(payee), 12 * UNIT);
        assertEq(plans.remaining(obs.planId), 8 * UNIT);
    }

    function test_alteredTsObservationIsRejected() public {
        StockAllowancePlans.Observation memory obs = _obs();
        vm.warp(obs.sourceTimestamp + 120);
        _createPlan(obs);
        StockAllowancePlans.SpendRequest memory req = _request(obs);
        bytes memory agentSig = _agentSig(req);
        bytes memory obsSig = vm.parseJsonBytes(json, ".signature");

        obs.price = obs.price * 2;
        vm.expectRevert(StockAllowancePlans.BadObservationSignature.selector);
        plans.execute(req, agentSig, obs, obsSig);
        assertEq(usdc.balanceOf(payee), 0);
    }

    function test_tsObservationRefusedAfterItsExpiry() public {
        StockAllowancePlans.Observation memory obs = _obs();
        vm.warp(obs.sourceTimestamp + 120);
        _createPlan(obs);
        vm.warp(uint256(obs.expiry) + 1);
        StockAllowancePlans.SpendRequest memory req = _request(obs);
        bytes memory agentSig = _agentSig(req);
        bytes memory obsSig = vm.parseJsonBytes(json, ".signature");
        vm.expectRevert(StockAllowancePlans.ObservationExpired.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }
}
