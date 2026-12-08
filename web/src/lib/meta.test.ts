// The link preview: the tags crawlers read, and the image they point at.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SITE = "https://ysaid1.github.io/feels-like/";
const html = readFileSync(fileURLToPath(new URL("../../index.html", import.meta.url)), "utf8");
const png = readFileSync(fileURLToPath(new URL("../../public/og.png", import.meta.url)));

function meta(key: string): string | null {
  const m = new RegExp(`<meta (?:property|name)="${key.replace(/[.:]/g, "\\$&")}" content="([^"]*)"`).exec(html);
  return m ? m[1] : null;
}

describe("link preview", () => {
  it("has the Open Graph and Twitter tags", () => {
    for (const key of ["og:title", "og:description", "og:image", "og:image:alt", "og:url", "twitter:card", "twitter:image"]) {
      expect(meta(key), key).toBeTruthy();
    }
    expect(meta("twitter:card")).toBe("summary_large_image");
  });

  it("points crawlers at absolute URLs on the live site", () => {
    expect(meta("og:url")).toBe(SITE);
    expect(meta("og:image")).toBe(`${SITE}og.png`);
    expect(meta("twitter:image")).toBe(`${SITE}og.png`);
  });

  it("ships the image it points at, at the size it declares", () => {
    // PNG signature, then the IHDR chunk: width and height as big-endian u32s.
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(meta("og:image:width")).toBe("1200");
    expect(meta("og:image:height")).toBe("630");
    expect(png.length).toBeLessThan(1_000_000); // well under every platform's limit
  });
});
