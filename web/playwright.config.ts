import { defineConfig, devices } from "@playwright/test";

// Local: builds the app and serves it with `vite preview`.
// Deployed: BASE_URL=https://<user>.github.io/<repo>/ npm run e2e
const remote = process.env.BASE_URL;

// MapLibre needs WebGL; headless Chromium gets it from SwiftShader.
const gl = { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] };

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: remote ?? "http://localhost:4173/",
    launchOptions: gl,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 }, launchOptions: gl } },
    { name: "phone", use: { ...devices["Pixel 7"], launchOptions: gl } },
  ],
  webServer: remote
    ? undefined
    : {
        command: "npm run build && npm run preview",
        url: "http://localhost:4173/",
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
