import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/package/**"],
    // Windows starts each CLI process several times slower, and many tests start dozens.
    testTimeout: process.platform === "win32" ? 60000 : 15000,
    hookTimeout: 60000,
    // Tests never read the developer's own user config (and its commons).
    env: { XDG_CONFIG_HOME: path.join(os.tmpdir(), "mdpt-test-no-user-config") },
  },
});
