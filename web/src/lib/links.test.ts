import { describe, expect, it } from "vitest";
import { scoreColor, scoreWords, SCORE_STOPS } from "./colors";
import { hotelsNear, mapsSearch, safeWebsite } from "./links";

describe("safeWebsite", () => {
  it("keeps http(s) links and adds a missing scheme", () => {
    expect(safeWebsite("https://hotel.example/rooms")).toBe("https://hotel.example/rooms");
    expect(safeWebsite("http://hotel.example")).toBe("http://hotel.example/");
    expect(safeWebsite("www.hotel.example")).toBe("https://www.hotel.example/");
  });

  it("refuses anything that isn't a web page", () => {
    expect(safeWebsite("javascript:alert(1)")).toBeNull();
    expect(safeWebsite("mailto:a@b.example")).toBeNull();
    expect(safeWebsite("ftp://files.example")).toBeNull();
    expect(safeWebsite("not a url")).toBeNull();
    expect(safeWebsite("")).toBeNull();
    expect(safeWebsite(null)).toBeNull();
  });
});

describe("map links", () => {
  it("searches by name and city", () => {
    expect(mapsSearch("Café Bleu, Paris")).toBe("https://www.google.com/maps/search/?api=1&query=Caf%C3%A9%20Bleu%2C%20Paris");
  });
  it("looks for hotels around a point", () => {
    expect(hotelsNear([2.35, 48.85])).toBe("https://www.google.com/maps/search/hotels/@48.85000,2.35000,16z");
  });
});

describe("score colors", () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  it("gets darker as similarity grows (one hue, light to dark)", () => {
    let prev = Infinity;
    for (let s = 0; s <= 100; s += 5) {
      const l = lum(scoreColor(s));
      expect(l).toBeLessThanOrEqual(prev + 1e-9);
      prev = l;
    }
  });

  it("matches the map's stops exactly", () => {
    for (const [s, c] of SCORE_STOPS) expect(scoreColor(s)).toBe(c);
  });

  it("puts a score into words", () => {
    expect(scoreWords(85)).toBe("Very similar");
    expect(scoreWords(74)).toBe("Similar");
    expect(scoreWords(61)).toBe("Somewhat similar");
    expect(scoreWords(30)).toBe("Loosely similar");
  });
});
