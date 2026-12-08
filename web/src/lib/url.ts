import { isValidCell } from "h3-js";
import { MAX_CHECKS, type Check } from "./checks";
import { FOCUS_IDS, type FocusId } from "./match";

/** Everything needed to reproduce a view, kept in the URL hash so links can be shared. */
export interface ViewState {
  from: {
    city: string;
    cell: string;
    name: string | null;
    /** The exact point searched for (an address, your location), when there was one. */
    pt?: [lon: number, lat: number];
  } | null;
  to: string | null;
  focus: FocusId[];
  /** Places in the destination the user is checking. */
  checks: Check[];
}

export const EMPTY: ViewState = { from: null, to: null, focus: [], checks: [] };

const MAX_LABEL = 120;

/** "52.49860,13.42330": latitude first, like map apps; 5 decimals is about a meter. */
const latLon = (lon: number, lat: number) => `${lat.toFixed(5)},${lon.toFixed(5)}`;

function parseLatLon(s: string): [number, number] | null {
  const m = s.match(/^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const [lat, lon] = [Number(m[1]), Number(m[2])];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}

export function parseHash(hash: string, cities: ReadonlySet<string>): ViewState {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const city = p.get("from");
  const cell = p.get("at");
  let from: ViewState["from"] = null;
  if (city && cities.has(city) && cell && isValidCell(cell)) {
    from = { city, cell, name: p.get("name") || null };
    const pt = parseLatLon(p.get("pt") ?? "");
    if (pt) from.pt = pt;
  }
  const to = p.get("to");
  const focus = (p.get("focus") ?? "")
    .split(",")
    .filter((f): f is FocusId => (FOCUS_IDS as string[]).includes(f));
  const checks: Check[] = [];
  if (to && cities.has(to)) {
    for (const raw of p.getAll("check")) {
      // lat,lon,label: the label may hold commas of its own.
      const m = raw.match(/^([^,]+,[^,]+)(?:,(.*))?$/);
      const at = m && parseLatLon(m[1]);
      if (!at || checks.length >= MAX_CHECKS) continue;
      const label = (m[2] ?? "").trim().slice(0, MAX_LABEL) || latLon(at[0], at[1]).replace(",", ", ");
      checks.push({ lon: at[0], lat: at[1], label });
    }
  }
  return { from, to: to && cities.has(to) ? to : null, focus: [...new Set(focus)], checks };
}

export function toHash(s: ViewState): string {
  const p = new URLSearchParams();
  if (s.from) {
    p.set("from", s.from.city);
    p.set("at", s.from.cell);
    if (s.from.name) p.set("name", s.from.name);
    if (s.from.pt) p.set("pt", latLon(...s.from.pt));
  }
  if (s.to) p.set("to", s.to);
  if (s.focus.length) p.set("focus", s.focus.join(","));
  if (s.to) for (const c of s.checks.slice(0, MAX_CHECKS)) p.append("check", `${latLon(c.lon, c.lat)},${c.label.slice(0, MAX_LABEL)}`);
  const str = p.toString();
  return str ? `#${str}` : "";
}
