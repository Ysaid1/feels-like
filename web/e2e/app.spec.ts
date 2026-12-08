import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const KREUZBERG_TO_LISBON = "#from=berlin&at=891f18b25b3ffff&name=Kreuzberg&to=lisbon";

async function open(page: Page, hash = "") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`./${hash}`);
  await expect(page.getByTestId("map")).toHaveAttribute("data-ready", "1");
  return errors;
}

const cards = (page: Page) => page.getByTestId("match-card");

/** Every numbered pin is inside the visible map, once the camera settles. */
async function expectPinsInView(page: Page) {
  const pins = page.getByRole("button", { name: /^Match \d:/ });
  await expect(pins).toHaveCount(3);
  await expect(async () => {
    const map = (await page.getByTestId("map").boundingBox())!;
    for (const pin of await pins.all()) {
      const b = (await pin.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(map.x);
      expect(b.y).toBeGreaterThanOrEqual(map.y);
      expect(b.x + b.width).toBeLessThanOrEqual(map.x + map.width);
      expect(b.y + b.height).toBeLessThanOrEqual(map.y + map.height);
    }
  }).toPass({ timeout: 10_000 });
}

test("landing page explains itself and waits for a neighborhood", async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByRole("heading", { name: "Feels Like", level: 1 })).toBeVisible();
  await expect(page.getByRole("combobox")).toBeVisible();
  await expect(page.getByRole("button", { name: /Kreuzberg · Berlin/ })).toBeVisible();
  // Destinations wait until there is something to compare.
  await expect(page.getByRole("button", { name: "Lisbon", exact: true })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("pick a neighborhood, pick a city, get three explained matches", async ({ page }) => {
  const errors = await open(page);
  await page.getByRole("button", { name: /Kreuzberg · Berlin/ }).click();
  const source = page.getByTestId("source");
  await expect(source).toContainText("places");
  await expect(source).toContainText("within a 10-minute walk of Kreuzberg");

  await page.getByRole("button", { name: "Lisbon", exact: true }).click();
  await expect(page.getByRole("heading", { name: "In Lisbon, Kreuzberg feels most like…" })).toBeVisible();
  await expect(cards(page)).toHaveCount(3);
  for (const card of await cards(page).all()) await expect(card).toContainText(/\d+%/);

  // The first card is open: real numbers, places around it, places to stay.
  const first = cards(page).first();
  await expect(first.getByRole("table")).toContainText("Kreuzberg");
  await expect(first).toContainText("Places to stay nearby");
  await expect(first.getByRole("link", { name: /See all hotels around here/ })).toHaveAttribute("href", /google\.com\/maps/);

  // Opening another card closes the first.
  await cards(page).nth(1).getByRole("button", { expanded: false }).click();
  await expect(cards(page).nth(1).getByRole("button", { expanded: true })).toBeVisible();
  await expect(first.getByRole("table")).toHaveCount(0);

  await expect(page).toHaveURL(/from=berlin&at=[0-9a-f]{15}&name=Kreuzberg&to=lisbon/);
  await expect(page).toHaveTitle("Kreuzberg → Lisbon · Feels Like");
  expect(errors).toEqual([]);
});

test("search works from the keyboard, accents optional", async ({ page }) => {
  await open(page);
  const box = page.getByRole("combobox");
  await box.fill("gracia");
  const options = page.getByRole("option");
  await expect(options.first()).toContainText("Gràcia");
  await expect(options.first()).toContainText("Barcelona");
  await box.press("Enter");
  await expect(page.getByTestId("source")).toContainText("Gràcia");
  await expect(box).toHaveValue("Gràcia, Barcelona");

  await box.fill("qqqqzz");
  await expect(page.getByRole("option")).toContainText("No neighborhood called");
  await box.press("Escape");
  await expect(box).toHaveValue("Gràcia, Barcelona");
});

test("a shared link opens straight to the results", async ({ page }) => {
  await open(page, KREUZBERG_TO_LISBON);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Lisbon", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Map legend")).toContainText("Similarity to Kreuzberg");
  await expectPinsInView(page);
});

