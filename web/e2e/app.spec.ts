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
  await page.waitForTimeout(1500); // let the camera settle on Lisbon
  const map = page.getByTestId("map");
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.75);
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).first()).toContainText("The spot you clicked");
  await cards(page).first().getByRole("button", { name: "Remove the spot you clicked" }).click();
  await expect(cards(page)).toHaveCount(3);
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
