// The README's "Try it in one click" table promises what each link shows.
// This re-runs every row the way the app does (URL → cell → rank), so a data
// rebuild or a change to the formula that moves an answer fails here, not in
// front of a reader.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cellIndex, fingerprints } from "./fingerprint";
import { rank, weightsFor } from "./match";
import { loadCity, loadIndex } from "./testdata";
import { parseHash } from "./url";

const SITE = "https://ysaid1.github.io/feels-like/";
const readme = readFileSync(fileURLToPath(new URL("../../../README.md", import.meta.url)), "utf8");

interface Row {
  text: string;
  url: string;
  going: string;
  answers: string[];
}

/** Rows like `| [Name, City](https://…/#…) | Destination | A · B · C |`. */
function exampleRows(md: string): Row[] {
  const row = /^\| \[([^\]]+)\]\(([^)\s]+)\) \| ([^|]+?) \| ([^|]+?) \|$/gm;
  return [...md.matchAll(row)].map(([, text, url, going, answers]) => ({
    text,
    url,
    going,
    answers: answers.split(" · "),
  }));
}

const index = loadIndex();
const slugs = new Set(index.order);
const weights = weightsFor(index.groups.map((g) => g.id));
const rows = exampleRows(readme);

describe("README examples", () => {
  it("has a handful of one-click examples", () => {
    expect(rows.length).toBeGreaterThanOrEqual(4);
  });

  it.each(rows.map((r) => [r.text, r] as const))("%s: the link opens what the table says", (_, r) => {
    expect(r.url.startsWith(`${SITE}#`)).toBe(true);
    const view = parseHash(new URL(r.url).hash, slugs);

    // The link carries a valid source spot and destination…
    expect(view.from).not.toBeNull();
    expect(view.to).not.toBeNull();
    const src = loadCity(view.from!.city);
    expect(r.text).toBe(`${view.from!.name}, ${src.name}`);
    expect(index.cities[view.to!].name).toBe(r.going);
    const i = cellIndex(src).get(view.from!.cell);
    expect(i, "the link's hexagon is in the data").toBeDefined();

    // …and the app's top three, in order, are the ones listed.
    const dest = loadCity(view.to!);
    const { top } = rank(fingerprints(src)[i!], dest, weights);
    expect(top.map((m) => m.label)).toEqual(r.answers);
    for (const m of top) expect(m.score).toBeGreaterThanOrEqual(70);
  });
});

describe("link-preview card (scripts/images.mjs)", () => {
  it("shows the app's real top three for its example", () => {
    const script = readFileSync(fileURLToPath(new URL("../../scripts/images.mjs", import.meta.url)), "utf8");
    const link = /const LINK = "(#[^"]+)"/.exec(script)![1];
    const card = [...script.matchAll(/\["([^"]+)", (\d+)\]/g)].map(([, name, s]) => [name, Number(s)]);
    const view = parseHash(link, slugs);
    const src = loadCity(view.from!.city);
    const { top } = rank(fingerprints(src)[cellIndex(src).get(view.from!.cell)!], loadCity(view.to!), weights);
    expect(card).toEqual(top.map((m) => [m.label, m.score]));
  });
});

describe("exampleRows", () => {
  it("reads table rows and ignores everything else", () => {
    const md = [
      "| A | B | C |",
      "| --- | --- | --- |",
      "| [Kreuzberg, Berlin](https://x.example/#a=1) | Lisbon | São Bento · Graça |",
      "Some [link](https://x.example/) in prose.",
    ].join("\n");
    expect(exampleRows(md)).toEqual([
      { text: "Kreuzberg, Berlin", url: "https://x.example/#a=1", going: "Lisbon", answers: ["São Bento", "Graça"] },
    ]);
  });
});
