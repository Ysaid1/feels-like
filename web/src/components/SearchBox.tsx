import { useId, useMemo, useRef, useState } from "react";
import { search, type SearchEntry } from "../lib/search";

interface Props {
  entries: SearchEntry[];
  /** Text shown when the box isn't being edited (the chosen neighborhood). */
  current: string;
  onChoose: (e: SearchEntry) => void;
}

/** Accessible combobox over every named neighborhood in our cities. */
export function SearchBox({ entries, current, onChoose }: Props) {
  const [text, setText] = useState<string | null>(null); // null = not editing
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const query = text ?? "";
  const results = useMemo(() => (text ? search(entries, text, 8) : []), [entries, text]);
  const open = text !== null && text.trim().length > 0;

  const choose = (e: SearchEntry) => {
    setText(null);
    setActive(0);
    input.current?.blur();
    onChoose(e);
  };

  return (
    <div className="search">
      <label className="sr-only" htmlFor={`${listId}-input`}>
        Search for a neighborhood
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
        placeholder="Search a neighborhood, e.g. Kreuzberg"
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
        <ul className="search-list" id={listId} role="listbox" aria-label="Neighborhoods">
          {results.map((r, i) => (
            <li
              key={`${r.city}|${r.name}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(r)}
            >
              <span className="search-name">{r.name}</span>
              <span className="search-city">{r.cityName}</span>
            </li>
          ))}
          {results.length === 0 && (
            <li className="search-empty" role="option" aria-selected={false} aria-disabled="true">
              No neighborhood called “{query.trim()}” in our 20 cities. Try a nearby area, or click the map.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
