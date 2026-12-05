import type { PublicAgentProfile } from "@agent-bank/sdk";
import { useCallback } from "react";
import { useResource } from "../hooks/useResource";
import type { BankApi } from "../lib/api";
import { formatDate } from "../lib/format";
import { Avatar } from "./Avatar";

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

export function PublicAgentPage({ api, handle }: Props) {
  const profile = useResource(useCallback(() => api.publicAgent(handle), [api, handle]));
  return (
    <main id="main" className="public-page">
      {profile.data ? <AgentProfileCard profile={profile.data} /> : null}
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
