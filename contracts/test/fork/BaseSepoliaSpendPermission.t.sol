// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {StockAllowancePlans} from "../../src/StockAllowancePlans.sol";
import {ISpendPermissionManager} from "../../src/interfaces/ISpendPermissionManager.sol";
import {BaseSepolia} from "../../src/BaseSepolia.sol";

interface ICoinbaseSmartWalletFactory {
    function createAccount(bytes[] calldata owners, uint256 nonce) external payable returns (address account);
}

interface ICoinbaseSmartWallet {
    function execute(address target, uint256 value, bytes calldata data) external payable;
}

/// @notice Slice 1 spike: the real Base Sepolia SpendPermissionManager, a real Coinbase Smart Wallet and
///         real test USDC, on a local fork. Skipped unless BASE_SEPOLIA_RPC_URL is set.
contract BaseSepoliaSpendPermissionForkTest is Test {
    uint256 internal constant UNIT = 1e6;
    address internal constant STOCK = address(0x7E57A); // placeholder stock reference

    ISpendPermissionManager internal manager = ISpendPermissionManager(BaseSepolia.SPEND_PERMISSION_MANAGER);
    IERC20 internal usdc = IERC20(BaseSepolia.USDC);

    StockAllowancePlans internal plans;
    ICoinbaseSmartWallet internal wallet;
    address internal walletOwner = makeAddr("walletOwner");
    address internal payee = makeAddr("payee");
    uint256 internal agentAKey = uint256(keccak256("agent-bank.fork.agentA"));
    uint256 internal agentBKey = uint256(keccak256("agent-bank.fork.agentB"));
    uint256 internal obsKey = uint256(keccak256("agent-bank.fork.observer"));
    function setUp() public {
        string memory rpc = vm.envOr("BASE_SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true); // report as skipped, not as a silent pass
            return;
        }
        vm.createSelectFork(rpc);

        bytes[] memory owners = new bytes[](2);
        owners[0] = abi.encode(walletOwner);
        owners[1] = abi.encode(address(manager)); // the manager must be a wallet owner to pull funds
        wallet = ICoinbaseSmartWallet(
            ICoinbaseSmartWalletFactory(BaseSepolia.SMART_WALLET_FACTORY).createAccount(owners, uint256(uint160(walletOwner)))
        );
        deal(address(usdc), address(wallet), 100 * UNIT);

        plans = new StockAllowancePlans(manager, address(usdc), vm.addr(obsKey), 1 days);
    }

    function _walletCall(address target, bytes memory data) internal {
        vm.prank(walletOwner);
        wallet.execute(target, 0, data);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _spend(uint256 agentKey, uint256 planId, uint160 amount, bytes32 requestId) internal {
        uint256 nowTs = vm.getBlockTimestamp();
        StockAllowancePlans.SpendRequest memory req = StockAllowancePlans.SpendRequest({
            planId: planId,
            version: plans.getPlan(planId).version,
            stock: STOCK,
            amount: amount,
            period: plans.currentPeriod(planId),
            recipient: payee,
            expiry: uint48(nowTs + 1 hours),
            requestId: requestId
        });
        StockAllowancePlans.Observation memory obs = StockAllowancePlans.Observation({
            planId: planId,
            requestId: requestId,
            version: req.version,
            asset: STOCK,
            sourceChainId: 8453,
            feed: address(0xFEED),
            roundId: 1,
            price: 405_884e15,
            priceDecimals: 18,
            sourceTimestamp: uint48(nowTs - 60),
            expiry: uint48(nowTs + 5 minutes)
        });
        plans.execute(req, _sign(agentKey, plans.hashRequest(req)), obs, _sign(obsKey, plans.hashObservation(obs)));
    }

    function _permissionFrom(uint48 start, uint256 salt)
        internal
        view
        returns (ISpendPermissionManager.SpendPermission memory)
    {
        return ISpendPermissionManager.SpendPermission({
            account: address(wallet),
            spender: address(plans),
            token: address(usdc),
            allowance: uint160(20 * UNIT),
            period: 604800,
            start: start,
            end: start + 52 weeks,
            salt: salt,
            extraData: ""
        });
    }

    /// Owner, through the smart wallet: approve the permission, then bind it to a plan.
    function _approveAndCreate(ISpendPermissionManager.SpendPermission memory sp) internal returns (uint256) {
        _walletCall(address(manager), abi.encodeCall(ISpendPermissionManager.approve, (sp)));
        assertTrue(manager.isValid(sp), "permission approved on the real manager");
        _walletCall(address(plans), abi.encodeCall(StockAllowancePlans.createPlan, (sp, vm.addr(agentAKey), payee, STOCK)));
        return plans.planCount();
    }

    function test_fork_realManager_handoverKeepsRemainingAllowance() public {
        ISpendPermissionManager.SpendPermission memory sp = _permissionFrom(uint48(vm.getBlockTimestamp()), 1);
        uint256 planId = _approveAndCreate(sp);

        _spend(agentAKey, planId, uint160(12 * UNIT), "a-12");
        assertEq(usdc.balanceOf(payee), 12 * UNIT);
        assertEq(usdc.balanceOf(address(wallet)), 88 * UNIT);
        assertEq(manager.getCurrentPeriod(sp).spend, 12 * UNIT, "manager and plan agree on consumption");

        _walletCall(address(plans), abi.encodeCall(StockAllowancePlans.replaceAgent, (planId, vm.addr(agentBKey), 1)));
        assertEq(plans.remaining(planId), 8 * UNIT);

        vm.expectRevert(abi.encodeWithSelector(StockAllowancePlans.CapExceeded.selector, 10 * UNIT, 8 * UNIT));
        this.spendExternal(agentBKey, planId, uint160(10 * UNIT), "b-10");

        _spend(agentBKey, planId, uint160(8 * UNIT), "b-8");
        assertEq(usdc.balanceOf(payee), 20 * UNIT);
        assertEq(plans.remaining(planId), 0);

        _walletCall(address(plans), abi.encodeCall(StockAllowancePlans.revokePlan, (planId)));
        assertFalse(manager.isValid(sp), "plan revoke also revokes the wallet permission");
    }

    function test_fork_realManager_midWeekStartAgreesOnRollover() public {
        uint48 nowTs = uint48(vm.getBlockTimestamp());
        ISpendPermissionManager.SpendPermission memory sp = _permissionFrom(nowTs - 3 days, 2);
        uint256 planId = _approveAndCreate(sp);

        _spend(agentAKey, planId, uint160(20 * UNIT), "wk0");
        assertEq(manager.getCurrentPeriod(sp).spend, 20 * UNIT);
        assertEq(plans.remaining(planId), 0);

        vm.warp(nowTs - 3 days + 1 weeks); // the anchor's rollover, four days after creation
        assertEq(manager.getCurrentPeriod(sp).spend, 0, "manager rolled over");
        assertEq(plans.remaining(planId), 20 * UNIT, "plan rolled over at the same instant");
        _spend(agentAKey, planId, uint160(20 * UNIT), "wk1");
        assertEq(usdc.balanceOf(payee), 40 * UNIT);
    }

    function spendExternal(uint256 agentKey, uint256 planId, uint160 amount, bytes32 requestId) external {
        _spend(agentKey, planId, amount, requestId);
    }
}
