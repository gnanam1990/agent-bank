// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Base Sepolia (chain 84532) addresses. Each was confirmed to hold deployed bytecode on 2026-12-05.
library BaseSepolia {
    uint256 internal constant CHAIN_ID = 84532;
    // coinbase/spend-permissions README at commit e0004e63
    address internal constant SPEND_PERMISSION_MANAGER = 0xf85210B21cC50302F477BA56686d2019dC9b67Ad;
    // Coinbase Smart Wallet factory (implementation 0x000100abaad02f1cfC8Bbe32bD5a564817339E72)
    address internal constant SMART_WALLET_FACTORY = 0x0BA5ED0c6AA8c49038F819E587E2633c4A9F428a;
    // Circle test USDC, 6 decimals
    address internal constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
}
