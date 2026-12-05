import type { Statement } from "@agent-bank/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BankApi } from "../lib/api";
import { EXPECT_CHANGE_MS, POLL_FAST_MS, POLL_IDLE_MS } from "../lib/config";
import { describeError } from "../lib/errors";
import { nowSec } from "../lib/format";
import { hasPendingWork } from "../lib/timeline";

export interface StatementState {
  readonly statement: Statement | null;
  readonly error: string | null;
  /** Unix seconds of the last successful read. */
  readonly updatedAt: number | null;
  readonly isFast: boolean;
  readonly refresh: () => void;
  /** Call after sending a transaction: polls fast until the indexer has had time to see it. */
  readonly expectChange: () => void;
}

/** Polls GET /v1/statement: every ~4 s while anything is pending, otherwise every 15 s. */
export function useStatement(api: Pick<BankApi, "statement">): StatementState {
  const [statement, setStatement] = useState<Statement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [isFast, setFast] = useState(false);
  const [generation, setGeneration] = useState(0);
  const expectUntil = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (): Promise<void> => {
      let latest: Statement | null = null;
      try {
        latest = await api.statement();
        if (cancelled) return;
        setStatement(latest);
        setError(null);
        setUpdatedAt(nowSec());
      } catch (err) {
        if (cancelled) return;
        setError(describeError(err));
      }
      const fast = Date.now() < expectUntil.current || (latest !== null && hasPendingWork(latest));
      setFast(fast);
      timer = setTimeout(() => void load(), fast ? POLL_FAST_MS : POLL_IDLE_MS);
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, generation]);

  const refresh = useCallback(() => setGeneration((g) => g + 1), []);
  const expectChange = useCallback(() => {
    expectUntil.current = Date.now() + EXPECT_CHANGE_MS;
    setGeneration((g) => g + 1);
  }, []);

  return { statement, error, updatedAt, isFast, refresh, expectChange };
}
