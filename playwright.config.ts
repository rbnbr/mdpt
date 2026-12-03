import { defineConfig } from "@playwright/test";

// The viewer spec starts its own read-only server on a free port against a temporary demo
// project; run `npm run build` first (`npm run test:browser` does both).
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 30000,
  reporter: "list",
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
  },
});
