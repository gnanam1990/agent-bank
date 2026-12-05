import { useCallback, useState } from "react";
import { useAnnounce } from "../components/StatusRegion";
import { describeError } from "../lib/errors";

export interface ActionRunner {
  readonly isBusy: boolean;
  /** Run an async task, announcing progress, success and any error in the live region. */
  readonly run: <T>(progress: string, task: () => Promise<T>, success?: (result: T) => string) => Promise<T | undefined>;
}

export function useAction(): ActionRunner {
  const announce = useAnnounce();
  const [isBusy, setBusy] = useState(false);

  const run = useCallback(
    async <T,>(progress: string, task: () => Promise<T>, success?: (result: T) => string): Promise<T | undefined> => {
      setBusy(true);
      announce(progress, "info");
      try {
        const result = await task();
        if (success) announce(success(result), "success");
        return result;
      } catch (err) {
        announce(describeError(err), "error");
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [announce],
  );

  return { isBusy, run };
}
