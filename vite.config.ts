import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Puts the license of every package bundled into a script at its top, as a comment the minifier has
 * already passed: the bundle, and the `mdpt export` page that inlines it, carry the notices with them.
 */
function licenses(): Plugin {
  return {
    name: "mdpt-licenses",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const dirs = new Set(chunk.moduleIds.flatMap((id) => /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id)?.[1] ?? []));
        const notices = [...dirs].sort().map((dir) => {
          const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { name: string; version: string; license: string };
          const file = ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE"].map((name) => path.join(dir, name)).find((f) => existsSync(f));
          if (!file) throw new Error(`${pkg.name} has no license file to bundle with it.`);
          return `${pkg.name} ${pkg.version} (${pkg.license})\n\n${readFileSync(file, "utf8").trim().replaceAll("*/", "* /")}`;
        });
        if (notices.length) chunk.code = `/*! Third-party software in this file and its licenses:\n\n${notices.join("\n\n---\n\n")}\n*/\n${chunk.code}`;
      }
    },
  };
}

// One JS bundle and one stylesheet: `mdpt export` inlines both into a single offline HTML file.
export default defineConfig({
  root: "src/web",
  plugins: [react(), licenses()],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: 100_000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  // changeOrigin: `mdpt serve` answers only requests addressed to its own host and port.
  server: { proxy: { "/api": { target: "http://127.0.0.1:3000", changeOrigin: true } } },
});
