// Starting from anywhere (an address, a street, a place, coordinates, your
// location) and checking places in the destination (addresses, hotels, map
// links, pasted lists), all from Overture data with no geocoding service.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { cards, KREUZBERG_TO_LISBON, open } from "./helpers";

const sourceBox = (page: Page) => page.getByRole("combobox", { name: /neighborhood, an address or a place/ });
const checkBox = (page: Page) => page.getByRole("combobox", { name: /^Check a place in/ });
const checks = (page: Page) => page.getByTestId("check-card");
const notice = (page: Page) => page.locator(".notice");

/** Paste text into a box the way a browser does, newlines and all. */
async function paste(box: ReturnType<typeof checkBox>, text: string) {
  await box.focus();
  await box.evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test.describe("start from anywhere", () => {
  test("an address: suggested as one, pinned on the map, kept in the link", async ({ page }) => {
    const errors = await open(page);
    await sourceBox(page).fill("Oranienstraße 12, Berlin");
    const first = page.getByRole("option").first();
    await expect(first).toContainText("Oranienstraße 12");
    await expect(first).toContainText("Address");
    await expect(first).toContainText("Kreuzberg, Berlin");
    await sourceBox(page).press("Enter");

    await expect(page.getByTestId("source")).toContainText("within a 10-minute walk of Oranienstraße 12");
    await expect(sourceBox(page)).toHaveValue("Oranienstraße 12, Berlin");
    await expect(page).toHaveURL(/name=Oranienstra%C3%9Fe\+12&pt=52\.\d{5}%2C13\.\d{5}/);
    const pin = page.getByRole("button", { name: "Oranienstraße 12: where you started" });
    await expect(pin).toBeVisible();

    // The link brings the same pin back.
    await page.reload();
    await expect(page.getByTestId("map")).toHaveAttribute("data-ready", "1");
    await expect(page.getByRole("button", { name: "Oranienstraße 12: where you started" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("an address copied with its postcode and country", async ({ page }) => {
    await open(page);
    await sourceBox(page).fill("350 5th Ave, New York, NY 10118, USA");
    await expect(page.getByRole("option").first()).toContainText("350 5th Avenue");
    await sourceBox(page).press("Enter");
    await expect(page.getByTestId("source")).toContainText("within a 10-minute walk of 350 5th Avenue");
  });

  test("a street in a city without house numbers, by neighborhood", async ({ page }) => {
    await open(page);
    await sourceBox(page).fill("Abbey Road, London");
    const option = page.getByRole("option").filter({ hasText: "St. John's Wood" }).filter({ hasText: "Street" });
    await expect(option).toHaveCount(1);
    await option.click();
    await expect(page.getByTestId("source")).toContainText("within a 10-minute walk of Abbey Road");
    await expect(page).toHaveURL(/from=london/);
  });

  test("coordinates or a map link", async ({ page }) => {
    await open(page);
    await sourceBox(page).fill("https://www.google.com/maps/@38.7118,-9.1305,17z");
    await expect(page.getByRole("option").first()).toContainText("Map point");
    await sourceBox(page).press("Enter");
    // Named after the neighborhood it's in.
    await expect(page.getByTestId("source")).toContainText("places within a 10-minute walk of");
    await expect(page).toHaveURL(/from=lisbon&at=[0-9a-f]{15}&pt=38\.71180%2C-9\.13050/);
  });

  test("an address without a city asks for one", async ({ page }) => {
    await open(page);
    await sourceBox(page).fill("12 Something Street");
    await expect(page.getByRole("option")).toContainText("add the city");
  });

  test("a point outside our cities says how far the nearest is", async ({ page }) => {
    await open(page);
    await sourceBox(page).fill("53.55, 9.99");
    await expect(page.getByRole("option")).toContainText(/That point is about 2\d0 km from Berlin/);
  });

  test.describe("your location, inside a city", () => {
    test.use({ geolocation: { latitude: 52.4986, longitude: 13.4233 }, permissions: ["geolocation"] });
    test("starts from where you are", async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: "Use my location" }).click();
      await expect(page.getByTestId("source")).toContainText("places within a 10-minute walk of");
      await expect(page).toHaveURL(/from=berlin&at=[0-9a-f]{15}&pt=52\.49860%2C13\.42330/);
      await expect(page.getByRole("button", { name: /: where you started$/ })).toBeVisible();
    });
  });

  test.describe("your location, far from our cities", () => {
    test.use({ geolocation: { latitude: 53.55, longitude: 9.99 }, permissions: ["geolocation"] });
    test("says how far the nearest city is", async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: "Use my location" }).click();
      await expect(notice(page)).toContainText(/You're about 2\d0 km from Berlin/);
      await expect(page.getByTestId("source")).toHaveCount(0);
    });
  });

  test.describe("your location, not allowed", () => {
    test.use({ permissions: [] });
    test("says so, and points to the search", async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: "Use my location" }).click();
      await expect(notice(page)).toContainText(/Search an address or a neighborhood instead/);
      await expect(page.getByRole("button", { name: "Use my location" })).toBeEnabled();
    });
  });
});

