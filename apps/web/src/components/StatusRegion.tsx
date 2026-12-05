import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

const AUTO_DISMISS_MS = 6_000;

export type StatusTone = "info" | "success" | "error";
export type Announce = (text: string, tone?: StatusTone) => void;

interface StatusMessage {
  readonly id: number;
  readonly text: string;
  readonly tone: StatusTone;
}

const AnnounceContext = createContext<Announce>(() => undefined);

export function useAnnounce(): Announce {
  return useContext(AnnounceContext);
}

/** Provides announce() and renders the single polite live region that reports async progress and errors. */
export function StatusProvider({ children }: { readonly children: ReactNode }) {
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const announce = useCallback<Announce>((text, tone = "info") => {
    setMessage((previous) => ({ id: (previous?.id ?? 0) + 1, text, tone }));
  }, []);

  // Success notes fade on their own; progress stays until replaced, errors until dismissed.
  useEffect(() => {
    if (message?.tone !== "success") return undefined;
    const id = message.id;
    const timer = setTimeout(() => setMessage((current) => (current?.id === id ? null : current)), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <AnnounceContext value={announce}>
      {children}
      <div className="status-dock" role="status" aria-live="polite" aria-atomic="true">
        {message ? (
          <div key={message.id} className={`status-toast status-${message.tone}`}>
            <span className="status-dot" aria-hidden="true" />
            <span className="status-text">{message.text}</span>
            <button type="button" className="btn-ghost btn-small" onClick={() => setMessage(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
      </div>
    </AnnounceContext>
  );
}
