/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served from https://<user>.github.io/<repo>/ in production, so assets must be relative.
export default defineConfig({
  base: "./",
  plugins: [react()],
  // One bundle: MapLibre GL is most of it (~1 MB, ~280 KB gzipped) and is
  // needed on first paint anyway, so splitting it would only add a request.
  build: { target: "es2022", sourcemap: true, chunkSizeWarningLimit: 1600 },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
    testTimeout: 60_000,
  },
});