test.describe("check a place in the destination", () => {
  test("by address and by hotel name: scored, pinned, lettered and in the link", async ({ page }) => {
    const errors = await open(page, KREUZBERG_TO_LISBON);
    await expect(cards(page)).toHaveCount(3);

    await checkBox(page).fill("Rua Augusta 100");
    const option = page.getByRole("option").first();
    await expect(option).toContainText("Rua Augusta, 100");
    await expect(option).toContainText("Address");
    await checkBox(page).press("Enter");

    const a = checks(page).first();
    await expect(a).toContainText("Rua Augusta, 100");
    await expect(a).toContainText(/More like Kreuzberg than \d+% of Lisbon/);
    await expect(a).toContainText(/\d+%/);
    await expect(a).toContainText(/from match \d|Right by match \d/);
    // Open, with the same breakdown as a match.
    await expect(a.getByRole("table")).toContainText("Kreuzberg");
    await expect(page.getByRole("button", { name: /^Checking A: Rua Augusta, 100, \d+% similar$/ })).toBeVisible();
    await expect(page.getByLabel("Map legend")).toContainText("Places you're checking");
    await expect(page).toHaveURL(/&check=38\.\d{5}%2C-9\.\d{5}%2CRua\+Augusta%2C\+100/);

    await checkBox(page).fill("hyatt regency");
    await expect(page.getByRole("option").first()).toContainText("Place to stay");
    await checkBox(page).press("Enter");
    await expect(checks(page)).toHaveCount(2);
    await expect(checks(page).nth(1)).toContainText(/Hyatt Regency/);
    await expect(page.getByRole("button", { name: /^Checking B: Hyatt Regency/ })).toBeVisible();

    // Checking the same place again just shows it.
    await checkBox(page).fill("Rua Augusta 100");
    await checkBox(page).press("Enter");
    await expect(checks(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test("a pasted list is checked line by line", async ({ page }) => {
    await open(page, KREUZBERG_TO_LISBON);
    await expect(cards(page)).toHaveCount(3);
    await paste(checkBox(page), "Rua Augusta 100\nHyatt Regency Lisboa\n38.7139, -9.1335\nzzqq nowhere at all\n");
    await expect(checks(page)).toHaveCount(3);
    await expect(checks(page).nth(2)).toContainText(/Map pin in/);
    await expect(notice(page)).toContainText("Couldn't place 1 of 4: “zzqq nowhere at all”.");
    await expect(page.getByRole("button", { name: /^Checking [ABC]:/ })).toHaveCount(3);
  });

  test("at most five, and the box says so", async ({ page }) => {
    await open(page, KREUZBERG_TO_LISBON);
    await expect(cards(page)).toHaveCount(3);
    await paste(checkBox(page), ["38.7104, -9.1381", "38.7139, -9.1335", "38.7155, -9.1410", "38.7210, -9.1460", "38.7250, -9.1500", "38.7300, -9.1400"].join("\n"));
    await expect(checks(page)).toHaveCount(5);
    await expect(notice(page)).toContainText("Only 5 places can be checked at once.");
    await expect(checkBox(page)).toBeDisabled();
  });

  test("a place in another city isn't checked here", async ({ page }) => {
    await open(page, KREUZBERG_TO_LISBON);
    await expect(cards(page)).toHaveCount(3);
    await checkBox(page).fill("Oranienstraße 12, Berlin");
    await expect(page.getByRole("option")).toContainText("That's in Berlin. Only places in Lisbon can be checked here.");
    await checkBox(page).fill("https://www.airbnb.com/rooms/12345");
    await expect(page.getByRole("option")).toContainText("That link doesn't say where the place is.");
  });

  test("a shared link opens with its checks; they can be removed, and go with the destination", async ({ page }) => {
    const errors = await open(page, `${KREUZBERG_TO_LISBON}&check=38.71100,-9.13780,Rua%20Augusta,%20100&check=38.71390,-9.13350,The%20flat`);
    await expect(checks(page)).toHaveCount(2);
    await expect(checks(page).first()).toContainText("Rua Augusta, 100");
    await expect(page.getByRole("button", { name: /^Checking B: The flat/ })).toBeVisible();

    await checks(page).first().getByRole("button", { name: "Stop checking Rua Augusta, 100" }).click();
    await expect(checks(page)).toHaveCount(1);
    await expect(checks(page).first()).toContainText("The flat");
    await expect(page).not.toHaveURL(/Rua/);
    // The remaining one is now A.
    await expect(page.getByRole("button", { name: /^Checking A: The flat/ })).toBeVisible();

    await page.getByRole("button", { name: "Barcelona", exact: true }).click();
    await expect(page.getByRole("heading", { name: "In Barcelona, Kreuzberg feels most like…" })).toBeVisible();
    await expect(checks(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/check=/);
    expect(errors).toEqual([]);
  });

  test("has no detectable accessibility violations with places checked", async ({ page }) => {
    await open(page, `${KREUZBERG_TO_LISBON}&check=38.71100,-9.13780,Rua%20Augusta,%20100`);
    await expect(checks(page)).toHaveCount(1);
    await checkBox(page).fill("rua aug");
    await expect(page.getByRole("option").first()).toBeVisible();
    const results = await new AxeBuilder({ page }).exclude(".maplibregl-canvas-container").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  });
});
