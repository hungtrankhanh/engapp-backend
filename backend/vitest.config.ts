import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // HTML files are imported as text, as esbuild's "text" loader does in build.mjs.
  plugins: [
    {
      name: "html-as-text",
      enforce: "pre",
      load(id) {
        return id.endsWith(".html") ? `export default ${JSON.stringify(readFileSync(id, "utf8"))};` : null;
      },
    },
  ],
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    restoreMocks: true,
  },
});
