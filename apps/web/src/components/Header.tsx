import type { Session } from "../lib/session";
import { Address } from "./ui";

type Props = {
  readonly session?: Session | null;
  readonly onSignOut?: () => void;
};

export function Header({ session, onSignOut }: Props) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <a className="brand" href="/">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">Agent Bank</span>
          <span className="brand-sub">Stock Allowance</span>
        </a>
        <div className="header-meta">
          <span className="network-pill">
            <span className="network-dot" aria-hidden="true" />
            Base Sepolia
          </span>
          {session ? (
            <>
              <span className="header-account">
                Smart wallet <Address value={session.owner} />
              </span>
              <button type="button" className="btn-on-dark btn-small" onClick={onSignOut}>
                Sign out
              </button>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
