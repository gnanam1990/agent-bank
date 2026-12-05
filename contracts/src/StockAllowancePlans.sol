// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EIP712} from "openzeppelin-contracts/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "openzeppelin-contracts/contracts/utils/cryptography/SignatureChecker.sol";
import {ECDSA} from "openzeppelin-contracts/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "openzeppelin-contracts/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol";
import {ISpendPermissionManager} from "./interfaces/ISpendPermissionManager.sol";

/// @title Agent Bank Stock Allowance plans
/// @notice An owner's smart wallet grants this contract one weekly spend permission. The owner assigns a
///         replaceable agent signer. Replacing the agent bumps the plan version but keeps the period's
///         consumption, so the successor inherits exactly the unspent allowance.
/// @dev Each debit needs (1) an EIP-712 request signed by the current agent for the current version and
///      period, and (2) a short-lived market observation signed by the demo observation signer. The
///      observation signer is a trusted demo component: it can block debits but cannot move funds alone.
contract StockAllowancePlans is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint48 public constant PERIOD = 604800; // one week, half-open [anchor + k*PERIOD, anchor + (k+1)*PERIOD)

    bytes32 public constant SPEND_REQUEST_TYPEHASH = keccak256(
        "SpendRequest(uint256 planId,uint32 version,address stock,uint160 amount,uint64 period,address recipient,uint48 expiry,bytes32 requestId)"
    );
    bytes32 public constant OBSERVATION_TYPEHASH = keccak256(
        "Observation(uint256 planId,bytes32 requestId,uint32 version,address asset,uint256 sourceChainId,address feed,uint80 roundId,int256 price,uint8 priceDecimals,uint48 sourceTimestamp,uint48 expiry)"
    );

    struct Plan {
        address owner; // smart wallet that granted the spend permission
        address signer; // currently authorized agent
        uint32 version; // bumps on every agent change or revocation
        bool revoked;
        address payee; // fixed demo recipient
        address stock; // permitted stock reference (Base Mainnet token address)
        uint160 weeklyCap;
        uint48 anchor; // immutable UTC period anchor (= permission start)
        uint48 expiry; // permission end, exclusive
        bytes32 permissionHash;
    }

    struct SpendRequest {
        uint256 planId;
        uint32 version;
        address stock;
        uint160 amount;
        uint64 period;
        address recipient;
        uint48 expiry;
        bytes32 requestId;
    }

    struct Observation {
        uint256 planId;
        bytes32 requestId;
        uint32 version;
        address asset;
        uint256 sourceChainId;
        address feed;
        uint80 roundId;
        int256 price;
        uint8 priceDecimals;
        uint48 sourceTimestamp;
        uint48 expiry;
    }

    ISpendPermissionManager public immutable MANAGER;
    address public immutable TOKEN;
    address public immutable OBSERVATION_SIGNER;
    uint48 public immutable MAX_OBSERVATION_AGE;

    uint256 public planCount;
    mapping(uint256 planId => Plan) internal _plans;
    mapping(uint256 planId => ISpendPermissionManager.SpendPermission) internal _permissions;
    mapping(bytes32 permissionHash => bool) public permissionBound;
    mapping(uint256 planId => mapping(uint64 period => uint160)) public spentInPeriod;
    mapping(uint256 planId => mapping(bytes32 requestId => bool)) public requestUsed;

    event PlanCreated(
        uint256 indexed planId,
        address indexed owner,
        address indexed signer,
        address payee,
        address stock,
        uint160 weeklyCap,
        uint48 anchor,
        uint48 expiry,
        bytes32 permissionHash
    );
    event AgentReplaced(uint256 indexed planId, address indexed oldSigner, address indexed newSigner, uint32 version);
    event PlanRevoked(uint256 indexed planId, address indexed lastSigner, uint32 version);
    event Spent(
        uint256 indexed planId,
        bytes32 indexed requestId,
        address indexed signer,
        uint32 version,
        uint64 period,
        uint160 amount,
        address recipient,
        address stock,
        uint80 roundId,
        int256 price
    );

    error InvalidConfig();
    error InvalidPermission();
    error SenderNotAccount();
    error PermissionNotApproved();
    error PermissionAlreadyBound();
    error PlanNotFound();
    error NotPlanOwner();
    error PlanIsRevoked();
    error SameSigner();
    error VersionMismatch(uint32 current, uint32 supplied);
    error BadAgentSignature();
    error RequestExpired();
    error BeforePlanStart();
    error PlanExpired();
    error WrongPeriod(uint64 current, uint64 supplied);
    error WrongStock();
    error WrongRecipient();
    error ZeroAmount();
    error RequestAlreadyUsed();
    error CapExceeded(uint160 requested, uint160 remaining);
    error BadObservationSignature();
    error ObservationMismatch();
    error ObservationExpired();
    error ObservationStale();
    error ObservationFromFuture();
    error NonPositivePrice();

    constructor(ISpendPermissionManager manager, address token, address observationSigner, uint48 maxObservationAge)
        EIP712("AgentBankStockAllowance", "1")
    {
        if (
            address(manager) == address(0) || token == address(0) || observationSigner == address(0)
                || maxObservationAge == 0
        ) revert InvalidConfig();
        MANAGER = manager;
        TOKEN = token;
        OBSERVATION_SIGNER = observationSigner;
        MAX_OBSERVATION_AGE = maxObservationAge;
    }

    // ------------------------------------------------------------------ owner actions

    /// @notice Bind an approved weekly spend permission to a new plan. Call from the owner's smart wallet,
    ///         typically batched right after `MANAGER.approve(permission)`.
    function createPlan(
        ISpendPermissionManager.SpendPermission calldata permission,
        address signer,
        address payee,
        address stock
    ) external returns (uint256 planId) {
        if (msg.sender != permission.account) revert SenderNotAccount();
        if (signer == address(0) || payee == address(0) || stock == address(0)) revert InvalidConfig();
        if (
            permission.spender != address(this) || permission.token != TOKEN || permission.period != PERIOD
                || permission.allowance == 0 || permission.start >= permission.end || permission.end <= block.timestamp
        ) revert InvalidPermission();
        if (!MANAGER.isValid(permission)) revert PermissionNotApproved();

        bytes32 permissionHash = MANAGER.getHash(permission);
        if (permissionBound[permissionHash]) revert PermissionAlreadyBound();
        permissionBound[permissionHash] = true;

        planId = ++planCount;
        _plans[planId] = Plan({
            owner: msg.sender,
            signer: signer,
            version: 1,
            revoked: false,
            payee: payee,
            stock: stock,
            weeklyCap: permission.allowance,
            anchor: permission.start,
            expiry: permission.end,
            permissionHash: permissionHash
        });
        _permissions[planId] = permission;

        emit PlanCreated(
            planId,
            msg.sender,
            signer,
            payee,
            stock,
            permission.allowance,
            permission.start,
            permission.end,
            permissionHash
        );
    }

    /// @notice Hand the plan to a new agent. Period consumption is untouched; requests signed under the
    ///         previous version stop being valid.
    function replaceAgent(uint256 planId, address newSigner, uint32 expectedVersion) external {
        Plan storage p = _ownedActivePlan(planId);
        if (p.version != expectedVersion) revert VersionMismatch(p.version, expectedVersion);
        if (newSigner == address(0)) revert InvalidConfig();
        if (newSigner == p.signer) revert SameSigner();

        address oldSigner = p.signer;
        p.signer = newSigner;
        uint32 version = ++p.version;
        emit AgentReplaced(planId, oldSigner, newSigner, version);
    }

    /// @notice Stop the plan and revoke the underlying wallet permission.
    function revokePlan(uint256 planId) external {
        Plan storage p = _ownedActivePlan(planId);
        p.revoked = true;
        uint32 version = ++p.version;
        MANAGER.revokeAsSpender(_permissions[planId]);
        emit PlanRevoked(planId, p.signer, version);
    }

    // ------------------------------------------------------------------ agent execution

    /// @notice Debit `req.amount` from the owner's wallet to the plan payee. Anyone may relay; authority
    ///         comes from the agent signature and the observation signature.
    function execute(
        SpendRequest calldata req,
        bytes calldata agentSignature,
        Observation calldata obs,
        bytes calldata observationSignature
    ) external nonReentrant {
        Plan storage p = _plans[req.planId];
        uint64 period = _checkRequest(p, req, agentSignature);
        _checkObservation(req, obs, observationSignature);

        uint160 spent = spentInPeriod[req.planId][period];
        uint160 left = p.weeklyCap - spent;
        if (req.amount > left) revert CapExceeded(req.amount, left);

        // Effects before interactions. Any failure below reverts all of it (B08).
        spentInPeriod[req.planId][period] = spent + req.amount;
        requestUsed[req.planId][req.requestId] = true;

        MANAGER.spend(_permissions[req.planId], req.amount);
        IERC20(TOKEN).safeTransfer(p.payee, req.amount);

        emit Spent(
            req.planId, req.requestId, p.signer, p.version, period, req.amount, p.payee, p.stock, obs.roundId, obs.price
        );
    }

    function _checkRequest(Plan storage p, SpendRequest calldata req, bytes calldata agentSignature)
        internal
        view
        returns (uint64 period)
    {
        if (p.owner == address(0)) revert PlanNotFound();
        if (p.revoked) revert PlanIsRevoked();
        if (req.version != p.version) revert VersionMismatch(p.version, req.version);
        if (!_isAgentSignature(p.signer, hashRequest(req), agentSignature)) revert BadAgentSignature();
        if (block.timestamp > req.expiry) revert RequestExpired();
        if (block.timestamp < p.anchor) revert BeforePlanStart();
        if (block.timestamp >= p.expiry) revert PlanExpired();
        period = _periodAt(p.anchor, block.timestamp);
        if (req.period != period) revert WrongPeriod(period, req.period);
        if (req.stock != p.stock) revert WrongStock();
        if (req.recipient != p.payee) revert WrongRecipient();
        if (req.amount == 0) revert ZeroAmount();
        if (requestUsed[req.planId][req.requestId]) revert RequestAlreadyUsed();
    }

    function _checkObservation(SpendRequest calldata req, Observation calldata obs, bytes calldata signature)
        internal
        view
    {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(hashObservation(obs), signature);
        if (err != ECDSA.RecoverError.NoError || recovered != OBSERVATION_SIGNER) revert BadObservationSignature();
        if (
            obs.planId != req.planId || obs.requestId != req.requestId || obs.version != req.version
                || obs.asset != req.stock
        ) revert ObservationMismatch();
        if (block.timestamp > obs.expiry) revert ObservationExpired();
        if (obs.sourceTimestamp > block.timestamp) revert ObservationFromFuture();
        if (block.timestamp - obs.sourceTimestamp > MAX_OBSERVATION_AGE) revert ObservationStale();
        if (obs.price <= 0) revert NonPositivePrice();
    }

    // ------------------------------------------------------------------ views

    function getPlan(uint256 planId) external view returns (Plan memory) {
        return _plans[planId];
    }

    function getPermission(uint256 planId) external view returns (ISpendPermissionManager.SpendPermission memory) {
        return _permissions[planId];
    }

    /// @notice Period index for the current block. Returns 0 before the anchor.
    function currentPeriod(uint256 planId) public view returns (uint64) {
        Plan storage p = _plans[planId];
        if (block.timestamp < p.anchor) return 0;
        return _periodAt(p.anchor, block.timestamp);
    }

    /// @notice Unspent plan allowance for the current period. Zero when the plan is not executable,
    ///         including after the owner revokes the permission directly at the wallet.
    /// @dev Wallet balance is not included; the dashboard shows available funds separately.
    function remaining(uint256 planId) external view returns (uint160) {
        Plan storage p = _plans[planId];
        if (p.owner == address(0) || p.revoked || block.timestamp < p.anchor || block.timestamp >= p.expiry) {
            return 0;
        }
        if (!MANAGER.isValid(_permissions[planId])) return 0;
        return p.weeklyCap - spentInPeriod[planId][_periodAt(p.anchor, block.timestamp)];
    }

    function hashRequest(SpendRequest calldata req) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    SPEND_REQUEST_TYPEHASH,
                    req.planId,
                    req.version,
                    req.stock,
                    req.amount,
                    req.period,
                    req.recipient,
                    req.expiry,
                    req.requestId
                )
            )
        );
    }

    function hashObservation(Observation calldata obs) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    OBSERVATION_TYPEHASH,
                    obs.planId,
                    obs.requestId,
                    obs.version,
                    obs.asset,
                    obs.sourceChainId,
                    obs.feed,
                    obs.roundId,
                    obs.price,
                    obs.priceDecimals,
                    obs.sourceTimestamp,
                    obs.expiry
                )
            )
        );
    }

    // ------------------------------------------------------------------ internal

    function _ownedActivePlan(uint256 planId) internal view returns (Plan storage p) {
        p = _plans[planId];
        if (p.owner == address(0)) revert PlanNotFound();
        if (msg.sender != p.owner) revert NotPlanOwner();
        if (p.revoked) revert PlanIsRevoked();
    }

    /// @dev ECDSA first, then ERC-1271. OpenZeppelin's SignatureChecker skips ECDSA for any address with code,
    ///      which would reject EIP-7702 delegated EOAs signing with their own key.
    function _isAgentSignature(address signer, bytes32 digest, bytes calldata signature) internal view returns (bool) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err == ECDSA.RecoverError.NoError && recovered == signer) return true;
        return signer.code.length != 0 && SignatureChecker.isValidERC1271SignatureNow(signer, digest, signature);
    }

    function _periodAt(uint48 anchor, uint256 timestamp) internal pure returns (uint64) {
        return uint64((timestamp - anchor) / PERIOD);
    }
}
