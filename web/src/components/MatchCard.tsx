import { placeKeyOf } from "../lib/around";
import { scoreColor, scoreWords } from "../lib/colors";
import type { Explanation } from "../lib/explain";
import type { Place, Stay } from "../lib/fingerprint";
import { hotelsNear, mapsSearch, safeWebsite } from "../lib/links";

export interface MatchCardProps {
  id: string;
  /** "1", "2", "3" for the best matches; null for a spot the user clicked. */
  n: string | null;
  name: string;
  score: number;
  sourceName: string;
  cityName: string;
  center: [number, number];
  why: Explanation;
  places: { place: Place; kind: string }[];
  stays: Stay[];
  expanded: boolean;
  onSelect: () => void;
  onClose?: () => void;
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
  return (
    <article
      className={`card${p.expanded ? " card-open" : ""}`}
      aria-labelledby={headingId}
      data-testid="match-card"
    >
      <button type="button" className="card-head" onClick={p.onSelect} aria-expanded={p.expanded}>
        <span className={p.n ? "pin pin-static" : "pin pin-static pin-own"} aria-hidden="true">
          {p.n ?? "•"}
        </span>
        <span className="card-title">
          <span id={headingId} className="card-name">
            {p.name}
          </span>
          <span className="card-sub">{p.n ? scoreWords(p.score) : "The spot you clicked"}</span>
        </span>
        <span className="score" title={`${p.score}% similar to ${p.sourceName}`}>
          <span className="score-swatch" style={{ background: scoreColor(p.score) }} aria-hidden="true" />
          <span className="score-num">{p.score}%</span>
          <span className="sr-only"> similar</span>
        </span>
      </button>
      {p.onClose && (
        <button type="button" className="card-close" onClick={p.onClose} aria-label="Remove the spot you clicked">
          ×
        </button>
      )}

      <div className="card-body">
        {p.why.shared.length > 0 && (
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
        {p.why.different.length > 0 && (
          <ul className="tags" aria-label="Different">
            {p.why.different.map((t) => (
              <li key={t} className="tag tag-diff">
                <span aria-hidden="true">≠</span> {t}
              </li>
            ))}
          </ul>
        )}

        {p.expanded && (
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
