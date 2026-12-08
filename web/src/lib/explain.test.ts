import { describe, expect, it } from "vitest";
import { describe as describeArea, explain, KIND, lift, PHRASES, standouts } from "./explain";
import { BASELINE, GROUPS, fp } from "./fixtures";

const LABELS = GROUPS.map((g) => g.toUpperCase());

describe("lift", () => {
  it("is a group's share relative to the all-cities average", () => {
    const a = fp({ coffee: 50, restaurants: 50 });
    expect(lift(a, GROUPS.indexOf("coffee"), BASELINE)).toBeCloseTo(0.5 * 16, 10);
    expect(lift(a, GROUPS.indexOf("bars"), BASELINE)).toBe(0);
  });
});

describe("standouts", () => {
  const g = (id: string) => GROUPS.indexOf(id);

  it("picks what an area has far more of than average, most distinctive first", () => {
    const a = fp({ bars: 30, coffee: 20, nightlife: 10, restaurants: 5, groceries: 5 });
    expect(standouts(a, GROUPS, BASELINE)).toEqual([g("bars"), g("coffee"), g("nightlife")]);
  });

  it("stops at the asked-for count", () => {
    const a = fp({ bars: 30, coffee: 20, nightlife: 10, culture: 8 });
    expect(standouts(a, GROUPS, BASELINE, 2)).toEqual([g("bars"), g("coffee")]);
    expect(standouts(a, GROUPS, BASELINE, 4)).toHaveLength(4);
  });

  it("needs at least five places and a clear lead over average", () => {
    // Culture is 4 of 4 places: a huge share, but too few to call it a trait.
    expect(standouts(fp({ culture: 4 }), GROUPS, BASELINE)).toEqual([]);
    // Everything at the average: nothing stands out.
    expect(standouts(fp(Object.fromEntries(GROUPS.map((id) => [id, 10]))), GROUPS, BASELINE)).toEqual([]);
  });

  it("skips groups it has no words for", () => {
    const ids = [...GROUPS.slice(0, -1), "mystery"];
    expect(standouts(fp({ hotels: 40, coffee: 10 }), ids, BASELINE)).toEqual([g("coffee")]);
  });

  it("is what describe() names, in the same order", () => {
    const a = fp({ bars: 30, coffee: 20, nightlife: 10, restaurants: 5 }, { busy: 0.5 });
    expect(describeArea(a, GROUPS, BASELINE)).toEqual(standouts(a, GROUPS, BASELINE).map((k) => PHRASES[GROUPS[k]].lots));
  });
});

describe("describe", () => {
  it("names what stands out, then the character, at most four things", () => {
    const tags = describeArea(fp({ coffee: 40, bars: 40, restaurants: 20 }, { busy: 0.95, indie: 0.9, green: 0.3 }), GROUPS, BASELINE);
    expect(tags[0]).toBe(PHRASES.coffee.lots);
    expect(tags).toContain(PHRASES.bars.lots);
    expect(tags).toContain("Busy, lively streets");
    expect(tags.length).toBeLessThanOrEqual(4);
  });

  it("ignores standouts with only a handful of places", () => {
    const tags = describeArea(fp({ culture: 3, restaurants: 2 }), GROUPS, BASELINE);
    expect(tags).not.toContain(PHRASES.culture.lots);
  });

  it("calls quiet areas calm", () => {
    expect(describeArea(fp({ restaurants: 30 }, { busy: 0.1 }), GROUPS, BASELINE)).toContain("Calm and residential");
  });
});

describe("explain", () => {
  const source = fp({ coffee: 40, bars: 40, restaurants: 60, family: 20 }, { busy: 0.9 });

  it("lists what both areas have going for them", () => {
    const match = fp({ coffee: 35, bars: 45, restaurants: 60, family: 20 }, { busy: 0.85 });
    const e = explain(source, match, GROUPS, LABELS, BASELINE);
    expect(e.shared).toContain(PHRASES.coffee.lots);
    expect(e.shared).toContain(PHRASES.bars.lots);
    expect(e.shared).toContain("Busy, lively streets");
    expect(e.different).toEqual([]);
  });

  it("calls out clear differences, biggest first", () => {
    const match = fp({ coffee: 40, bars: 5, restaurants: 60, family: 20, culture: 40 }, { busy: 0.3 });
    const e = explain(source, match, GROUPS, LABELS, BASELINE);
    expect(e.different).toHaveLength(2);
    expect(e.different).toContain(`Fewer ${PHRASES.bars.short}`);
    expect(e.different).toContain("Quieter");
  });

  it("mentions schools less readily than bars", () => {
    const match = fp({ coffee: 40, bars: 10, restaurants: 60, family: 5 }, { busy: 0.9 });
    const e = explain(source, match, GROUPS, LABELS, BASELINE);
    expect(e.different[0]).toBe(`Fewer ${PHRASES.bars.short}`);
  });

  it("backs it up with real side-by-side counts", () => {
    const match = fp({ coffee: 12, bars: 30, restaurants: 50 });
    const e = explain(source, match, GROUPS, LABELS, BASELINE);
    expect(e.counts).toHaveLength(3);
    const coffee = e.counts.find((c) => c.id === "coffee")!;
    expect(coffee).toEqual({ id: "coffee", label: "COFFEE", source: 40, match: 12 });
  });
});

describe("wording", () => {
  it("has a phrase and a place kind for every group", () => {
    for (const g of GROUPS) {
      expect(PHRASES[g]).toBeDefined();
      expect(KIND[g]).toBeDefined();
    }
  });
});
