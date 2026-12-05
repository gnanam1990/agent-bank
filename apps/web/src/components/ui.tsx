import type { ReactNode } from "react";
import { formatTestUsdc, shortAddress } from "../lib/format";
import type { Chip as ChipModel } from "../lib/timeline";

export function Chip({ chip }: { readonly chip: ChipModel }) {
  return <span className={`chip chip-${chip.tone}`}>{chip.label}</span>;
}

/** Only http(s) URLs become links; anything else renders as plain text. */
export function safeHref(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

type ExplorerLinkProps = {
  readonly href: string;
  readonly children: ReactNode;
};

export function ExplorerLink({ href, children }: ExplorerLinkProps) {
  const safe = safeHref(href);
  if (!safe) return <span>{children}</span>;
  return (
    <a className="explorer-link" href={safe} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> (opens BaseScan in a new tab)</span>
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

export function Amount({ base, decimals }: { readonly base: string; readonly decimals?: number }) {
  return <span className="amount">{formatTestUsdc(base, decimals)}</span>;
}

export function Address({ value }: { readonly value: string }) {
  return (
    <code className="address" title={value}>
      {shortAddress(value)}
    </code>
  );
}
