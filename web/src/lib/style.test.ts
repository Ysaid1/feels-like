import type { StyleSpecification } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adaptPositron, CITY_ZOOM, firstSymbolLayer, loadBasemap, OPENFREEMAP_STYLE, overtureStyle } from "./style";

/** The shape of OpenFreeMap's Positron, cut down to what matters here. */
const positron = (): StyleSpecification => ({
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    ne2_shaded: { type: "raster", tiles: ["https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png"] },
  },
  layers: [
    { id: "background", type: "background" },
    { id: "building", type: "fill", source: "openmaptiles", "source-layer": "building", minzoom: 12 },
    { id: "waterway_line_label", type: "symbol", source: "openmaptiles", "source-layer": "waterway" },
    { id: "label_city", type: "symbol", source: "openmaptiles", "source-layer": "place", minzoom: 3 },
    { id: "label_city_capital", type: "symbol", source: "openmaptiles", "source-layer": "place", minzoom: 3 },
    { id: "label_country_1", type: "symbol", source: "openmaptiles", "source-layer": "place", minzoom: 1 },
    {
      id: "road_shield_us",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "transportation_name",
      filter: ["all", ["<=", ["get", "ref_length"], 6], ["==", ["get", "network"], "us-highway"]],
    },
  ],
});

const respond = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

beforeEach(() => vi.stubGlobal("document", { baseURI: "https://example.test/feels-like/#from=x" }));
afterEach(() => vi.unstubAllGlobals());

describe("adaptPositron", () => {
  const style = adaptPositron(positron());

  it("leaves the zoomed-out world to our 20 city names", () => {
    const minzoom = (id: string) => style.layers.find((l) => l.id === id)?.minzoom;
    expect(minzoom("label_city")).toBe(CITY_ZOOM);
    expect(minzoom("label_city_capital")).toBe(CITY_ZOOM);
    expect(minzoom("label_country_1")).toBe(3);
    expect(minzoom("building")).toBe(12);
  });

  it("checks a road has a shield number before comparing it", () => {
    const shield = style.layers.find((l) => l.id === "road_shield_us");
    expect(shield && "filter" in shield && shield.filter).toEqual([
      "all",
      ["has", "ref_length"],
      ["<=", ["get", "ref_length"], 6],
      ["==", ["get", "network"], "us-highway"],
    ]);
  });

  it("drops sources no layer uses, so they never load", () => {
    expect(Object.keys(style.sources)).toEqual(["openmaptiles"]);
  });

  it("puts the app's layers under the first label layer", () => {
    expect(firstSymbolLayer(style)).toBe("waterway_line_label");
  });
});

describe("loadBasemap", () => {
  it("uses OpenFreeMap when it answers", async () => {
    const fetch = respond(positron());
    const base = await loadBasemap({ fetch });
    expect(fetch).toHaveBeenCalledWith(OPENFREEMAP_STYLE, expect.anything());
    expect(base.kind).toBe("openfreemap");
    expect(base.beforeId).toBe("waterway_line_label");
    expect(base.font).toBe("Noto Sans Bold");
  });

  it.each([
    ["a server error", () => respond("oops", 503)],
    ["something that isn't a style", () => respond({ hello: "world" })],
    ["invalid JSON", () => respond("<html>")],
    ["no network", () => vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")))],
  ])("falls back to the self-hosted Overture basemap on %s", async (_, make) => {
    const base = await loadBasemap({ fetch: make() as unknown as typeof fetch });
    expect(base.kind).toBe("overture");
    expect(base.beforeId).toBe("names");
    expect(base.style.layers.some((l) => l.id === base.beforeId)).toBe(true);
  });

  it("falls back when OpenFreeMap is too slow", async () => {
    const hang = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    const t0 = Date.now();
    const base = await loadBasemap({ fetch: hang as unknown as typeof fetch, timeoutMs: 50 });
    expect(base.kind).toBe("overture");
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe("overtureStyle", () => {
  it("serves its tiles and fonts from next to the page, under any sub-path", () => {
    const style = overtureStyle();
    expect(style.glyphs).toBe("https://example.test/feels-like/fonts/{fontstack}/{range}.pbf");
    expect(JSON.stringify(style.sources)).toContain("pmtiles://https://example.test/feels-like/data/basemap.pmtiles");
  });
});
