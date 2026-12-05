// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {StockAllowancePlans} from "../src/StockAllowancePlans.sol";
import {ISpendPermissionManager} from "../src/interfaces/ISpendPermissionManager.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockSpendPermissionManager} from "./mocks/MockSpendPermissionManager.sol";
import {Mock1271Agent} from "./mocks/Mock1271Agent.sol";

/// @notice Contract-layer acceptance tests B01–B08 and the contract parts of D02/D03
///         from Test-Driven-Build-Plan.md. Amounts are 6-decimal test USDC base units.
contract StockAllowancePlansTest is Test {
    uint256 internal constant UNIT = 1e6;
    uint48 internal constant WEEK = 604800;
    uint48 internal constant MAX_OBS_AGE = 1 days;
    uint48 internal constant T0 = 1_765_000_000;
    // Placeholder for the Base Mainnet stock token (TSLAc) reference; the live address comes from the catalog.
    address internal constant STOCK = address(0x7E57A);
    address internal constant OTHER_STOCK = address(0xBEEF);

    MockUSDC internal usdc;
    MockSpendPermissionManager internal manager;
    StockAllowancePlans internal plans;

    uint256 internal ownerOKey = 0xA11CE;
    uint256 internal ownerPKey = 0xB0B;
    uint256 internal agentAKey = 0xA;
    uint256 internal agentBKey = 0xB;
    uint256 internal obsKey = 0x0B5;
    uint256 internal fixtureKey = 0xF1;

    address internal ownerO;
    address internal ownerP;
    address internal agentA;
    address internal agentB;
    address internal payee = makeAddr("payee");

    function setUp() public {
        vm.warp(T0);
        ownerO = vm.addr(ownerOKey);
        ownerP = vm.addr(ownerPKey);
        agentA = vm.addr(agentAKey);
        agentB = vm.addr(agentBKey);

        usdc = new MockUSDC();
        manager = new MockSpendPermissionManager();
        plans = new StockAllowancePlans(manager, address(usdc), vm.addr(obsKey), MAX_OBS_AGE);

        _fund(ownerO, 100 * UNIT);
        _fund(ownerP, 100 * UNIT);
    }

    // ------------------------------------------------------------------ helpers

    function _fund(address owner, uint256 amount) internal {
        usdc.mint(owner, amount);
        vm.prank(owner);
        usdc.approve(address(manager), type(uint256).max);
    }

    function _permission(address owner, uint160 cap, uint256 salt)
        internal
        view
        returns (ISpendPermissionManager.SpendPermission memory)
    {
        return ISpendPermissionManager.SpendPermission({
            account: owner,
            spender: address(plans),
            token: address(usdc),
            allowance: cap,
            period: WEEK,
            start: T0,
            end: T0 + 52 * WEEK,
            salt: salt,
            extraData: ""
        });
    }

    function _createPlan(address owner, address agent, uint160 cap) internal returns (uint256 planId) {
        ISpendPermissionManager.SpendPermission memory sp = _permission(owner, cap, uint256(uint160(agent)));
        vm.startPrank(owner);
        manager.approve(sp);
        planId = plans.createPlan(sp, agent, payee, STOCK);
        vm.stopPrank();
    }

    function _planO() internal returns (uint256) {
        return _createPlan(ownerO, agentA, uint160(20 * UNIT));
    }

    function _request(uint256 planId, uint160 amount, bytes32 requestId)
        internal
        view
        returns (StockAllowancePlans.SpendRequest memory)
    {
        return StockAllowancePlans.SpendRequest({
            planId: planId,
            version: plans.getPlan(planId).version,
            stock: STOCK,
            amount: amount,
            period: plans.currentPeriod(planId),
            recipient: payee,
            expiry: uint48(vm.getBlockTimestamp() + 1 hours),
            requestId: requestId
        });
    }

    function _observation(StockAllowancePlans.SpendRequest memory req)
        internal
        view
        returns (StockAllowancePlans.Observation memory)
    {
        return StockAllowancePlans.Observation({
            planId: req.planId,
            requestId: req.requestId,
            version: req.version,
            asset: req.stock,
            sourceChainId: 8453,
            feed: address(0xFEED),
            roundId: 42,
            price: 405_884_000_000_000_000_000, // 405.884 with 18 decimals
            priceDecimals: 18,
            sourceTimestamp: uint48(vm.getBlockTimestamp() - 60),
            expiry: uint48(vm.getBlockTimestamp() + 5 minutes)
        });
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _exec(uint256 agentKey, StockAllowancePlans.SpendRequest memory req) internal {
        _execWithObs(agentKey, req, _observation(req), obsKey);
    }

    function _execWithObs(
        uint256 agentKey,
        StockAllowancePlans.SpendRequest memory req,
        StockAllowancePlans.Observation memory obs,
        uint256 signerKey
    ) internal {
        plans.execute(
            req, _sign(agentKey, plans.hashRequest(req)), obs, _sign(signerKey, plans.hashObservation(obs))
        );
    }

    // ------------------------------------------------------------------ B01

    function test_B01_spend12_leaves8_payeeGets12() public {
        uint256 planId = _planO();
        _exec(agentAKey, _request(planId, uint160(12 * UNIT), "r1"));

        assertEq(usdc.balanceOf(payee), 12 * UNIT);
        assertEq(plans.spentInPeriod(planId, 0), 12 * UNIT);
        assertEq(plans.remaining(planId), 8 * UNIT);
        assertEq(usdc.balanceOf(address(plans)), 0, "plan contract keeps no funds");
    }

    function test_B01_emitsSpentWithResponsibleAgent() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(12 * UNIT), "r1");
        vm.expectEmit(true, true, true, true);
        emit StockAllowancePlans.Spent(planId, "r1", agentA, 1, 0, uint160(12 * UNIT), payee, STOCK, 42, 405_884e15);
        _exec(agentAKey, req);
    }

    // ------------------------------------------------------------------ B02

    function test_B02_replaceAgent_BRequest10Refused_8Remains() public {
        uint256 planId = _planO();
        _exec(agentAKey, _request(planId, uint160(12 * UNIT), "r1"));

        vm.prank(ownerO);
        plans.replaceAgent(planId, agentB, 1);
        assertEq(plans.getPlan(planId).signer, agentB);
        assertEq(plans.getPlan(planId).version, 2);

        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(10 * UNIT), "r2");
        bytes memory agentSig = _sign(agentBKey, plans.hashRequest(req));
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(abi.encodeWithSelector(StockAllowancePlans.CapExceeded.selector, 10 * UNIT, 8 * UNIT));
        plans.execute(req, agentSig, obs, obsSig);

        assertEq(plans.remaining(planId), 8 * UNIT);
        assertEq(usdc.balanceOf(payee), 12 * UNIT);
    }

    function test_B02_onlyOwnerCanReplaceAgent() public {
        uint256 planId = _planO();
        vm.prank(agentA);
        vm.expectRevert(StockAllowancePlans.NotPlanOwner.selector);
        plans.replaceAgent(planId, agentA, 1);

        vm.prank(ownerP);
        vm.expectRevert(StockAllowancePlans.NotPlanOwner.selector);
        plans.replaceAgent(planId, agentB, 1);
    }

    function test_B02_replaceWithStaleVersionRejected() public {
        uint256 planId = _planO();
        vm.startPrank(ownerO);
        plans.replaceAgent(planId, agentB, 1);
        vm.expectRevert(abi.encodeWithSelector(StockAllowancePlans.VersionMismatch.selector, 2, 1));
        plans.replaceAgent(planId, agentA, 1);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ B03

    function test_B03_queuedRequestUnderOldVersionFails_thenB8LeavesZero() public {
        uint256 planId = _planO();
        _exec(agentAKey, _request(planId, uint160(12 * UNIT), "r1"));
        // A signs a request for 4 under version 1, but it is still queued when the owner rotates.
        StockAllowancePlans.SpendRequest memory queued = _request(planId, uint160(4 * UNIT), "queued");
        bytes memory queuedSig = _sign(agentAKey, plans.hashRequest(queued));

        vm.prank(ownerO);
        plans.replaceAgent(planId, agentB, 1);

        StockAllowancePlans.Observation memory obs = _observation(queued);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(abi.encodeWithSelector(StockAllowancePlans.VersionMismatch.selector, 2, 1));
        plans.execute(queued, queuedSig, obs, obsSig);

        _exec(agentBKey, _request(planId, uint160(8 * UNIT), "r3"));
        assertEq(plans.remaining(planId), 0);
        assertEq(usdc.balanceOf(payee), 20 * UNIT);
    }

    function test_B03_oldAgentCannotSignUnderNewVersion() public {
        uint256 planId = _planO();
        vm.prank(ownerO);
        plans.replaceAgent(planId, agentB, 1);

        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(1 * UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.BadAgentSignature.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    function test_B03_delegatedEoaAgentWithCodeCanStillSignWithItsKey() public {
        // EIP-7702 delegated EOAs have code. Their plain ECDSA signature must still be accepted.
        vm.etch(agentA, hex"00");
        uint256 planId = _planO();
        _exec(agentAKey, _request(planId, uint160(12 * UNIT), "r1"));
        assertEq(plans.remaining(planId), 8 * UNIT);
    }

    // ------------------------------------------------------------------ B04

    function test_B04_duplicateRequestIdDebitsOnce() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(5 * UNIT), "dup");
        _exec(agentAKey, req);

        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.RequestAlreadyUsed.selector);
        plans.execute(req, agentSig, obs, obsSig);

        // Same key, different amount is also refused on-chain (the API reports it as a conflict).
        StockAllowancePlans.SpendRequest memory changed = _request(planId, uint160(6 * UNIT), "dup");
        obs = _observation(changed);
        agentSig = _sign(agentAKey, plans.hashRequest(changed));
        obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.RequestAlreadyUsed.selector);
        plans.execute(changed, agentSig, obs, obsSig);

        assertEq(usdc.balanceOf(payee), 5 * UNIT);
    }

    // ------------------------------------------------------------------ B05

    function test_B05_twoRequestsCompeteForFinal8_onlyOneSettles() public {
        uint256 planId = _planO();
        _exec(agentAKey, _request(planId, uint160(12 * UNIT), "r1"));

        StockAllowancePlans.SpendRequest memory x = _request(planId, uint160(8 * UNIT), "x");
        StockAllowancePlans.SpendRequest memory y = _request(planId, uint160(8 * UNIT), "y");
        bytes memory ySig = _sign(agentAKey, plans.hashRequest(y));
        StockAllowancePlans.Observation memory yObs = _observation(y);
        bytes memory yObsSig = _sign(obsKey, plans.hashObservation(yObs));

        _exec(agentAKey, x);
        vm.expectRevert(abi.encodeWithSelector(StockAllowancePlans.CapExceeded.selector, 8 * UNIT, 0));
        plans.execute(y, ySig, yObs, yObsSig);

        assertEq(plans.spentInPeriod(planId, 0), 20 * UNIT);
    }

    function testFuzz_B05_periodConsumptionNeverExceedsCap(uint160[6] memory amounts) public {
        uint256 planId = _planO();
        for (uint256 i; i < amounts.length; ++i) {
            uint160 amount = uint160(bound(amounts[i], 1, 25 * UNIT));
            StockAllowancePlans.SpendRequest memory req = _request(planId, amount, bytes32(i + 1));
            StockAllowancePlans.Observation memory obs = _observation(req);
            bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
            bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
            try plans.execute(req, agentSig, obs, obsSig) {} catch {}
            assertLe(plans.spentInPeriod(planId, 0), 20 * UNIT);
        }
        assertEq(usdc.balanceOf(payee), plans.spentInPeriod(planId, 0));
    }

    // ------------------------------------------------------------------ B06

    function test_B06_beforeAnchorFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(1 * UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.warp(T0 - 1);
        vm.expectRevert(StockAllowancePlans.BeforePlanStart.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    function test_B06_rolloverGivesFreshAllowance() public {
        uint256 planId = _planO();
        _exec(agentAKey, _request(planId, uint160(20 * UNIT), "r1"));
        assertEq(plans.remaining(planId), 0);

        vm.warp(T0 + WEEK - 1);
        assertEq(plans.currentPeriod(planId), 0);
        assertEq(plans.remaining(planId), 0);

        vm.warp(T0 + WEEK); // half-open interval: rollover exactly at anchor + 604800
        assertEq(plans.currentPeriod(planId), 1);
        assertEq(plans.remaining(planId), 20 * UNIT);
        _exec(agentAKey, _request(planId, uint160(20 * UNIT), "r2"));
        assertEq(plans.spentInPeriod(planId, 1), 20 * UNIT);
    }

    function test_B06_previousPeriodRequestCannotCarryOver() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory old = _request(planId, uint160(5 * UNIT), "old");
        old.expiry = uint48(T0 + 2 * WEEK);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(old));

        vm.warp(T0 + WEEK + 10);
        StockAllowancePlans.Observation memory obs = _observation(old);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(abi.encodeWithSelector(StockAllowancePlans.WrongPeriod.selector, 1, 0));
        plans.execute(old, agentSig, obs, obsSig);
    }

    function test_B06_atExpiryFails() public {
        uint256 planId = _planO();
        vm.warp(T0 + 52 * WEEK);
        StockAllowancePlans.SpendRequest memory req = StockAllowancePlans.SpendRequest({
            planId: planId,
            version: 1,
            stock: STOCK,
            amount: uint160(UNIT),
            period: 52,
            recipient: payee,
            expiry: uint48(vm.getBlockTimestamp() + 1 hours),
            requestId: "late"
        });
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.PlanExpired.selector);
        plans.execute(req, agentSig, obs, obsSig);
        assertEq(plans.remaining(planId), 0);
    }

    function test_B06_expiredRequestFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        vm.warp(req.expiry + 1);
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.RequestExpired.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    // ------------------------------------------------------------------ B07

    function _expectExecRevert(
        StockAllowancePlans.SpendRequest memory req,
        uint256 agentKey,
        StockAllowancePlans.Observation memory obs,
        uint256 signerKey,
        bytes4 selector
    ) internal {
        bytes memory agentSig = _sign(agentKey, plans.hashRequest(req));
        bytes memory obsSig = _sign(signerKey, plans.hashObservation(obs));
        vm.expectPartialRevert(selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    function test_B07_wrongPayeeFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        req.recipient = agentA;
        _expectExecRevert(req, agentAKey, _observation(req), obsKey, StockAllowancePlans.WrongRecipient.selector);
    }

    function test_B07_wrongStockFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        req.stock = OTHER_STOCK;
        _expectExecRevert(req, agentAKey, _observation(req), obsKey, StockAllowancePlans.WrongStock.selector);
    }

    function test_B07_nonAgentSignerFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        _expectExecRevert(req, ownerOKey, _observation(req), obsKey, StockAllowancePlans.BadAgentSignature.selector);
    }

    function test_B07_observationForAnotherPlanFails() public {
        uint256 planO = _planO();
        uint256 planP = _createPlan(ownerP, agentB, uint160(20 * UNIT));
        StockAllowancePlans.SpendRequest memory req = _request(planO, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        obs.planId = planP;
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationMismatch.selector);
    }

    function test_B07_observationForAnotherRequestOrAssetFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        obs.requestId = "other";
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationMismatch.selector);
        obs = _observation(req);
        obs.asset = OTHER_STOCK;
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationMismatch.selector);
        obs = _observation(req);
        obs.version = 7;
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationMismatch.selector);
    }

    function test_B07_expiredObservationFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        obs.expiry = uint48(vm.getBlockTimestamp() - 1);
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationExpired.selector);
    }

    function test_B07_signatureForAnotherDeploymentFails() public {
        uint256 planId = _planO();
        StockAllowancePlans other = new StockAllowancePlans(manager, address(usdc), vm.addr(obsKey), MAX_OBS_AGE);
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory agentSig = _sign(agentAKey, other.hashRequest(req));
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.BadAgentSignature.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    function test_B07_otherOwnersPlanUntouched() public {
        uint256 planO = _planO();
        uint256 planP = _createPlan(ownerP, agentB, uint160(20 * UNIT));
        // B (P's agent) tries to spend from O's plan.
        StockAllowancePlans.SpendRequest memory req = _request(planO, uint160(UNIT), "r1");
        _expectExecRevert(req, agentBKey, _observation(req), obsKey, StockAllowancePlans.BadAgentSignature.selector);
        assertEq(usdc.balanceOf(ownerO), 100 * UNIT);
        assertEq(usdc.balanceOf(ownerP), 100 * UNIT);
        assertEq(plans.remaining(planP), 20 * UNIT);
    }

    // ------------------------------------------------------------------ B08

    function test_B08_insufficientOwnerBalanceRevertsAtomically() public {
        uint256 planId = _planO();
        vm.prank(ownerO);
        usdc.transfer(address(0xdead), 95 * UNIT); // owner keeps 5
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(12 * UNIT), "r1");
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert();
        plans.execute(req, agentSig, obs, obsSig);

        assertEq(plans.spentInPeriod(planId, 0), 0);
        assertFalse(plans.requestUsed(planId, "r1"));
        assertEq(usdc.balanceOf(payee), 0);
    }

    function test_B08_failedForwardRevertsAtomically() public {
        uint256 planId = _planO();
        usdc.setBlocked(payee, true);
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(12 * UNIT), "r1");
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert();
        plans.execute(req, agentSig, obs, obsSig);

        assertEq(plans.spentInPeriod(planId, 0), 0);
        assertFalse(plans.requestUsed(planId, "r1"));
        assertEq(usdc.balanceOf(ownerO), 100 * UNIT);
        assertEq(usdc.balanceOf(address(plans)), 0);
    }

    // ------------------------------------------------------------------ D02 / D03 (contract side)

    function test_D02_staleObservationRejected() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        obs.sourceTimestamp = uint48(vm.getBlockTimestamp() - MAX_OBS_AGE - 1);
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationStale.selector);
        assertEq(plans.remaining(planId), 20 * UNIT);
    }

    function test_D02_futureDatedObservationRejected() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        obs.sourceTimestamp = uint48(vm.getBlockTimestamp() + 1);
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.ObservationFromFuture.selector);
    }

    function test_D02_nonPositivePriceRejected() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        obs.price = 0;
        _expectExecRevert(req, agentAKey, obs, obsKey, StockAllowancePlans.NonPositivePrice.selector);
    }

    function test_D03_playbackFixtureSignerRejected() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        _expectExecRevert(
            req, agentAKey, _observation(req), fixtureKey, StockAllowancePlans.BadObservationSignature.selector
        );
    }

    function test_D03_alteredObservationRejected() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        obs.price = obs.price * 2; // tampered after signing
        vm.expectRevert(StockAllowancePlans.BadObservationSignature.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    // ------------------------------------------------------------------ revoke

    function test_revokePlan_blocksFurtherSpendAndRevokesWalletPermission() public {
        uint256 planId = _planO();
        vm.prank(ownerO);
        plans.revokePlan(planId);

        assertTrue(plans.getPlan(planId).revoked);
        assertEq(plans.getPlan(planId).version, 2);
        assertFalse(manager.isValid(plans.getPermission(planId)));
        assertEq(plans.remaining(planId), 0);

        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        _expectExecRevert(req, agentAKey, _observation(req), obsKey, StockAllowancePlans.PlanIsRevoked.selector);
    }

    function test_revokePlan_onlyOwner() public {
        uint256 planId = _planO();
        vm.prank(agentA);
        vm.expectRevert(StockAllowancePlans.NotPlanOwner.selector);
        plans.revokePlan(planId);
    }

    function test_walletLevelRevokeStopsDraws() public {
        uint256 planId = _planO();
        ISpendPermissionManager.SpendPermission memory sp = plans.getPermission(planId);
        vm.prank(ownerO);
        manager.revoke(sp);
        assertEq(plans.remaining(planId), 0, "dashboard must not show spendable allowance");
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        _expectExecRevert(
            req, agentAKey, _observation(req), obsKey, MockSpendPermissionManager.UnauthorizedSpendPermission.selector
        );
    }

    // ------------------------------------------------------------------ createPlan validation

    function test_createPlan_requiresAccountAsCaller() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, uint160(20 * UNIT), 1);
        vm.prank(ownerO);
        manager.approve(sp);
        vm.prank(ownerP);
        vm.expectRevert(StockAllowancePlans.SenderNotAccount.selector);
        plans.createPlan(sp, agentA, payee, STOCK);
    }

    function test_createPlan_requiresApprovedPermission() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, uint160(20 * UNIT), 1);
        vm.prank(ownerO);
        vm.expectRevert(StockAllowancePlans.PermissionNotApproved.selector);
        plans.createPlan(sp, agentA, payee, STOCK);
    }

    function test_createPlan_rejectsWrongBinding() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, uint160(20 * UNIT), 1);
        sp.spender = address(0x1234);
        _expectCreateRevert(sp, StockAllowancePlans.InvalidPermission.selector);

        sp = _permission(ownerO, uint160(20 * UNIT), 2);
        sp.token = address(0x5678);
        _expectCreateRevert(sp, StockAllowancePlans.InvalidPermission.selector);

        sp = _permission(ownerO, uint160(20 * UNIT), 3);
        sp.period = 1 days;
        _expectCreateRevert(sp, StockAllowancePlans.InvalidPermission.selector);
    }

    function test_createPlan_rejectsZeroConfig() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, uint160(20 * UNIT), 1);
        vm.startPrank(ownerO);
        manager.approve(sp);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        plans.createPlan(sp, address(0), payee, STOCK);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        plans.createPlan(sp, agentA, address(0), STOCK);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        plans.createPlan(sp, agentA, payee, address(0));
        vm.stopPrank();
    }

    function test_createPlan_permissionCannotBackTwoPlans() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, uint160(20 * UNIT), 1);
        vm.startPrank(ownerO);
        manager.approve(sp);
        plans.createPlan(sp, agentA, payee, STOCK);
        vm.expectRevert(StockAllowancePlans.PermissionAlreadyBound.selector);
        plans.createPlan(sp, agentB, payee, STOCK);
        vm.stopPrank();
    }

    function test_createPlan_storesTerms() public {
        uint256 planId = _planO();
        StockAllowancePlans.Plan memory p = plans.getPlan(planId);
        assertEq(p.owner, ownerO);
        assertEq(p.signer, agentA);
        assertEq(p.version, 1);
        assertEq(p.payee, payee);
        assertEq(p.stock, STOCK);
        assertEq(p.weeklyCap, 20 * UNIT);
        assertEq(p.anchor, T0);
        assertEq(p.expiry, T0 + 52 * WEEK);
        assertFalse(p.revoked);
    }

    function test_createPlan_rejectsZeroAllowanceOrEmptyWindow() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, 0, 4);
        _expectCreateRevert(sp, StockAllowancePlans.InvalidPermission.selector);

        sp = _permission(ownerO, uint160(20 * UNIT), 5);
        sp.end = sp.start;
        _expectCreateRevert(sp, StockAllowancePlans.InvalidPermission.selector);
    }

    // ------------------------------------------------------------------ edge branches

    function test_constructor_rejectsZeroConfig() public {
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        new StockAllowancePlans(ISpendPermissionManager(address(0)), address(usdc), vm.addr(obsKey), MAX_OBS_AGE);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        new StockAllowancePlans(manager, address(0), vm.addr(obsKey), MAX_OBS_AGE);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        new StockAllowancePlans(manager, address(usdc), address(0), MAX_OBS_AGE);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        new StockAllowancePlans(manager, address(usdc), vm.addr(obsKey), 0);
    }

    function test_unknownPlan_isRejectedAndReadsAsEmpty() public {
        assertEq(plans.remaining(99), 0);
        vm.prank(ownerO);
        vm.expectRevert(StockAllowancePlans.PlanNotFound.selector);
        plans.replaceAgent(99, agentB, 1);

        StockAllowancePlans.SpendRequest memory req = StockAllowancePlans.SpendRequest({
            planId: 99,
            version: 0,
            stock: STOCK,
            amount: uint160(UNIT),
            period: 0,
            recipient: payee,
            expiry: uint48(vm.getBlockTimestamp() + 1 hours),
            requestId: "r1"
        });
        _expectExecRevert(req, agentAKey, _observation(req), obsKey, StockAllowancePlans.PlanNotFound.selector);
    }

    function test_replaceAgent_rejectsZeroOrSameSigner() public {
        uint256 planId = _planO();
        vm.startPrank(ownerO);
        vm.expectRevert(StockAllowancePlans.InvalidConfig.selector);
        plans.replaceAgent(planId, address(0), 1);
        vm.expectRevert(StockAllowancePlans.SameSigner.selector);
        plans.replaceAgent(planId, agentA, 1);
        vm.stopPrank();
    }

    function test_revokedPlan_cannotBeChangedAgain() public {
        uint256 planId = _planO();
        vm.startPrank(ownerO);
        plans.revokePlan(planId);
        vm.expectRevert(StockAllowancePlans.PlanIsRevoked.selector);
        plans.replaceAgent(planId, agentB, 2);
        vm.expectRevert(StockAllowancePlans.PlanIsRevoked.selector);
        plans.revokePlan(planId);
        vm.stopPrank();
    }

    function test_zeroAmountRejected() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, 0, "r1");
        _expectExecRevert(req, agentAKey, _observation(req), obsKey, StockAllowancePlans.ZeroAmount.selector);
    }

    function test_createPlan_rejectsAlreadyEndedPermission() public {
        ISpendPermissionManager.SpendPermission memory sp = _permission(ownerO, uint160(20 * UNIT), 6);
        vm.warp(sp.end);
        _expectCreateRevert(sp, StockAllowancePlans.InvalidPermission.selector);
    }

    function test_B06_planCreatedMidPeriod_usesPermissionAnchor() public {
        vm.warp(T0 + 3 days);
        uint256 planId = _planO(); // permission start is T0, three days in the past
        assertEq(plans.currentPeriod(planId), 0);
        _exec(agentAKey, _request(planId, uint160(20 * UNIT), "r1"));
        vm.warp(T0 + WEEK); // rollover at anchor + 1 week, not creation + 1 week
        assertEq(plans.remaining(planId), 20 * UNIT);
    }

    function test_B07_signatureForAnotherChainFails() public {
        uint256 planId = _planO();
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r1");
        StockAllowancePlans.Observation memory obs = _observation(req);
        uint256 originalChain = 31337; // literal: via_ir may re-read block.chainid after vm.chainId
        vm.chainId(8453);
        bytes memory agentSig = _sign(agentAKey, plans.hashRequest(req));
        vm.chainId(originalChain);
        bytes memory obsSig = _sign(obsKey, plans.hashObservation(obs));
        vm.expectRevert(StockAllowancePlans.BadAgentSignature.selector);
        plans.execute(req, agentSig, obs, obsSig);
    }

    function test_beforeAnchor_readsAsPeriodZeroWithNothingRemaining() public {
        uint256 planId = _planO();
        vm.warp(T0 - 1);
        assertEq(plans.currentPeriod(planId), 0);
        assertEq(plans.remaining(planId), 0);
    }

    function test_smartContractAgent_erc1271() public {
        Mock1271Agent contractAgent = new Mock1271Agent(agentB);
        uint256 planId = _createPlan(ownerO, address(contractAgent), uint160(20 * UNIT));
        // The operator key signs on behalf of the contract agent.
        _exec(agentBKey, _request(planId, uint160(5 * UNIT), "r1"));
        assertEq(plans.remaining(planId), 15 * UNIT);
        // Any other key is refused through the same ERC-1271 path.
        StockAllowancePlans.SpendRequest memory req = _request(planId, uint160(UNIT), "r2");
        _expectExecRevert(req, agentAKey, _observation(req), obsKey, StockAllowancePlans.BadAgentSignature.selector);
    }

    function _expectCreateRevert(ISpendPermissionManager.SpendPermission memory sp, bytes4 selector) internal {
        vm.startPrank(ownerO);
        manager.approve(sp);
        vm.expectRevert(selector);
        plans.createPlan(sp, agentA, payee, STOCK);
        vm.stopPrank();
    }
}
