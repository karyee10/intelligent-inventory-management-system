import { initialsOf } from "../utils/formatters";

const PALETTE = [
  { bg: "#E7F0F8", fg: "#0A4174" },
  { bg: "#E4EEF3", fg: "#2C5F79" },
  { bg: "#EDF3F7", fg: "#49769F" },
  { bg: "#E9F1F6", fg: "#356389" },
];

function hashOf(text) {
  let hash = 0;
  for (let i = 0; i < String(text).length; i += 1) {
    hash = (hash * 31 + String(text).charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function Avatar({ name, src = null, size = 34 }) {
  if (src) {
    return (
      <span
        className="row-avatar has-image"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img src={src} alt="" loading="lazy" />
      </span>
    );
  }

  const { bg, fg } = PALETTE[hashOf(name || "") % PALETTE.length];
  return (
    <span
      className="row-avatar"
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
        color: fg,
        fontSize: Math.round(size * 0.38),
      }}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  );
}
