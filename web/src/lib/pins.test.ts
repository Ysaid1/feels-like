import { describe, expect, it } from "vitest";
import { LABEL_GAP, PIN_R, placeLabels, type PinLabel, type Side } from "./pins";

const view = { w: 800, h: 600 };
const pin = (id: string, x: number, y: number, w = 120, h = 22): PinLabel => ({ id, x, y, w, h });

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}
const labelRect = (p: PinLabel, side: Side): Rect | null =>
  side === "none"
    ? null
    : side === "right"
      ? { l: p.x + PIN_R + LABEL_GAP, t: p.y - p.h / 2, r: p.x + PIN_R + LABEL_GAP + p.w, b: p.y + p.h / 2 }
      : { l: p.x - PIN_R - LABEL_GAP - p.w, t: p.y - p.h / 2, r: p.x - PIN_R - LABEL_GAP, b: p.y + p.h / 2 };
const pinRect = (p: PinLabel): Rect => ({ l: p.x - PIN_R, t: p.y - PIN_R, r: p.x + PIN_R, b: p.y + PIN_R });
const overlaps = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

describe("placeLabels", () => {
  it("puts a lone label to the right of its pin", () => {
    expect(placeLabels([pin("a", 400, 300)], view)).toEqual({ a: "right" });
  });

  it("flips a label left at the right edge, and hides it when neither side fits", () => {
    expect(placeLabels([pin("a", 750, 300)], view)).toEqual({ a: "left" });
    expect(placeLabels([pin("a", 100, 300)], { w: 200, h: 600 })).toEqual({ a: "none" });
    // Too close to the top or bottom for the label's height.
    expect(placeLabels([pin("a", 400, 8)], view)).toEqual({ a: "none" });
  });

  it("never covers another pin", () => {
    // b sits where a's right-hand label would go, so a's label goes left.
    expect(placeLabels([pin("a", 300, 300), pin("b", 360, 300)], view)).toEqual({ a: "left", b: "right" });
  });

  it("gives the first pin (the open match) first pick", () => {
    // Stacked pins whose labels would collide: whichever comes second gives way.
    expect(placeLabels([pin("first", 300, 300), pin("second", 300, 310)], view)).toEqual({ first: "right", second: "left" });
    expect(placeLabels([pin("second", 300, 310), pin("first", 300, 300)], view)).toEqual({ second: "right", first: "left" });
  });

  it("hides a label that has nowhere to go rather than overlap", () => {
    const crowd = [pin("a", 400, 300), pin("b", 400, 306), pin("c", 400, 312)];
    expect(placeLabels(crowd, view)).toEqual({ a: "right", b: "left", c: "none" });
  });

  it("whatever the layout, no label overlaps a pin or another label, or leaves the map", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 300; trial++) {
      const pins = Array.from({ length: 2 + Math.floor(rand() * 5) }, (_, k) =>
        pin(String(k), rand() * view.w, rand() * view.h, 60 + rand() * 120, 20),
      );
      const sides = placeLabels(pins, view);
      const labels = pins.map((p) => labelRect(p, sides[p.id])).filter((r): r is Rect => r !== null);
      for (const [k, a] of labels.entries()) {
        expect(a.l >= 6 && a.t >= 6 && a.r <= view.w - 6 && a.b <= view.h - 6).toBe(true);
        expect(pins.some((p) => overlaps(a, pinRect(p)))).toBe(false);
        expect(labels.slice(k + 1).some((b) => overlaps(a, b))).toBe(false);
      }
    }
  });
});
