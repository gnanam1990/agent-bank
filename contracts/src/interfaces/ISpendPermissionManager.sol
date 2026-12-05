// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Subset of Coinbase's SpendPermissionManager used by Agent Bank.
/// @dev Mirrors coinbase/spend-permissions@e0004e63edc4e17de7aa978293800ac7a16892e5 src/SpendPermissionManager.sol.
interface ISpendPermissionManager {
    struct SpendPermission {
        address account;
        address spender;
        address token;
        uint160 allowance;
        uint48 period;
        uint48 start;
        uint48 end;
        uint256 salt;
        bytes extraData;
    }

    struct PeriodSpend {
        uint48 start;
        uint48 end;
        uint160 spend;
    }

    function approve(SpendPermission calldata spendPermission) external returns (bool);

    function revoke(SpendPermission calldata spendPermission) external;

    function revokeAsSpender(SpendPermission calldata spendPermission) external;

    function spend(SpendPermission memory spendPermission, uint160 value) external;

    function isValid(SpendPermission memory spendPermission) external view returns (bool);

    function getHash(SpendPermission memory spendPermission) external view returns (bytes32);

    function getCurrentPeriod(SpendPermission memory spendPermission) external view returns (PeriodSpend memory);
}
