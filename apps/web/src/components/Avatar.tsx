import { useState } from "react";
import { initials } from "../lib/format";

type Props = {
  readonly name: string;
  readonly photoUrl: string | null;
  readonly size?: "small" | "large";
};

function httpsOnly(url: string | null): string | null {
  return url !== null && /^https:\/\/\S+$/.test(url) ? url : null;
}

/** The agent's https photo, or initials when there is none or it fails to load. */
export function Avatar({ name, photoUrl, size = "small" }: Props) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : httpsOnly(photoUrl);
  const className = `avatar avatar-${size}`;
  if (src) {
    return <img className={className} src={src} alt={`Photo of ${name}`} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  }
  return (
    <span className={`${className} avatar-initials`} role="img" aria-label={`${name} (no photo)`}>
      {initials(name)}
    </span>
  );
}
