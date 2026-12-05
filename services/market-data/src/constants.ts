import type { Address } from "viem";

// Base Mainnet, verified by direct reads on 2026-12-05.
export const BASE_MAINNET_CHAIN_ID = 8453;
export const BASE_SEPOLIA_CHAIN_ID = 84532;

// Onchain Oracle Registry used by the Coinbase tokenized-stock NAV feeds.
// getOracleParams(address token) returns (uint256 multiplierWad, bool paused); decoded from the
// deployed bytecode and checked against SNDKc (multiplier 8e18) and TSLAc (1e18).
export const ORACLE_REGISTRY: Address = "0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD";

// The single stock pinned for the demo. The catalog and nav-feeds APIs must agree with this pair.
export const PINNED_STOCK = {
  symbol: "TSLAc",
  token: "0xb2000000000000000000001e800a7f5189430cD0" as Address,
  feed: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4" as Address,
} as const;

export const CATALOG_URL = "https://api.coinbase.com/v1/tokenized-stocks";
export const NAV_FEEDS_URL = "https://api.coinbase.com/v1/tokenized-stocks/nav-feeds";

// EIP-712 domain of StockAllowancePlans.
export const EIP712_NAME = "AgentBankStockAllowance";
export const EIP712_VERSION = "1";

export const USDC_DECIMALS = 6;

export const AGGREGATOR_V3_ABI = [
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
] as const;

export const ORACLE_REGISTRY_ABI = [
  {
    type: "function",
    name: "getOracleParams",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [
      { name: "multiplier", type: "uint256" },
      { name: "paused", type: "bool" },
    ],
  },
] as const;
