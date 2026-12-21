import { useRef, useState } from "react";
import { Icon } from "./Icon";
import { initialsOf } from "../utils/formatters";

const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export function ImageUpload({ value, onChange, name, label = "Photo", shape = "circle" }) {
  const inputRef = useRef(null);
  const [error, setError] = useState(null);

  const pick = (file) => {
    setError(null);
    if (!file) return;

    if (!ACCEPTED.includes(file.type)) {
      setError("Choose a JPG, PNG, WebP or GIF image.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError(`Image must be under 2MB. This one is ${(file.size / 1024 / 1024).toFixed(1)}MB.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => onChange(reader.result);
    reader.onerror = () => setError("That file could not be read.");
    reader.readAsDataURL(file);
  };

  return (
    <div className="image-upload">
      <button
        type="button"
        className={`image-upload-preview is-${shape}`}
        onClick={() => inputRef.current?.click()}
        aria-label={value ? `Change ${label.toLowerCase()}` : `Add ${label.toLowerCase()}`}
      >
        {value ? (
          <img src={value} alt="" />
        ) : name ? (
          <span className="image-upload-initials">{initialsOf(name)}</span>
        ) : (
          <Icon name="camera" size={26} />
        )}

        <span className="image-upload-overlay">
          <Icon name="camera" size={18} />
        </span>
      </button>

      <div className="image-upload-meta">
        <span className="image-upload-label">{label}</span>

        <div className="image-upload-actions">
          <button type="button" className="link-advanced" onClick={() => inputRef.current?.click()}>
            {value ? "Replace" : "Upload"}
          </button>
          {value && (
            <button type="button" className="link-clear is-remove" onClick={() => onChange(null)}>
              Remove
            </button>
          )}
        </div>

        {error ? (
          <span className="field-error">{error}</span>
        ) : (
          <span className="field-hint">JPG, PNG, WebP or GIF, up to 2MB.</span>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED.join(",")}
        onChange={(event) => {
          pick(event.target.files?.[0]);

          event.target.value = "";
        }}
        hidden
      />
    </div>
  );
}
