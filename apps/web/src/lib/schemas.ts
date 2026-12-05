import {
  pendingActionSchema,
  planViewSchema,
  preparedCallSchema,
  receiptViewSchema,
  webhookEventSchema,
} from "@agent-bank/sdk";
import { z } from "zod";

// Response shapes of bank routes that the SDK contract does not name (see services/bank/src/api.ts).

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const challengeResponseSchema = z.object({ nonce: z.string(), message: z.string(), expiresAt: z.number().int() });
export type ChallengeResponse = z.infer<typeof challengeResponseSchema>;

export const verifyResponseSchema = z.object({ token: z.string().min(1), owner: address, expiresAt: z.number().int() });
export type VerifyResponse = z.infer<typeof verifyResponseSchema>;

export const meResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("owner"), owner: address, eoa: address.nullable() }),
  z.object({ kind: z.literal("agent"), owner: address, agentId: z.string(), signer: address }),
]);
export type MeResponse = z.infer<typeof meResponseSchema>;

export const walletPrepareSchema = z.object({ wallet: address, deployed: z.boolean(), call: preparedCallSchema });
export type WalletPrepare = z.infer<typeof walletPrepareSchema>;

export const agentSchema = z.object({
  id: z.string(),
  handle: z.string(),
  displayName: z.string(),
  signer: address,
  photoUrl: z.string().nullable(),
  createdAt: z.number().int(),
});
export type Agent = z.infer<typeof agentSchema>;

export const registeredAgentSchema = z.object({ agent: agentSchema, apiKey: z.string().min(1), apiKeyId: z.string() });
export type RegisteredAgent = z.infer<typeof registeredAgentSchema>;

export const agentsResponseSchema = z.object({ agents: z.array(agentSchema) });
export const plansResponseSchema = z.object({ plans: z.array(planViewSchema) });
export const receiptsResponseSchema = z.object({ receipts: z.array(receiptViewSchema) });

export const planPrepareSchema = z.object({
  call: preparedCallSchema,
  permission: z.record(z.string(), z.union([z.string(), z.number()])),
});
export type PlanPrepare = z.infer<typeof planPrepareSchema>;

export { pendingActionSchema };

export const webhookEndpointSchema = z.object({
  id: z.string(),
  url: z.string(),
  kid: z.string(),
  previousKid: z.string().nullable(),
  createdAt: z.number().int(),
});
export type WebhookEndpoint = z.infer<typeof webhookEndpointSchema>;

export const webhooksResponseSchema = z.object({ endpoints: z.array(webhookEndpointSchema) });

export const webhookCreatedSchema = z.object({
  id: z.string(),
  url: z.string(),
  kid: z.string(),
  secret: z.string().min(1),
  createdAt: z.number().int(),
});
export type WebhookCreated = z.infer<typeof webhookCreatedSchema>;

export const webhookRotatedSchema = z.object({
  id: z.string(),
  kid: z.string(),
  secret: z.string().min(1),
  previousKid: z.string().nullable(),
});
export type WebhookRotated = z.infer<typeof webhookRotatedSchema>;

export const eventsResponseSchema = z.object({ events: z.array(webhookEventSchema) });
