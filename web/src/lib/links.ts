/** Outbound links. Websites come from open data, so they are checked before use. */

/** A safe http(s) URL for a website from the data, or null. */
export function safeWebsite(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s.replace(/^\/+/, "")}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.href;
  } catch {
    return null;
  }
}

export function mapsSearch(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function hotelsNear([lon, lat]: [number, number]): string {
  return `https://www.google.com/maps/search/hotels/@${lat.toFixed(5)},${lon.toFixed(5)},16z`;
}
