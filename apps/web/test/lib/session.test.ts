import { describe, expect, it } from "vitest";
import { createSessionStore, SESSION_KEY, type Session } from "../../src/lib/session";
import { EOA, OWNER } from "../fixtures";

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

const session: Session = { token: "abs_token", owner: OWNER, eoa: EOA, expiresAt: 2_000 };

describe("session store", () => {
  it("saves and loads a valid session", () => {
    const storage = new MemoryStorage();
    const store = createSessionStore(storage);
    store.save(session);
    expect(storage.items.has(SESSION_KEY)).toBe(true);
    expect(store.load(1_000)).toEqual(session);
  });

  it("returns null and clears an expired session", () => {
    const storage = new MemoryStorage();
    const store = createSessionStore(storage);
    store.save(session);
    expect(store.load(2_000)).toBeNull();
    expect(storage.items.has(SESSION_KEY)).toBe(false);
  });

  it("clears corrupt or mis-shaped entries", () => {
    const storage = new MemoryStorage();
    const store = createSessionStore(storage);
    storage.setItem(SESSION_KEY, "{not json");
    expect(store.load(1)).toBeNull();
    expect(storage.items.has(SESSION_KEY)).toBe(false);
    storage.setItem(SESSION_KEY, JSON.stringify({ token: "", owner: "nope" }));
    expect(store.load(1)).toBeNull();
    expect(storage.items.has(SESSION_KEY)).toBe(false);
  });

  it("returns null when nothing is stored or storage throws", () => {
    expect(createSessionStore(new MemoryStorage()).load(1)).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const store = createSessionStore(broken);
    expect(store.load(1)).toBeNull();
    expect(() => store.clear()).not.toThrow();
    expect(() => store.save(session)).toThrow(/blocked session storage/);
  });

  it("refuses to save an invalid session", () => {
    const store = createSessionStore(new MemoryStorage());
    expect(() => store.save({ ...session, owner: "0x123" })).toThrow();
  });

  it("clear removes the session", () => {
    const storage = new MemoryStorage();
    const store = createSessionStore(storage);
    store.save(session);
    store.clear();
    expect(store.load(1)).toBeNull();
  });
});
