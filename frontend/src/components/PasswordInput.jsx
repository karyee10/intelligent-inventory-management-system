import { useState } from "react";

import { Icon } from "./Icon";

export function PasswordInput({ id, name = "password", ...props }) {
  const [shown, setShown] = useState(false);
  const label = `${shown ? "Hide" : "Show"} ${name}`;

  return (
    <span className="signin-password">
      <input id={id} type={shown ? "text" : "password"} maxLength={200} {...props} />
      <button type="button" className="signin-reveal" aria-label={label} title={label} onClick={() => setShown((value) => !value)}>
        <Icon name={shown ? "eyeOff" : "eye"} size={17} />
      </button>
    </span>
  );
}
