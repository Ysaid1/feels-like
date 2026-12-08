// Regenerates the two images that show the app outside the app:
//   docs/screenshot-desktop.png  the README screenshot (1400×900 @2x)
//   web/public/og.png            the 1200×630 link-preview card
// Both use the real app on a real comparison (Kreuzberg → Lisbon).
//
// Usage: npm run build && npm run preview   (in another terminal)
//        npm run images                     (BASE=<url> to point elsewhere)
// The card is set in Inter when it's installed, otherwise the system sans.
// If Python with Pillow is around, both PNGs are then reduced to 256 colors,
// which halves them with no visible change (flat map colors, solid text).
import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE ?? "http://localhost:4173/";
const LINK = "#from=berlin&at=891f18b25b3ffff&name=Kreuzberg&to=lisbon";
// The text on the card; readme.test.ts checks it against the app's answer.
const FROM = "Kreuzberg, Berlin";
const TO = "Lisbon";
const TOP = [
  ["São Bento", 79],
  ["Santo Amaro", 73],
  ["Graça", 73],
];

const out = (p) => fileURLToPath(new URL(p, import.meta.url));
// MapLibre needs WebGL; headless Chromium gets it from SwiftShader.
const gl = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

async function openComparison(browser, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  await page.goto(BASE + LINK);
  await page.waitForSelector('[data-testid="map"][data-ready="1"]');
  await page.waitForSelector('[data-testid="match-card"]');
  await page.waitForTimeout(6000); // the camera frames the matches, tiles load
  return page;
}

// Quantize in place; a missing Python or Pillow just leaves the full-color files.
const QUANTIZE = `
import sys
from PIL import Image
for path in sys.argv[1:]:
    im = Image.open(path).convert("RGB")
    im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)
`;
function shrink(paths) {
  const r = spawnSync("python3", ["-c", QUANTIZE, ...paths], { stdio: "inherit" });
  if (r.status !== 0) console.warn("(skipped shrinking the PNGs: needs python3 with Pillow)");
}

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function card(mapPng) {
  const rows = TOP.map(
    ([name, score], i) => `<li><span class="n">${i + 1}</span>${escape(name)}<span class="s">${score}%</span></li>`,
  ).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1200px; height: 630px; overflow: hidden; }
  body { display: flex; background: #fbfaf8; color: #191919; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
  .left { width: 500px; padding: 50px 40px 44px 52px; display: flex; flex-direction: column; border-right: 1px solid #e4e1db; }
  .brand { display: flex; align-items: center; gap: 12px; font-size: 27px; font-weight: 700; letter-spacing: -0.01em; }
  .brand svg { width: 36px; height: 36px; }
  h1 { margin-top: 38px; font-size: 42px; line-height: 1.08; font-weight: 700; letter-spacing: -0.025em; }
  .eg { margin-top: 36px; font-size: 19px; color: #555350; }
  .eg b { color: #191919; font-weight: 600; }
  ol { list-style: none; margin-top: 14px; display: grid; gap: 10px; }
  li { display: flex; align-items: center; gap: 12px; font-size: 21px; font-weight: 600; }
  .n { width: 30px; height: 30px; border-radius: 50%; background: #191919; color: #fff; font-size: 15px; font-weight: 700;
       display: grid; place-items: center; box-shadow: 0 0 0 2px #fff, 0 0 0 3px #191919; }
  .s { margin-left: auto; font-variant-numeric: tabular-nums; color: #1757ac; }
  .foot { margin-top: auto; font-size: 17px; color: #6b6863; }
  .right { flex: 1; background: url(data:image/png;base64,${mapPng.toString("base64")}) center / cover no-repeat; }
</style></head><body>
  <div class="left">
    <div class="brand">
      <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2l12 7v14l-12 7-12-7V9z" fill="#257de0"/><path d="M16 9l6 3.5v7L16 23l-6-3.5v-7z" fill="#fff"/></svg>
      Feels Like
    </div>
    <h1>Find your<br>neighborhood’s twin<br>in another city</h1>
    <p class="eg">Like <b>${escape(FROM)}</b>, in <b>${escape(TO)}</b>:</p>
    <ol>${rows}</ol>
    <p class="foot">20 cities · built on Overture Maps open data</p>
  </div>
  <div class="right"></div>
</body></html>`;
}

const browser = await chromium.launch({ args: gl });
try {
  // 1. The README screenshot.
  const desk = await openComparison(browser, { width: 1400, height: 900 });
  await desk.screenshot({ path: out("../../docs/screenshot-desktop.png") });

  // 2. The map alone at the card's size (700×630, the panel is 420 wide),
  //    without the legend or zoom buttons; the attribution stays.
  const mapPage = await openComparison(browser, { width: 1120, height: 630 });
  await mapPage.addStyleTag({ content: ".legend, .maplibregl-ctrl-top-right { display: none !important; }" });
  await mapPage.waitForTimeout(300);
  const mapPng = await mapPage.locator('[data-testid="map"]').screenshot();

  // 3. The card, at exactly 1200×630.
  const cardPage = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await cardPage.setContent(card(mapPng), { waitUntil: "load" });
  await cardPage.evaluate(() => document.fonts.ready);
  await cardPage.screenshot({ path: out("../public/og.png") });

  shrink([out("../../docs/screenshot-desktop.png"), out("../public/og.png")]);
  console.log("wrote docs/screenshot-desktop.png and web/public/og.png");
} finally {
  await browser.close();
}
