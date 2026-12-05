// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {ISpendPermissionManager} from "../../src/interfaces/ISpendPermissionManager.sol";

/// @notice Local stand-in for Coinbase's SpendPermissionManager.
/// @dev Reproduces the approve / revoke / period / allowance rules of the pinned source. The one
///      difference: the real manager pulls ERC-20s through the smart wallet's `execute`; this mock uses
///      `transferFrom`, so a plain EOA account must approve this contract. A Base Sepolia fork test
///      covers the real manager and smart wallet.
contract MockSpendPermissionManager is ISpendPermissionManager {
    mapping(bytes32 => bool) internal _approved;
    mapping(bytes32 => bool) internal _revoked;
    mapping(bytes32 => PeriodSpend) internal _lastUpdated;

    error InvalidSender(address sender, address expected);
    error UnauthorizedSpendPermission();
    error ExceededSpendPermission(uint256 value, uint256 allowance);
    error ZeroValue();

    function approve(SpendPermission calldata sp) external returns (bool) {
        if (msg.sender != sp.account) revert InvalidSender(msg.sender, sp.account);
        bytes32 h = getHash(sp);
        if (_revoked[h]) return false;
        _approved[h] = true;
        return true;
    }

    function revoke(SpendPermission calldata sp) external {
        if (msg.sender != sp.account) revert InvalidSender(msg.sender, sp.account);
        _revoked[getHash(sp)] = true;
    }

    function revokeAsSpender(SpendPermission calldata sp) external {
        if (msg.sender != sp.spender) revert InvalidSender(msg.sender, sp.spender);
        _revoked[getHash(sp)] = true;
    }

    function spend(SpendPermission memory sp, uint160 value) external {
        if (msg.sender != sp.spender) revert InvalidSender(msg.sender, sp.spender);
        if (value == 0) revert ZeroValue();
        if (!isValid(sp)) revert UnauthorizedSpendPermission();
        PeriodSpend memory current = getCurrentPeriod(sp);
        uint256 total = uint256(current.spend) + value;
        if (total > sp.allowance) revert ExceededSpendPermission(total, sp.allowance);
        current.spend = uint160(total);
        _lastUpdated[getHash(sp)] = current;
        bool ok = IERC20(sp.token).transferFrom(sp.account, sp.spender, value);
        require(ok, "transferFrom failed");
    }

    function isValid(SpendPermission memory sp) public view returns (bool) {
        bytes32 h = getHash(sp);
        return _approved[h] && !_revoked[h];
    }

    function getHash(SpendPermission memory sp) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), sp));
    }

    function getCurrentPeriod(SpendPermission memory sp) public view returns (PeriodSpend memory) {
        uint48 nowTs = uint48(block.timestamp);
        if (nowTs < sp.start || nowTs >= sp.end) revert UnauthorizedSpendPermission();
        PeriodSpend memory last = _lastUpdated[getHash(sp)];
        if (last.start <= nowTs && nowTs < last.end) return last;
        uint48 start = nowTs - ((nowTs - sp.start) % sp.period);
        uint48 end = start + sp.period > sp.end ? sp.end : start + sp.period;
        return PeriodSpend(start, end, 0);
    }
}
