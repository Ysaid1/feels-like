// Where each numbered pin's name label goes: right of the pin if there's room,
// else left, else hidden, so labels never cover each other, another pin, or
// run off the map. Pins are placed in priority order (the open match first).

export type Side = "right" | "left" | "none";

export interface PinLabel {
  id: string;
  /** Pin center, in screen pixels relative to the map. */
  x: number;
  y: number;
  /** Label size in pixels. */
  w: number;
  h: number;
}

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Radius of a pin, and the gap between a pin and its label. */
export const PIN_R = 13;
export const LABEL_GAP = 4;

const overlaps = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

export function placeLabels(pins: PinLabel[], view: { w: number; h: number }, margin = 6): Record<string, Side> {
  const taken: Rect[] = pins.map((p) => ({ l: p.x - PIN_R, t: p.y - PIN_R, r: p.x + PIN_R, b: p.y + PIN_R }));
  const out: Record<string, Side> = {};
  for (const p of pins) {
    const t = p.y - p.h / 2;
    const b = p.y + p.h / 2;
    const options: [Side, Rect][] = [
      ["right", { l: p.x + PIN_R + LABEL_GAP, t, r: p.x + PIN_R + LABEL_GAP + p.w, b }],
      ["left", { l: p.x - PIN_R - LABEL_GAP - p.w, t, r: p.x - PIN_R - LABEL_GAP, b }],
    ];
    const fits = (r: Rect) =>
      r.l >= margin && r.t >= margin && r.r <= view.w - margin && r.b <= view.h - margin && !taken.some((o) => overlaps(r, o));
    const pick = options.find(([, r]) => fits(r));
    out[p.id] = pick ? pick[0] : "none";
    if (pick) taken.push(pick[1]);
  }
  return out;
}
