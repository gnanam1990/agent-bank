import { expect, it } from "vitest";
import { builderCodeSuffix } from "../src/chain/viemChain.js";
import { Attribution } from "ox/erc8021";

it("matches the Agent Bank suffix issued by Base Dashboard and decodes it from calldata", () => {
  const suffix = builderCodeSuffix("bc_kuedkyk6");
  expect(suffix).toBe("0x62635f6b7565646b796b360b0080218021802180218021802180218021");
  expect(Attribution.fromData("0x12345678" + suffix!.slice(2) as `0x${string}`)?.codes).toEqual(["bc_kuedkyk6"]);
  expect(builderCodeSuffix(undefined)).toBeUndefined();
});
