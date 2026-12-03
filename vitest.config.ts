import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 15000,
    hookTimeout: 60000,
    // Tests never read the developer's own user config (and its commons).
    env: { XDG_CONFIG_HOME: path.join(os.tmpdir(), "mdpt-test-no-user-config") },
  },
});
