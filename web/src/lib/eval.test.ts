// Prints how well-known neighborhoods match across cities. Run: npm run eval
// (skipped in the normal test run; it prints a report rather than asserting).
import { test } from "vitest";
import { fingerprintAt, nearestCell } from "./fingerprint";
import { rank, weightsFor } from "./match";
import { loadCity, loadIndex } from "./testdata";

const DESTS = ["new-york", "london", "paris", "berlin", "tokyo", "lisbon", "chicago", "mexico-city"];

test.skipIf(!process.env.EVAL)("eval: famous neighborhoods → their twins", () => {
  const index = loadIndex();
  const lines: string[] = [];
  for (const pick of index.picks.slice(0, 10)) {
    const src = loadCity(pick.city);
    const i = nearestCell(src, pick.lon, pick.lat);
    if (i === null) { lines.push(`${pick.name}: no cell`); continue; }
    const fp = fingerprintAt(src, i);
    lines.push(`\n${pick.name} (${pick.city}) total=${fp.total} busy=${fp.busy} indie=${fp.indie} green=${fp.green}`);
    for (const d of DESTS) {
      if (d === pick.city) continue;
      const dest = loadCity(d);
      const r = rank(fp, dest, weightsFor(src.groups));
      lines.push(`   → ${d.padEnd(12)} ${r.top.map((m) => `${m.label ?? "?"} ${m.score}`).join(" | ")}`);
    }
  }
  console.log(lines.join("\n"));
});
