import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import { gwenLibDevGuard } from "../../scripts/lib-dev-guard.ts";

const vitePackageJson = fileURLToPath(new URL("../vite/package.json", import.meta.url));

export default defineConfig({
  plugins: [
    gwenLibDevGuard(vitePackageJson),
    dts({
      include: ["src"],
      outDir: "dist",
      rollupTypes: false,
      entryRoot: "src",
      pathsToAliases: false,
    }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        cli: resolve(__dirname, "src/cli.ts"),
        runtime: resolve(__dirname, "src/runtime.ts"),
        vitest: resolve(__dirname, "src/vitest.ts"),
        drawing: resolve(__dirname, "src/drawing.ts"),
        "drawing-page": resolve(__dirname, "src/drawing-page.ts"),
        hud: resolve(__dirname, "src/hud.ts"),
        "hud-page": resolve(__dirname, "src/hud-page.ts"),
        clock: resolve(__dirname, "src/clock.ts"),
        "clock-page": resolve(__dirname, "src/clock-page.ts"),
        backdrop: resolve(__dirname, "src/backdrop.ts"),
        "backdrop-page": resolve(__dirname, "src/backdrop-page.ts"),
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    target: "node18",
    rollupOptions: {
      external: [
        /^node:/,
        /^@gwenjs\//,
        /^#gwen\//,
        "typescript",
        "@arethetypeswrong/core",
        "publint",
        /^publint\//,
        "semver",
        "vitest",
        /^vitest\//,
      ],
      output: {
        banner(chunk) {
          return chunk.name === "cli" ? "#!/usr/bin/env node\n" : "";
        },
      },
    },
  },
});
