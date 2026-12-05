import { z } from "zod";

// The owner session lives in sessionStorage (cleared with the tab), never localStorage.

export const SESSION_KEY = "agent-bank.session.v1";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const sessionSchema = z.object({
  token: z.string().min(1),
  owner: address,
  eoa: address,
  expiresAt: z.number().int(),
});
export type Session = z.infer<typeof sessionSchema>;

export interface SessionStore {
  load(nowSec: number): Session | null;
  save(session: Session): void;
  clear(): void;
}

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createSessionStore(storage: KeyValueStorage): SessionStore {
  const clear = (): void => {
    try {
      storage.removeItem(SESSION_KEY);
    } catch {
      // Storage can be unavailable (privacy mode); there is nothing left to clear then.
    }
  };

  const load = (now: number): Session | null => {
    let raw: string | null;
    try {
      raw = storage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
    if (raw === null) return null;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      clear();
      return null;
    }
    const parsed = sessionSchema.safeParse(json);
    if (!parsed.success || parsed.data.expiresAt <= now) {
      clear();
      return null;
    }
    return parsed.data;
  };

  const save = (session: Session): void => {
    const valid = sessionSchema.parse(session);
    try {
      storage.setItem(SESSION_KEY, JSON.stringify(valid));
    } catch {
      throw new Error("This browser blocked session storage, so the sign-in cannot be kept for this tab.");
    }
  };

  return { load, save, clear };
}
