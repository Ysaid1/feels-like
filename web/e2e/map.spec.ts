// The map around the matches: the places near the open match, labeled pins,
// the original neighborhood at the same scale, and the flight between cities.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { cards, expectPinsInView, KREUZBERG_TO_LISBON, metersPerPixel, open, settle } from "./helpers";

const KREUZBERG = "#from=berlin&at=891f18b25b3ffff&name=Kreuzberg";
const map = (page: Page) => page.getByTestId("map");
const pins = (page: Page) => page.getByRole("button", { name: /^Match \d:/ });
const tip = (page: Page) => page.locator(".maplibregl-popup.map-tip:not(.map-place)");

/** Where on screen a popup points: its tip, offset 10 px from the spot it names. */
async function pointOf(popup: Locator) {
  const b = (await popup.boundingBox())!;
  const anchor = (await popup.getAttribute("class"))!.match(/maplibregl-popup-anchor-([a-z-]+)/)?.[1] ?? "bottom";
  const x = anchor.endsWith("left") ? b.x - 10 : anchor.endsWith("right") ? b.x + b.width + 10 : b.x + b.width / 2;
  const y = anchor.startsWith("top") ? b.y - 10 : anchor.startsWith("bottom") ? b.y + b.height + 10 : b.y + b.height / 2;
  return { x, y };
}

/** Records every value an attribute of the map takes, from now on. */
async function record(page: Page, attr: string) {
  await map(page).evaluate((el, name) => {
    const seen: string[] = [el.getAttribute(name) ?? ""];
    (window as unknown as Record<string, string[]>)[`seen:${name}`] = seen;
    new MutationObserver(() => {
      const v = el.getAttribute(name) ?? "";
      if (seen[seen.length - 1] !== v) seen.push(v);
    }).observe(el, { attributes: true, attributeFilter: [name] });
  }, attr);
  return () => page.evaluate((name) => (window as unknown as Record<string, string[]>)[`seen:${name}`], attr);
}

test("the places and places to stay around the open match are on the map", async ({ page, isMobile }) => {
  const errors = await open(page, KREUZBERG_TO_LISBON);
  await expect(cards(page)).toHaveCount(3);
  await expect.poll(async () => Number(await map(page).getAttribute("data-places"))).toBeGreaterThan(10);
  const stays = Number(await map(page).getAttribute("data-stays"));
  expect(stays).toBeGreaterThan(0);
  expect(stays).toBeLessThanOrEqual(15);

  const legend = page.getByLabel("Map legend");
  if (isMobile) {
    // The phone legend stays short; the cards list the same places.
    await expect(legend.getByText("Around the open match")).toBeHidden();
  } else {
    await expect(legend).toContainText("Around the open match");
    await expect(legend).toContainText("Places to stay");
    // The legend's colors are the original's standouts, also marked on its chips.
    const keyed = await page.getByTestId("source").locator(".dot-key").count();
    expect(keyed).toBeGreaterThan(0);
    await expect(legend.locator(".legend-places .dot:not(.dot-other)")).toHaveCount(keyed);
  }

  // Opening another match moves the dots to it.
  const before = await map(page).getAttribute("data-places");
  await cards(page).nth(2).getByRole("button", { expanded: false }).click();
  await expect.poll(() => map(page).getAttribute("data-places")).not.toBe(before);
  expect(errors).toEqual([]);
});

