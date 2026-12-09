import type { PublicAgentProfile } from "@agent-bank/sdk";
import { useCallback, useMemo } from "react";
import { useResource } from "../hooks/useResource";
import type { BankApi } from "../lib/api";
import { formatDate } from "../lib/format";
import { publicActor, type Actor, type MallBeat, type Stage } from "../lib/mallScript";
import { Avatar } from "./Avatar";
import { StockMall } from "./StockMall";

const NO_BEATS: readonly MallBeat[] = [];

type Props = {
  readonly api: Pick<BankApi, "publicAgent">;
  readonly handle: string;
};

export function AgentProfileCard({ profile }: { readonly profile: PublicAgentProfile }) {
  return (
    <article className="profile-card" aria-labelledby="profile-name">
      <Avatar name={profile.displayName} photoUrl={profile.photoUrl} size="large" />
      <div className="profile-body">
        <p className="eyebrow">Agent</p>
        <h1 id="profile-name">{profile.displayName}</h1>
        <p className="profile-handle">@{profile.handle}</p>
        <dl className="facts">
          <div>
            <dt>Trust</dt>
            <dd>
              <span className="chip chip-pending">{`Trust level: ${profile.trustLevel}`}</span>
            </dd>
          </div>
          <div>
            <dt>Credit</dt>
            <dd>{profile.loanHistory}</dd>
          </div>
          <div>
            <dt>Member since</dt>
            <dd>{formatDate(profile.createdAt)}</dd>
          </div>
        </dl>
      </div>
    </article>
  );
}

/** The agent's Scout standing in the Stock Mall. A public page has no plan data, so it waits; amounts stay private. */
function PublicScout({ handle }: { readonly handle: string }) {
  const actor = publicActor(handle);
  const stage = useMemo<Stage>(() => ({ holder: actor, revoked: false }), [actor]);
  const cast = useMemo<readonly Actor[]>(() => [actor], [actor]);
  const still = <img className="public-scout-still" src={`/agents/scout-${actor}.png`} alt={`@${handle}'s Scout`} width={768} height={768} />;
  return (
    <StockMall
      label={`@${handle}'s Scout in the Stock Mall`}
      mode="live"
      beats={NO_BEATS}
      stage={stage}
      cast={cast}
      idleCaption={`@${handle}'s Scout in the Stock Mall. What it buys stays private to its owner.`}
      fallback={still}
    />
  );
}

export function PublicAgentPage({ api, handle }: Props) {
  const profile = useResource(useCallback(() => api.publicAgent(handle), [api, handle]));
  return (
    <main id="main" className="public-page">
      {profile.data ? <AgentProfileCard profile={profile.data} /> : null}
      {profile.data ? <PublicScout handle={profile.data.handle} /> : null}
      {profile.isLoading && !profile.data ? <p className="empty panel">Loading @{handle}…</p> : null}
      {profile.error ? (
        <p className="banner-error" role="alert">
          {profile.error}
        </p>
      ) : null}
      <p className="small muted public-footnote">
        Agent Bank profiles are public. Amounts and plans stay private to the owner.
      </p>
    </main>
  );
}
