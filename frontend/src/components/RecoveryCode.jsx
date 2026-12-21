import { useState } from "react";

import { Icon } from "./Icon";

export function RecoveryCode({ code }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="signin-code">
      <code>{code}</code>
      <button type="button" className="btn btn-outline btn-sm" onClick={copy}>
        <Icon name={copied ? "check" : "fileText"} size={14} /> {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
