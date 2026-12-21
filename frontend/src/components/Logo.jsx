export function Logo({ size = 20, className = "" }) {
  return (
    <svg
      className={`logo-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="IIMS"
    >

      <path fill="currentColor" stroke="none" d="M12 2.6 2.4 7.3a.8.8 0 0 0 0 1.4l9.6 4.7 9.6-4.7a.8.8 0 0 0 0-1.4z" />
      <path d="M2.8 12.6 12 17.1l9.2-4.5" />
      <path d="M2.8 17 12 21.5l9.2-4.5" />

      <path
        fill="currentColor"
        stroke="none"
        d="M19.4 1.1a.3.3 0 0 1 .6 0l.45 1.5c.1.3.3.5.6.6l1.5.45a.3.3 0 0 1 0 .6l-1.5.45c-.3.1-.5.3-.6.6l-.45 1.5a.3.3 0 0 1-.6 0l-.45-1.5a1 1 0 0 0-.6-.6l-1.5-.45a.3.3 0 0 1 0-.6l1.5-.45c.3-.1.5-.3.6-.6Z"
      />
    </svg>
  );
}
