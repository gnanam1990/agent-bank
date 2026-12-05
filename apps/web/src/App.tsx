import { useCallback, useMemo, useRef, useState } from "react";
import { Dashboard } from "./components/Dashboard";
import { Header } from "./components/Header";
import { PublicAgentPage } from "./components/PublicAgentPage";
import { SignIn } from "./components/SignIn";
import { useAnnounce } from "./components/StatusRegion";
import { BANK_URL, EXPLORER_URL } from "./env";
import { createBankApi } from "./lib/api";
import { describeError } from "./lib/errors";
import { nowSec } from "./lib/format";
import { parseRoute } from "./lib/route";
import { createSessionStore, type Session } from "./lib/session";
import { requireInjectedWallet, type InjectedWallet } from "./lib/wallet";

type Props = {
  readonly pathname: string;
};

const getWallet = (): InjectedWallet => requireInjectedWallet(globalThis);

export function App({ pathname }: Props) {
  const announce = useAnnounce();
  const route = parseRoute(pathname);
  const store = useMemo(() => createSessionStore(globalThis.sessionStorage), []);
  const [session, setSession] = useState<Session | null>(() => store.load(nowSec()));
  // The API reads the token from this ref so requests made right after sign-in already carry it.
  const tokenRef = useRef<string | null>(session?.token ?? null);

  const signOut = useCallback(
    (reason?: string) => {
      tokenRef.current = null;
      store.clear();
      setSession(null);
      if (reason) announce(reason, "error");
    },
    [store, announce],
  );

  const api = useMemo(
    () =>
      createBankApi({
        baseUrl: BANK_URL,
        getToken: () => tokenRef.current,
        onUnauthorized: () => signOut("Your session ended. Sign in again."),
      }),
    [signOut],
  );

  const handleSignedIn = (next: Session): void => {
    tokenRef.current = next.token;
    try {
      store.save(next);
    } catch (err) {
      announce(describeError(err), "error");
    }
    setSession(next);
  };

  if (route.kind === "agent") {
    return (
      <>
        <Header />
        <PublicAgentPage api={api} handle={route.handle} />
      </>
    );
  }

  return (
    <>
      <Header session={session} onSignOut={() => signOut()} />
      {session ? (
        <Dashboard api={api} session={session} explorerUrl={EXPLORER_URL} getWallet={getWallet} />
      ) : (
        <SignIn api={api} getWallet={getWallet} explorerUrl={EXPLORER_URL} onSignedIn={handleSignedIn} />
      )}
    </>
  );
}
