import { isValidCell } from "h3-js";
import { FOCUS_IDS, type FocusId } from "./match";

/** Everything needed to reproduce a view, kept in the URL hash so links can be shared. */
export interface ViewState {
  from: { city: string; cell: string; name: string | null } | null;
  to: string | null;
  focus: FocusId[];
}

export const EMPTY: ViewState = { from: null, to: null, focus: [] };

export function parseHash(hash: string, cities: ReadonlySet<string>): ViewState {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const city = p.get("from");
  const cell = p.get("at");
  const from =
    city && cities.has(city) && cell && isValidCell(cell) ? { city, cell, name: p.get("name") || null } : null;
  const to = p.get("to");
  const focus = (p.get("focus") ?? "")
    .split(",")
    .filter((f): f is FocusId => (FOCUS_IDS as string[]).includes(f));
  return { from, to: to && cities.has(to) ? to : null, focus: [...new Set(focus)] };
}

export function toHash(s: ViewState): string {
  const p = new URLSearchParams();
  if (s.from) {
    p.set("from", s.from.city);
    p.set("at", s.from.cell);
    if (s.from.name) p.set("name", s.from.name);
  }
  if (s.to) p.set("to", s.to);
  if (s.focus.length) p.set("focus", s.focus.join(","));
  const str = p.toString();
  return str ? `#${str}` : "";
}
