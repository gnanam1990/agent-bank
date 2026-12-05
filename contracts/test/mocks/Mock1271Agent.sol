// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ECDSA} from "openzeppelin-contracts/contracts/utils/cryptography/ECDSA.sol";
import {IERC1271} from "openzeppelin-contracts/contracts/interfaces/IERC1271.sol";

/// @notice A smart-contract agent that approves digests signed by its operator key (ERC-1271).
contract Mock1271Agent is IERC1271 {
    address public immutable OPERATOR;

    constructor(address operator) {
        OPERATOR = operator;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, signature);
        return err == ECDSA.RecoverError.NoError && recovered == OPERATOR ? this.isValidSignature.selector : bytes4(0);
    }
}
