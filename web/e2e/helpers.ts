// Shared steps for the end-to-end tests.
import { expect, type Page } from "@playwright/test";

export const KREUZBERG_TO_LISBON = "#from=berlin&at=891f18b25b3ffff&name=Kreuzberg&to=lisbon";

export async function open(page: Page, hash = "") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`./${hash}`);
  await expect(page.getByTestId("map")).toHaveAttribute("data-ready", "1");
  return errors;
}

export const cards = (page: Page) => page.getByTestId("match-card");

/** Every numbered pin is inside the visible map, once the camera settles. */
export async function expectPinsInView(page: Page) {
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

/** Waits until the camera has stopped: no flight, and the view unchanged for a moment. */
export async function settle(page: Page) {
  const map = page.getByTestId("map");
  await expect(map).toHaveAttribute("data-flying", "0");
  const view = () => map.evaluate((el) => `${el.dataset.zoom}|${el.dataset.lat}`);
  await expect(async () => {
    const a = await view();
    await page.waitForTimeout(400);
    expect(await view()).toBe(a);
  }).toPass({ timeout: 15_000 });
}

/** Meters per screen pixel, as MapLibre draws them (512-pixel tiles). */
export const metersPerPixel = (zoom: number, lat: number) => (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
