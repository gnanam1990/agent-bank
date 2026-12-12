import { useState, type FormEvent } from "react";
import type { Address as Hex20, Hex } from "viem";
import { useAction } from "../hooks/useAction";
import type { BankApi } from "../lib/api";
import { FAUCET_URL, txUrl } from "../lib/config";
import { shortAddress } from "../lib/format";
import type { Session } from "../lib/session";
import type { InjectedWallet } from "../lib/wallet";
import { DEMO_BEATS, type Actor, type Stage } from "../lib/mallScript";
import { StockMall } from "./StockMall";
import { Address, ExplorerLink } from "./ui";

const DEMO_STAGE: Stage = { holder: "a", revoked: false };
const DEMO_CAST: readonly Actor[] = ["a", "b"];
/** The demo plan's ledger: its agent and week are worked out from the story so far, against a 20 test USDC cap. */
const DEMO_LEDGER = {
  scouts: { a: { name: "Scout A", isAgent: false }, b: { name: "Scout B", isAgent: false } },
  storyCap: "20000000",
} as const;

type Props = {
  readonly api: Pick<BankApi, "prepareWallet" | "authChallenge" | "authVerify">;
  readonly getWallet: () => InjectedWallet;
  readonly explorerUrl: string;
  readonly onSignedIn: (session: Session) => void;
};

interface WalletTx {
  readonly hash: Hex;
  readonly status: "pending" | "success" | "reverted";
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function CreatedWalletNote({ tx, explorerUrl }: { readonly tx: WalletTx; readonly explorerUrl: string }) {
  const label = tx.status === "pending" ? "Waiting for Base Sepolia…" : tx.status === "success" ? "Smart wallet created." : "Creation reverted.";
  return (
    <div className="note">
      <p>
        {label} <ExplorerLink href={txUrl(explorerUrl, tx.hash)}>View transaction</ExplorerLink>
      </p>
      <p className="small">
        Fund the smart wallet with Base Sepolia test USDC from{" "}
        <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer">
          faucet.circle.com
        </a>{" "}
        before your agent spends.
      </p>
    </div>
  );
}

export function SignIn({ api, getWallet, explorerUrl, onSignedIn }: Props) {
  const { isBusy, run } = useAction();
  const [eoa, setEoa] = useState<Hex20 | null>(null);
  const [account, setAccount] = useState("");
  const [walletTx, setWalletTx] = useState<WalletTx | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleConnect = async (): Promise<void> => {
    const connected = await run("Connecting your wallet…", () => getWallet().connect(), (a) => `Connected ${shortAddress(a)}.`);
    if (connected) setEoa(connected);
  };

  const handleCreateWallet = async (): Promise<void> => {
    if (!eoa) return;
    const prepared = await run("Preparing your smart wallet…", () => api.prepareWallet(eoa));
    if (!prepared) return;
    setAccount(prepared.wallet);
    if (prepared.deployed) {
      await run("Checking…", async () => prepared.wallet, () => "This smart wallet already exists. Sign in with it.");
      return;
    }
    const hash = await run("Confirm the wallet creation in your wallet…", () => getWallet().sendCall(prepared.call));
    if (!hash) return;
    setWalletTx({ hash, status: "pending" });
    const status = await run("Waiting for Base Sepolia to confirm…", () => getWallet().waitForReceipt(hash), (s) =>
      s === "success" ? "Smart wallet created. Fund it, then sign in." : "The wallet creation reverted.",
    );
    if (status) setWalletTx({ hash, status });
  };

  const handleSignIn = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!eoa) return;
    const smartWallet = account.trim();
    if (!ADDRESS.test(smartWallet)) {
      setError("Enter the smart wallet address: 0x followed by 40 hex characters.");
      return;
    }
    setError(null);
    const session = await run(
      "Sign the sign-in message in your wallet…",
      async (): Promise<Session> => {
        const challenge = await api.authChallenge(smartWallet, eoa);
        const signature = await getWallet().signMessage(eoa, challenge.message);
        const verified = await api.authVerify(challenge.nonce, signature);
        return { token: verified.token, owner: verified.owner, eoa, expiresAt: verified.expiresAt };
      },
      () => "Signed in.",
    );
    if (session) onSignedIn(session);
  };

  return (
    <main id="main" className="signin">
      <section className="signin-intro" aria-labelledby="signin-title">
        <p className="eyebrow">Agentic stock finance on Base</p>
        <h1 id="signin-title">
          A weekly stock allowance your agent <span className="accent-word">cannot</span> overspend.
        </h1>
        <p className="lead">Set a cap in test USDC, hand the plan to an agent, swap agents or revoke at any time. Spends settle on Base Sepolia. The animation is illustrative.</p>
        <StockMall
          label="Stock Mall demo: two agent Scouts share one capped weekly plan"
          mode="loop"
          beats={DEMO_BEATS}
          stage={DEMO_STAGE}
          cast={DEMO_CAST}
          ledger={DEMO_LEDGER}
          idleCaption="Scout A and Scout B share one plan in the Stock Mall."
        />
      </section>
      <form className="panel signin-steps" aria-label="Sign in" onSubmit={(e) => void handleSignIn(e)} noValidate>
        <ol className="steps">
          <li>
            <span className="step-no">01</span>
            <div className="step-body">
              <h2>Connect your signing key</h2>
              {eoa ? (
                <p>
                  Connected <Address value={eoa} />
                </p>
              ) : (
                <button type="button" className="btn-primary" disabled={isBusy} onClick={() => void handleConnect()}>
                  Connect wallet
                </button>
              )}
            </div>
          </li>
          <li>
            <span className="step-no">02</span>
            <div className="step-body stack-form">
              <h2>Choose your smart wallet</h2>
              <label>
                Smart wallet address
                <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} disabled={!eoa} />
              </label>
              <p className="small muted">No smart wallet yet? Create one owned by your connected key.</p>
              <button type="button" className="btn-outline" disabled={!eoa || isBusy} onClick={() => void handleCreateWallet()}>
                Create smart wallet
              </button>
              {walletTx ? <CreatedWalletNote tx={walletTx} explorerUrl={explorerUrl} /> : null}
            </div>
          </li>
          <li>
            <span className="step-no">03</span>
            <div className="step-body">
              <h2>Sign the challenge</h2>
              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="submit" className="btn-primary" disabled={!eoa || isBusy}>
                Sign in
              </button>
            </div>
          </li>
        </ol>
      </form>
    </main>
  );
}
