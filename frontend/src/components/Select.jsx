import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

const GAP = 4;
const MARGIN = 8;
const MAX_PANEL_HEIGHT = 300;

const SEARCH_THRESHOLD = 8;
const TYPE_PAUSE_MS = 800;

function matchRank(label, needle) {
  const text = label.toLowerCase();
  if (text.startsWith(needle)) return 0;
  if (text.split(/[^a-z0-9]+/).some((word) => word.startsWith(needle))) return 1;
  if (text.includes(needle)) return 2;
  return -1;
}

function matchIndex(list, text) {
  const needle = text.toLowerCase();
  let best = -1;
  let bestRank = 3;
  list.forEach((option, index) => {
    const rank = matchRank(option.label, needle);
    if (rank >= 0 && rank < bestRank) {
      best = index;
      bestRank = rank;
    }
  });
  return best;
}

export function Select({
  onCreate,
  createLabel,
  id,
  value,
  onChange,
  options,
  placeholder = "Select…",
  disabled = false,
  className = "",
  searchable,
  heading,
  moreOptions = [],
  moreLabel,
  emptyNote,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState(null);

  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const typed = useRef({ text: "", at: 0 });
  const pendingJump = useRef(null);

  const [expanded, setExpanded] = useState(false);
  const everything = useMemo(() => [...options, ...moreOptions], [options, moreOptions]);
  const hasMore = moreOptions.length > 0;

  const showingAll = !hasMore || expanded || options.length === 0;

  const withSearch = searchable ?? everything.length > SEARCH_THRESHOLD;
  const selected = everything.find((option) => String(option.value) === String(value));

  const visible = useMemo(() => {
    const pool = showingAll ? everything : options;
    if (!query.trim()) return pool;
    const needle = query.trim().toLowerCase();

    return everything
      .map((option) => ({ option, rank: matchRank(option.label, needle) }))
      .filter((entry) => entry.rank >= 0)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.option);
  }, [options, everything, showingAll, query]);
  const firstMoreIndex = hasMore && !query.trim() && showingAll && options.length > 0 ? options.length : -1;

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const height = Math.min(panelRef.current?.offsetHeight || MAX_PANEL_HEIGHT, MAX_PANEL_HEIGHT);
    const viewport = window.innerWidth || document.documentElement.clientWidth || 0;

    const below = rect.bottom + GAP;
    const above = rect.top - height - GAP;
    const preferred = below + height + MARGIN > window.innerHeight ? above : below;

    setPosition({
      top: Math.max(MARGIN, Math.min(preferred, window.innerHeight - height - MARGIN)),
      left: rect.left,

      minWidth: rect.width,

      maxWidth: viewport ? Math.max(rect.width, viewport - rect.left - MARGIN) : undefined,
    });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place, visible.length]);

  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      if (!triggerRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const reposition = () => place();

    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const index = visible.findIndex((option) => String(option.value) === String(value));
    const jump = pendingJump.current ? matchIndex(visible, pendingJump.current) : -1;
    pendingJump.current = null;
    setActiveIndex(jump >= 0 ? jump : index >= 0 ? index : 0);

    const search = searchRef.current;
    if (withSearch && search) {
      search.focus({ preventScroll: true });
      search.setSelectionRange(search.value.length, search.value.length);
    } else {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const typeAhead = (key) => {
    const now = Date.now();
    const text = (now - typed.current.at < TYPE_PAUSE_MS ? typed.current.text : "") + key;
    typed.current = { text, at: now };
    return text;
  };

  const isTypedKey = (event) => {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key !== " ") return true;
    return Boolean(typed.current.text) && Date.now() - typed.current.at < TYPE_PAUSE_MS;
  };

  const close = (returnFocus = true) => {
    setOpen(false);
    setQuery("");
    setExpanded(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  const choose = (option) => {
    onChange(option.value);
    close();
  };

  const onKeyDown = (event) => {
    if (!open) {
      if (isTypedKey(event)) {
        event.preventDefault();
        if (withSearch) {
          setQuery(event.key);
        } else {
          pendingJump.current = typeAhead(event.key);
        }
        setOpen(true);
      } else if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (!withSearch && isTypedKey(event)) {
      event.preventDefault();
      const index = matchIndex(visible, typeAhead(event.key));
      if (index >= 0) setActiveIndex(index);
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, visible.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(visible.length - 1);
    } else if (event.key === "Enter" || (event.key === "Tab" && visible[activeIndex])) {
      event.preventDefault();
      if (visible[activeIndex]) choose(visible[activeIndex]);
    }
  };

  useEffect(() => {
    if (!open || !panelRef.current) return;
    panelRef.current
      .querySelector(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  return (
    <div className={`select ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`select-trigger ${open ? "is-open" : ""} ${!selected ? "is-placeholder" : ""}`.trim()}
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={onKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="select-value" title={selected ? selected.label : undefined}>
          {selected ? selected.label : placeholder}
        </span>
        <Icon name="chevronDown" size={15} className="select-chevron" />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            className="select-panel"
            role="listbox"
            style={{
              top: position?.top ?? -9999,
              left: position?.left ?? -9999,
              minWidth: position?.minWidth,
              maxWidth: position?.maxWidth,
            }}
            onKeyDown={onKeyDown}
          >
            {withSearch && (
              <div className="select-search">
                <Icon name="search" size={15} />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  placeholder="Search…"
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={onKeyDown}
                />
              </div>
            )}

            {heading && options.length > 0 && !query.trim() && <p className="select-heading">{heading}</p>}
            {emptyNote && options.length === 0 && hasMore && !query.trim() && <p className="select-heading is-note">{emptyNote}</p>}

            <div className="select-options">
              {visible.length === 0 ? (
                <p className="select-empty">
                  {options.length === 0 ? "Nothing to choose from yet." : `No matches for “${query}”`}
                </p>
              ) : (
                visible.map((option, index) => {
                  const isSelected = String(option.value) === String(value);
                  return [
                    index === firstMoreIndex && (
                      <p key="more-heading" className="select-heading is-divided">
                        Other products
                      </p>
                    ),
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-index={index}
                      className={`select-option ${isSelected ? "is-selected" : ""} ${index === activeIndex ? "is-active" : ""}`.trim()}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose(option)}
                    >
                      <span className="select-option-label">{option.label}</span>
                      {isSelected && <Icon name="check" size={15} className="select-option-check" />}
                    </button>,
                  ];
                })
              )}
            </div>

            {hasMore && !showingAll && !query.trim() && (
              <button
                type="button"
                className="select-create select-more"
                onClick={() => {
                  setExpanded(true);
                  searchRef.current?.focus({ preventScroll: true });
                }}
              >
                <Icon name="chevronDown" size={14} /> {moreLabel || `Show all (${moreOptions.length} more)`}
              </button>
            )}

            {onCreate && (
              <button
                type="button"
                className="select-create"
                onClick={() => {
                  close(false);
                  onCreate();
                }}
              >
                <Icon name="plus" size={14} /> {createLabel || "Add new"}
              </button>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
