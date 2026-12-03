import { defineConfig } from "vitest/config";

// The packaging test (npm run test:package): builds, packs and installs mdpt, so it runs apart from npm test.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/package/**/*.test.ts"],
    testTimeout: 60000,
    hookTimeout: 300000,
  },
});