test("pointing at a place in a card finds it on the map, and its dot opens it", async ({ page, isMobile }) => {
  test.skip(isMobile, "pointing needs a mouse; on a phone the card links open the place");
  await open(page, KREUZBERG_TO_LISBON);
  await expectPinsInView(page);
  await settle(page);

  const item = cards(page).first().locator("section", { hasText: "Around here" }).getByRole("listitem").first();
  const name = (await item.getByRole("link").textContent())!;
  await item.hover();
  await expect(tip(page)).toContainText(`${name} · `);
  const dot = await pointOf(tip(page));
  await page.mouse.move(dot.x + 200, dot.y + 200); // off the card: the name goes
  await expect(tip(page)).toHaveCount(0);

  // The dot itself names the place under the pointer, and a click opens it.
  await page.mouse.move(dot.x, dot.y);
  await expect(tip(page)).toContainText(" · ");
  await page.mouse.click(dot.x, dot.y);
  const card = page.locator(".maplibregl-popup.map-place");
  await expect(card.locator("strong")).not.toBeEmpty();
  await expect(card.getByRole("link")).toHaveAttribute("href", /^https?:\/\//);
  await expect(card.getByRole("link")).toHaveText(/Open in Google Maps|See this place/);
});

test("each pin is labeled with its area and score, without overlapping", async ({ page, isMobile }) => {
  await open(page, KREUZBERG_TO_LISBON);
  await expectPinsInView(page);
  await settle(page);
  const names = await cards(page).locator(".card-name").allTextContents();
  for (const [k, pin] of (await pins(page).all()).entries()) {
    const tag = pin.locator(".pin-tag");
    await expect(tag).toHaveText(/^.+ · \d+%$/);
    const text = (await tag.textContent())!;
    expect(names[k]).toContain(text.split(" · ")[0]);
    // The label is for sighted readers; the pin's own name already says it.
    await expect(tag).toHaveAttribute("aria-hidden", "true");
  }
  // The open match is always labeled on a desktop map.
  if (!isMobile) await expect(pins(page).first()).not.toHaveAttribute("data-tag", "none");

  const boxes = [];
  for (const pin of await pins(page).all()) {
    if ((await pin.getAttribute("data-tag")) !== "none") boxes.push((await pin.locator(".pin-tag").boundingBox())!);
  }
  for (const [k, a] of boxes.entries()) {
    for (const b of boxes.slice(k + 1)) {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      expect(apart).toBe(true);
    }
  }
});

test("the original neighborhood is shown beside the matches, at the same scale", async ({ page, isMobile }) => {
  await open(page, KREUZBERG_TO_LISBON);
  await expectPinsInView(page);
  const inset = page.getByRole("region", { name: "Kreuzberg, Berlin, at the same scale" });
  if (isMobile) {
    // No room on a phone.
    await expect(inset).toHaveCount(0);
    return;
  }
  await expect(inset).toBeVisible();
  await expect(inset).toContainText("Kreuzberg, Berlin");
  await settle(page);

  // A block is as many pixels wide in both maps.
  const mainZoom = Number(await map(page).getAttribute("data-zoom"));
  const mainLat = Number(await map(page).getAttribute("data-lat"));
  const want = metersPerPixel(mainZoom, mainLat);
  await expect.poll(async () => Number(await page.getByTestId("inset").getAttribute("data-mpp")) / want).toBeCloseTo(1, 2);

  // Zooming the main map rescales the inset with it.
  await map(page).locator("canvas").first().focus();
  await page.keyboard.press("Minus");
  await settle(page);
  const z2 = Number(await map(page).getAttribute("data-zoom"));
  expect(z2).toBeLessThan(mainZoom);
  const want2 = metersPerPixel(z2, Number(await map(page).getAttribute("data-lat")));
  await expect.poll(async () => Number(await page.getByTestId("inset").getAttribute("data-mpp")) / want2).toBeCloseTo(1, 2);

  // It folds away, and comes back.
  await inset.getByRole("button", { name: "Hide Kreuzberg, Berlin" }).click();
  await expect(page.getByTestId("inset")).toHaveCount(0);
  await inset.getByRole("button", { name: "Show Kreuzberg, Berlin at the same scale" }).click();
  await expect(page.getByTestId("inset")).toBeVisible();

  // Folded stays folded, even after flying to another city.
  await inset.getByRole("button", { name: "Hide Kreuzberg, Berlin" }).click();
  await page.getByRole("button", { name: "Tokyo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "In Tokyo, Kreuzberg feels most like…" })).toBeVisible();
  await expect(map(page)).toHaveAttribute("data-flying", "1");
  await expect(map(page)).toHaveAttribute("data-flying", "0", { timeout: 20_000 });
  await expect(inset.getByRole("button", { name: "Show Kreuzberg, Berlin at the same scale" })).toBeVisible();
  await expect(page.getByTestId("inset")).toHaveCount(0);
});

test("no inset when the matches are in the original's own city", async ({ page }) => {
  await open(page, "#from=berlin&at=891f18b25b3ffff&name=Kreuzberg&to=berlin");
  await expectPinsInView(page);
  await expect(page.getByRole("region", { name: /same scale/ })).toHaveCount(0);
});

test("going to another city flies over the globe and lands on the matches", async ({ page }) => {
  const errors = await open(page, KREUZBERG);
  await settle(page);
  const flying = await record(page, "data-flying");
  await page.getByRole("button", { name: "Lisbon", exact: true }).click();
  await expect(map(page)).toHaveAttribute("data-flying", "1");
  await expect(map(page)).toHaveAttribute("data-flying", "0", { timeout: 20_000 });
  await expectPinsInView(page);
  expect(await flying()).toEqual(["0", "1", "0"]);
  expect(Math.abs(Number(await map(page).getAttribute("data-lat")) - 38.72)).toBeLessThan(0.2);
  expect(errors).toEqual([]);
});

test("with reduced motion, it goes straight there", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, KREUZBERG);
  await settle(page);
  const flying = await record(page, "data-flying");
  await page.getByRole("button", { name: "Lisbon", exact: true }).click();
  await expectPinsInView(page);
  await settle(page);
  expect(await flying()).toEqual(["0"]);
});

test("moving within a city doesn't fly", async ({ page }) => {
  await open(page, KREUZBERG);
  await settle(page);
  const flying = await record(page, "data-flying");
  await page.getByRole("button", { name: "Elsewhere in Berlin" }).click();
  await expectPinsInView(page);
  await settle(page);
  expect(await flying()).toEqual(["0"]);
});
