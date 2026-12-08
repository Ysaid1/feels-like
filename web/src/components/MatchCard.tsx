import { placeKeyOf } from "../lib/around";
import { scoreColor, scoreWords } from "../lib/colors";
import type { Explanation } from "../lib/explain";
import type { Place, Stay } from "../lib/fingerprint";
import { hotelsNear, mapsSearch, safeWebsite } from "../lib/links";

export interface MatchCardProps {
  id: string;
  /** A best match, the spot the user clicked, or a place the user is checking. */
  kind: "match" | "inspect" | "check";
  /** "1", "2", "3" for the best matches, "A"… for checked places; null for a clicked spot. */
  n: string | null;
  name: string;
  /** null: too little on the map around a checked place to score it. */
  score: number | null;
  sourceName: string;
  cityName: string;
  center: [number, number];
  why: Explanation | null;
  places: { place: Place; kind: string }[];
  stays: Stay[];
  expanded: boolean;
  /** The line under the name, if not the score in words. */
  sub?: string;
  /** Short facts at the top of the card: "Baixa", "In a closest-match area"… */
  facts?: string[];
  onSelect: () => void;
  onClose?: () => void;
  /** What the close button does, for screen readers. */
  closeLabel?: string;
  /** The dot color of a ✓ reason that is also on the map, if it is one. */
  keyColor?: (text: string) => string | undefined;
  /** A place in the lists is pointed at (its key), or no longer (null). */
  onPlaceHover?: (key: string | null) => void;
}

export function MatchCard(p: MatchCardProps) {
  const headingId = `${p.id}-title`;
  const point = (place: { name: string; lon: number }) => ({
    onMouseEnter: () => p.onPlaceHover?.(placeKeyOf(place)),
    onMouseLeave: () => p.onPlaceHover?.(null),
    onFocus: () => p.onPlaceHover?.(placeKeyOf(place)),
    onBlur: () => p.onPlaceHover?.(null),
  });
  const pinClass = p.kind === "check" ? "pin pin-static pin-check" : p.kind === "inspect" ? "pin pin-static pin-own" : "pin pin-static";
  const sub = p.sub ?? (p.kind === "inspect" ? "The spot you clicked" : p.score !== null ? scoreWords(p.score) : "");
  return (
    <article
      id={`card-${p.id}`}
      className={`card${p.expanded ? " card-open" : ""}${p.kind === "check" ? " card-check" : ""}`}
      aria-labelledby={headingId}
      data-testid={p.kind === "check" ? "check-card" : "match-card"}
    >
      <button type="button" className="card-head" onClick={p.onSelect} aria-expanded={p.expanded}>
        <span className={pinClass} aria-hidden="true">
          {p.n ?? "•"}
        </span>
        <span className="card-title">
          <span id={headingId} className="card-name">
            {p.name}
          </span>
          <span className="card-sub">{sub}</span>
        </span>
        {p.score !== null ? (
          <span className="score" title={`${p.score}% similar to ${p.sourceName}`}>
            <span className="score-swatch" style={{ background: scoreColor(p.score) }} aria-hidden="true" />
            <span className="score-num">{p.score}%</span>
            <span className="sr-only"> similar</span>
          </span>
        ) : (
          <span className="score score-none">
            <span aria-hidden="true">–</span>
            <span className="sr-only">No score</span>
          </span>
        )}
      </button>
      {p.onClose && (
        <button type="button" className="card-close" onClick={p.onClose} aria-label={p.closeLabel ?? "Remove"}>
          ×
        </button>
      )}

      <div className="card-body">
        {p.facts && p.facts.length > 0 && <p className="facts">{p.facts.join(" · ")}</p>}
        {p.why && p.why.shared.length > 0 && (
          <ul className="tags" aria-label="In common">
            {p.why.shared.map((t) => {
              const color = p.keyColor?.(t);
              return (
                <li key={t} className="tag tag-same">
                  <span aria-hidden="true">✓</span> {color && <span className="dot dot-key" style={{ background: color }} aria-hidden="true" />}
                  {t}
                </li>
              );
            })}
          </ul>
        )}
        {p.why && p.why.different.length > 0 && (
          <ul className="tags" aria-label="Different">
            {p.why.different.map((t) => (
              <li key={t} className="tag tag-diff">
                <span aria-hidden="true">≠</span> {t}
              </li>
            ))}
          </ul>
        )}

        {p.expanded && p.why && (
          <div className="card-more">
            <table className="counts">
              <caption>Within a 10-minute walk</caption>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Kind of place</span>
                  </th>
                  <th scope="col">{p.sourceName}</th>
                  <th scope="col">Here</th>
                </tr>
              </thead>
              <tbody>
                {p.why.counts.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">{c.label}</th>
                    <td>{c.source}</td>
                    <td>{c.match}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {p.places.length > 0 && (
              <section>
                <h4>Around here</h4>
                <ul className="places">
                  {p.places.map(({ place, kind }) => (
                    <li key={place.name + place.lon} {...point(place)}>
                      <a href={mapsSearch(`${place.name}, ${p.cityName}`)} target="_blank" rel="noreferrer">
                        {place.name}
                      </a>
                      <span className="kind"> · {kind}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <h4>Places to stay nearby</h4>
              {p.stays.length > 0 ? (
                <ul className="places">
                  {p.stays.map((s) => (
                    <li key={s.name + s.lon} {...point(s)}>
                      <a href={safeWebsite(s.website) ?? mapsSearch(`${s.name}, ${p.cityName}`)} target="_blank" rel="noreferrer">
                        {s.name}
                      </a>
                      <span className="kind"> · {s.walkMin} min walk</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No hotels on the map within a 10-minute walk.</p>
              )}
              <a className="link-out" href={hotelsNear(p.center)} target="_blank" rel="noreferrer">
                See all hotels around here ↗
              </a>
            </section>
          </div>
        )}
      </div>
    </article>
  );
}
