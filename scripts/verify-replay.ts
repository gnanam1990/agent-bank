// Read-only audit of the four historical checkpoints used by the public replay.
import assert from "node:assert/strict";
import { createPublicClient, decodeFunctionData, http, parseEventLogs, parseUnits, isAddressEqual } from "viem";
import { baseSepolia } from "viem/chains";
import { PLANS_ABI as abi } from "../services/bank/src/chain/abi.js";
import { builderCodeSuffix } from "../services/bank/src/chain/viemChain.js";
import { Attribution } from "ox/erc8021";
import proof from "../apps/web/src/replay/plan.json" with { type: "json" };

const client = createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC_URL) });
const address = proof.address as `0x${string}`;
// Pin this historical deployment independently of the current bank configuration.
assert.equal(address, "0xffe55606a9e426371d98f8af88c199ea984907ec");
assert.equal(await client.getChainId(), 84532);
let signer = "";
let total = 0n;
for (const [i, entry] of proof.receipts.entries()) {
  const hash = entry.hash as `0x${string}`;
  const receipt = await client.getTransactionReceipt({ hash });
  assert.equal(receipt.status, "success");
  assert.equal(receipt.blockNumber, BigInt(entry.block));
  const logs = parseEventLogs({ abi, logs: receipt.logs.filter(l => isAddressEqual(address, l.address)) });
  assert.equal(logs.length, 1);
  const event = logs[0]!;
  assert.equal(event.eventName, entry.event);
  assert.ok("planId" in event.args);
  assert.equal(event.args.planId, 2n);
  if (event.eventName === "PlanCreated") {
    assert.equal(event.args.weeklyCap, 20_000_000n);
    assert.equal(event.args.stock, proof.stock);
    signer = event.args.signer;
  } else if (event.eventName === "AgentReplaced") {
    assert.equal(event.args.oldSigner, signer);
    assert.notEqual(event.args.newSigner, signer);
    assert.equal(event.args.version, 2);
    signer = event.args.newSigner;
  } else {
    assert.equal(event.eventName, "Spent");
    const a = event.args;
    assert.equal(a.signer, signer);
    assert.equal(a.version, i === 1 ? 1 : 2);
    assert.equal(a.period, 0n);
    assert.equal(a.amount, i === 1 ? 12_000_000n : 8_000_000n);
    assert.equal(a.price, parseUnits(proof.nav, 8));
    assert.equal(a.roundId, BigInt(proof.round));
    assert.equal(a.stock, proof.stock);
    const tx = await client.getTransaction({ hash });
    const call = decodeFunctionData({ abi, data: tx.input });
    assert.equal(call.functionName, "execute");
    const obs = call.args[2];
    assert.equal(obs.sourceChainId, 8453n);
    assert.equal(obs.feed, proof.feed);
    assert.equal(obs.priceDecimals, 8);
    // Simulate only. The original spends predate the project's Builder Code.
    assert.ok(tx.to && isAddressEqual(tx.to, address));
    const code = "bc_kuedkyk6";
    const data = `${tx.input}${builderCodeSuffix(code)!.slice(2)}` as const;
    assert.deepEqual(Attribution.fromData(data)?.codes, [code]);
    await client.call({ to: address, data, blockNumber: receipt.blockNumber - 1n });
    console.log("Historical eth_call succeeded with", code, "(simulation only)");
    total += a.amount;
  }
  const left = await client.readContract({ address, abi, functionName: "remaining", args: [2n], blockNumber: receipt.blockNumber });
  assert.equal(left, BigInt(entry.left) * 1_000_000n);
  assert.equal(left + total, 20_000_000n);
  console.log(entry.block, entry.event, entry.left, "test USDC remaining", hash);
}
assert.equal(total, 20_000_000n);
