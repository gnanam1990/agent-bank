import { useState } from "react";
import { useAnnounce } from "./StatusRegion";

type Props = {
  readonly title: string;
  readonly secret: string;
  readonly warning: string;
  readonly onDismiss: () => void;
};

/** A one-time secret (agent API key, webhook signing secret) with a copy button. It is never stored. */
export function SecretReveal({ title, secret, warning, onDismiss }: Props) {
  const announce = useAnnounce();
  const [isCopied, setCopied] = useState(false);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      announce(`${title} copied to the clipboard.`, "success");
    } catch {
      announce("Copy failed. Select the text and copy it by hand.", "error");
    }
  };

  return (
    <div className="secret" role="group" aria-label={title}>
      <p className="eyebrow">{title}</p>
      <p className="secret-warning">{warning}</p>
      <code className="secret-value">{secret}</code>
      <div className="inline-row">
        <button type="button" className="btn-primary btn-small" onClick={() => void handleCopy()}>
          {isCopied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="btn-ghost btn-small" onClick={onDismiss}>
          I saved it, hide
        </button>
      </div>
    </div>
  );
}
