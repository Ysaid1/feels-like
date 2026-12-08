import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Lookup, LookupOption } from "../lib/lookup";

interface Props {
  /** The box's accessible name. */
  label: string;
  placeholder: string;
  /** Text shown when the box isn't being edited (what was chosen). */
  current: string;
  /** Suggestions for what's typed. */
  lookup: (text: string) => Lookup;
  onChoose: (o: LookupOption) => void;
  /** A city's data is needed to finish the suggestions. */
  onNeed?: (slug: string) => void;
  /** Several lines were pasted at once (a list of addresses). */
  onPasteLines?: (lines: string[]) => void;
  /** A city's name, for "Looking up streets in Berlin…". */
  cityName: (slug: string) => string;
  disabled?: boolean;
  testId?: string;
}

const NOTHING: Lookup = { options: [], loading: null, note: null };

/**
 * An accessible combobox over our own data: neighborhoods, addresses, streets,
 * places and coordinates, each suggestion labeled with what kind of thing it is.
 */
export function SearchBox({ label, placeholder, current, lookup, onChoose, onNeed, onPasteLines, cityName, disabled, testId }: Props) {
  const [text, setText] = useState<string | null>(null); // null = not editing
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const query = text ?? "";
  const found = useMemo(() => (text?.trim() ? lookup(text) : NOTHING), [lookup, text]);
  const results = found.options;
  const open = text !== null && text.trim().length > 0;

  useEffect(() => {
    if (found.loading) onNeed?.(found.loading);
  }, [found.loading, onNeed]);

  // A box low in the panel opens its suggestions below the fold: bring them into view.
  const shown = open ? results.length + (found.loading || found.note ? 1 : 0) : 0;
  useEffect(() => {
    if (shown) list.current?.scrollIntoView?.({ block: "nearest" });
  }, [shown]);

  const choose = (o: LookupOption) => {
    setText(null);
    setActive(0);
    input.current?.blur();
    onChoose(o);
  };

  return (
    <div className="search" data-testid={testId}>
      <label className="sr-only" htmlFor={`${listId}-input`}>
        {label}
      </label>
      <svg className="search-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <input
        ref={input}
        id={`${listId}-input`}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results.length ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={placeholder}
        value={text ?? current}
        onFocus={(e) => {
          if (text === null) {
            setText("");
            // Let the user type straight over the current choice.
            requestAnimationFrame(() => e.target.select());
          }
        }}
        onBlur={() => setTimeout(() => setText(null), 120)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onPaste={(e) => {
          if (!onPasteLines) return;
          const lines = e.clipboardData
            .getData("text")
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (lines.length < 2) return;
          e.preventDefault();
          setText(null);
          input.current?.blur();
          onPasteLines(lines);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && results.length) {
            e.preventDefault();
            setActive((a) => (a + 1) % results.length);
          } else if (e.key === "ArrowUp" && results.length) {
            e.preventDefault();
            setActive((a) => (a - 1 + results.length) % results.length);
          } else if (e.key === "Enter" && results.length) {
            e.preventDefault();
            choose(results[Math.min(active, results.length - 1)]);
          } else if (e.key === "Escape") {
            setText(null);
            input.current?.blur();
          }
        }}
      />
      {open && (
        <ul ref={list} className="search-list" id={listId} role="listbox" aria-label={label}>
          {results.map((r, i) => (
            <li
              key={r.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              data-kind={r.kind}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(r)}
            >
              <span className="search-main">
                <span className="search-name">{r.title}</span>
                <span className="search-kind">{r.badge}</span>
              </span>
              <span className="search-city">{r.detail}</span>
            </li>
          ))}
          {found.loading && (
            <li className="search-empty search-loading" role="option" aria-selected={false} aria-disabled="true">
              Looking up streets and places in {cityName(found.loading)}…
            </li>
          )}
          {!found.loading && found.note && (
            <li className="search-empty" role="option" aria-selected={false} aria-disabled="true">
              {found.note}
            </li>
          )}
          {!found.loading && !found.note && results.length === 0 && (
            <li className="search-empty" role="option" aria-selected={false} aria-disabled="true">
              Nothing found for “{query.trim()}”.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
