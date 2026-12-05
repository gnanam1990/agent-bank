import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import type { PlansChain } from "./chain/ports.js";
import type { Store } from "./db/store.js";
import { HttpError } from "./errors.js";

export type Principal =
  /** eoa is the signing key of a dashboard session; owner API keys have none. */
  | { readonly kind: "owner"; readonly owner: Address; readonly eoa?: Address }
  | { readonly kind: "agent"; readonly owner: Address; readonly agentId: string; readonly signer: Address };

export class AuthError extends HttpError {}

export interface AuthDeps {
  readonly store: Store;
  readonly chain: Pick<PlansChain, "isWalletOwner" | "chainId">;
  readonly nowSec: () => number;
  readonly publicUrl: string;
  readonly challengeTtlSec?: number;
  readonly sessionTtlSec?: number;
}

const TOKEN_BYTES = 32;
const DEFAULT_CHALLENGE_TTL_SEC = 300;
const DEFAULT_SESSION_TTL_SEC = 12 * 3600;

/** Tokens are shown once and stored only as SHA-256 hashes. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function newToken(prefix: string): string {
  return `${prefix}_${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

function parseAddress(value: string, field: string): Address {
  if (!isAddress(value, { strict: false })) throw new AuthError(400, "invalid_address", `${field} must be an address`);
  return getAddress(value);
}

/**
 * Owner sign-in: the owner's EOA signs a one-time challenge naming the smart wallet; the bank then checks on
 * chain that the EOA is an owner of that wallet. API keys cover scripts and agents.
 */
export class Auth {
  constructor(private readonly deps: AuthDeps) {}

  issueApiKey(input: { kind: "owner" | "agent"; owner: Address; agentId?: string; label: string }): { id: string; token: string } {
    const token = newToken(input.kind === "agent" ? "abk_agent" : "abk_owner");
    const id = `key_${randomUUID()}`;
    this.deps.store.insertApiKey({
      id,
      token_hash: hashToken(token),
      kind: input.kind,
      owner: getAddress(input.owner),
      agent_id: input.agentId ?? null,
      label: input.label,
      created_at: this.deps.nowSec(),
      revoked_at: null,
    });
    return { id, token };
  }

  /** Resolve an Authorization header to a principal; undefined when absent, unknown, expired or revoked. */
  authenticate(header: string | undefined): Principal | undefined {
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) return undefined;
    const tokenHash = hashToken(match[1]);
    const { store } = this.deps;
    const key = store.findApiKey(tokenHash);
    if (key && key.revoked_at === null) {
      if (key.kind === "owner") return { kind: "owner", owner: getAddress(key.owner) };
      const agent = key.agent_id ? store.findAgentById(key.agent_id) : undefined;
      if (!agent) return undefined;
      return { kind: "agent", owner: getAddress(key.owner), agentId: agent.id, signer: getAddress(agent.signer) };
    }
    const session = store.findSession(tokenHash, this.deps.nowSec());
    return session ? { kind: "owner", owner: getAddress(session.owner), eoa: getAddress(session.eoa) } : undefined;
  }

  challenge(accountInput: string, eoaInput: string): { nonce: string; message: string; expiresAt: number } {
    const account = parseAddress(accountInput, "account");
    const eoa = parseAddress(eoaInput, "eoa");
    const nonce = randomBytes(16).toString("hex");
    const expiresAt = this.deps.nowSec() + (this.deps.challengeTtlSec ?? DEFAULT_CHALLENGE_TTL_SEC);
    const message = [
      "Agent Bank owner sign-in",
      `Smart wallet: ${account}`,
      `Signing key: ${eoa}`,
      `Chain ID: ${this.deps.chain.chainId}`,
      `URI: ${this.deps.publicUrl}`,
      `Nonce: ${nonce}`,
      `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
    ].join("\n");
    this.deps.store.insertChallenge({ nonce, account, eoa, message, expires_at: expiresAt });
    return { nonce, message, expiresAt };
  }

  async verify(nonce: string, signature: Hex): Promise<{ token: string; owner: Address; expiresAt: number }> {
    const { store, chain } = this.deps;
    const now = this.deps.nowSec();
    const challenge = store.consumeChallenge(nonce, now);
    if (!challenge) throw new AuthError(401, "challenge_invalid", "The sign-in challenge is unknown, used or expired.");
    const eoa = getAddress(challenge.eoa);
    const owner = getAddress(challenge.account);
    let valid = false;
    try {
      valid = await verifyMessage({ address: eoa, message: challenge.message, signature });
    } catch {
      valid = false;
    }
    if (!valid) throw new AuthError(401, "bad_signature", "The signature does not match the signing key.");
    if (!(await chain.isWalletOwner(owner, eoa))) {
      throw new AuthError(403, "not_wallet_owner", "This key is not an owner of that smart wallet.");
    }
    const token = newToken("abs");
    const expiresAt = now + (this.deps.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC);
    store.insertSession({ token_hash: hashToken(token), owner, eoa, created_at: now, expires_at: expiresAt });
    return { token, owner, expiresAt };
  }
}