test("the map comes back to the matches after adjusting the spot", async ({ page }) => {
  await open(page, KREUZBERG_TO_LISBON);
  await expectPinsInView(page);
  await page.getByRole("button", { name: "Adjust the spot on the map" }).click();
  await expect(page.getByRole("button", { name: /^Match \d:/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Show matches in Lisbon" }).click();
  await expectPinsInView(page);
});

test("what-matters-most chips re-rank and are kept in the link", async ({ page }) => {
  await open(page, KREUZBERG_TO_LISBON);
  await expect(cards(page)).toHaveCount(3);
  const nightlife = page.getByRole("button", { name: "Nightlife", exact: true });
  await nightlife.click();
  await expect(nightlife).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Everything" })).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(/focus=nightlife/);
  await expect(cards(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Everything" }).click();
  await expect(page).not.toHaveURL(/focus=/);
});

test("clicking the map shows how any spot compares", async ({ page, isMobile }) => {
  test.skip(isMobile, "covered on desktop; the phone map is small");
  await open(page, KREUZBERG_TO_LISBON);
  await expect(cards(page)).toHaveCount(3);
  await page.waitForTimeout(1500); // let the camera settle on the matches
  // A spot a little west of match 1, in central Lisbon.
  const pin = (await page.getByRole("button", { name: /^Match 1:/ }).boundingBox())!;
  await page.mouse.click(pin.x - 60, pin.y + 10);
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).first()).toContainText("The spot you clicked");
  await cards(page).first().getByRole("button", { name: "Remove the spot you clicked" }).click();
  await expect(cards(page)).toHaveCount(3);
});

test("the map outlines the best areas and keys them in the legend", async ({ page }) => {
  await open(page, KREUZBERG_TO_LISBON);
  const legend = page.getByLabel("Map legend");
  await expect(legend).toContainText("Closest match");
  await expect(legend).toContainText("Also similar");
  // One way to read the map, nothing to toggle.
  await expect(legend.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Match \d:/ })).toHaveCount(3);
});

test("still works when the street map can't be reached", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.abort());
  const errors = await open(page, KREUZBERG_TO_LISBON);
  await expect(page.getByTestId("map")).toHaveAttribute("data-basemap", "overture");
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByLabel("Map legend")).toContainText("Closest match");
  expect(errors).toEqual([]);
});

test("a shared link previews as a card, and the card is served", async ({ page, isMobile }) => {
  test.skip(isMobile, "same files on every device");
  await page.goto("./");
  const og = (key: string) => page.locator(`meta[property="${key}"]`).getAttribute("content");
  expect(await og("og:title")).toContain("Feels Like");
  expect(await og("og:image")).toMatch(/^https:\/\/.+\/og\.png$/);
  expect(await page.locator('meta[name="twitter:card"]').getAttribute("content")).toBe("summary_large_image");
  // The image ships with the site (locally, or on the deployed copy). Fetched
  // from the page, so it takes the browser's network path, like a visitor.
  const img = await page.evaluate(async () => {
    const r = await fetch("og.png", { cache: "no-store" });
    return { status: r.status, type: r.headers.get("content-type") };
  });
  expect(img).toEqual({ status: 200, type: "image/png" });
});

test("broken links fall back gracefully", async ({ page }) => {
  const errors = await open(page, "#from=atlantis&at=nope&to=lisbon&focus=teleporters");
  await expect(page.getByRole("combobox")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Lisbon", exact: true })).toBeDisabled();
  expect(errors).toEqual([]);
});

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .exclude(".maplibregl-canvas-container") // the WebGL canvas itself
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`);
}

test("has no detectable accessibility violations", async ({ page }) => {
  await open(page);
  expect(await axe(page)).toEqual([]);
  await open(page, KREUZBERG_TO_LISBON);
  await expect(cards(page)).toHaveCount(3);
  expect(await axe(page)).toEqual([]);
});
