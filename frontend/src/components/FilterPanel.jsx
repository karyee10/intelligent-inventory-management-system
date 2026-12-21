import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Select } from "./Select";

const TYPING_PAUSE_MS = 300;

function Field({ field, value, onChange }) {
  const id = `filter-${field.name}`;

  return (
    <div className="filter-field">
      <label htmlFor={id}>{field.label}</label>

      {field.type === "select" ? (
        <Select
          id={id}
          value={value}
          options={field.options}
          onChange={(next) => onChange(field.name, next)}
        />
      ) : (
        <input
          id={id}
          type={field.type === "date" ? "date" : "text"}
          placeholder={field.placeholder || ""}
          value={value}
          onChange={(event) => onChange(field.name, event.target.value)}
        />
      )}
    </div>
  );
}

export function FilterPanel({
  fields,
  values,
  onChange,
  onSearch,
  onReset,
  primaryCount = 2,
  activeCount = 0,
}) {
  const [expanded, setExpanded] = useState(false);
  const hasAdvanced = fields.length > primaryCount;
  const shown = expanded ? fields : fields.slice(0, primaryCount);

  const search = useRef(onSearch);
  const typing = useRef(false);
  const started = useRef(false);
  const current = JSON.stringify(values);

  useEffect(() => {
    search.current = onSearch;
  });

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      return undefined;
    }
    const timer = setTimeout(() => search.current(), typing.current ? TYPING_PAUSE_MS : 0);
    return () => clearTimeout(timer);
  }, [current]);

  const change = (name, value) => {
    typing.current = fields.find((field) => field.name === name)?.type === "text";
    onChange(name, value);
  };

  const submit = (event) => {
    event.preventDefault();
    search.current();
  };

  return (
    <form
      className={`filter-toolbar filter-panel ${expanded ? "is-expanded" : ""}`.trim()}
      onSubmit={submit}
    >
      <div className={expanded ? "filter-grid" : `filter-row filter-row-${shown.length}`}>
        {shown.map((field) => (
          <Field key={field.name} field={field} value={values[field.name] ?? ""} onChange={change} />
        ))}

        {!expanded && (
          <div className="filter-inline-actions">
            <button type="submit" className="btn btn-primary">
              <Icon name="search" /> Search
            </button>

            {hasAdvanced && (
              <button
                type="button"
                className="link-advanced"
                onClick={() => setExpanded(true)}
              >
                Advanced Search
              </button>
            )}

            <button
              type="button"
              className={`link-clear ${activeCount > 0 ? "" : "is-hidden"}`.trim()}
              onClick={onReset}
              tabIndex={activeCount > 0 ? 0 : -1}
              aria-hidden={activeCount > 0 ? undefined : true}
            >
              Clear {Math.max(activeCount, 1)} filter{activeCount > 1 ? "s" : ""}
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <div className="filter-panel-actions">
          {activeCount > 0 && (
            <button type="button" className="link-clear" onClick={onReset}>
              Clear {activeCount} filter{activeCount === 1 ? "" : "s"}
            </button>
          )}

          <button type="submit" className="btn btn-primary">
            <Icon name="search" /> Search
          </button>

          <button type="button" className="btn btn-cancel" onClick={() => setExpanded(false)}>
            Fewer filters
          </button>
        </div>
      )}
    </form>
  );
}
