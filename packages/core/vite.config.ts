import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, defineConfig } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";
import { gwenLibDevGuard } from "../../scripts/lib-dev-guard.ts";

/** Own build, so the light entry keeps the chunk graph it had without this file. */
function bridgeEntryBuild() {
  const bridgeEntry = { "bridge/index": resolve(__dirname, "src/bridge/index.ts") };
  return {
    name: "core-bridge-entry",
    apply: "build" as const,
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: "warn",
        build: {
          emptyOutDir: false,
          outDir: "dist",
          lib: { entry: bridgeEntry, formats: ["es"] },
          rollupOptions: {
            external: (id: string) =>
              id.startsWith("node:") ||
              id.startsWith("@gwenjs/") ||
              id === "../internal.js" ||
              id.endsWith("/src/internal.ts"),
            output: {
              entryFileNames: "[name].js",
              chunkFileNames: "chunks/bridge-[name].js",
            },
          },
        },
      });
      const built = resolve(__dirname, "dist/bridge/index.js");
      writeFileSync(
        built,
        readFileSync(built, "utf8").replace(/from "[^"]*internal\.js"/, 'from "../internal.js"'),
      );
    },
  };
}

const vitePackageJson = fileURLToPath(new URL("../vite/package.json", import.meta.url));

export default defineConfig({
  plugins: [
    gwenLibDevGuard(vitePackageJson),
    bridgeEntryBuild(),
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
        internal: resolve(__dirname, "src/internal.ts"),
        testing: resolve(__dirname, "src/testing.ts"),
        node: resolve(__dirname, "src/node.ts"),
        "system/index": resolve(__dirname, "src/system/index.ts"),
        "actor/index": resolve(__dirname, "src/actor/index.ts"),
        "scene/index": resolve(__dirname, "src/scene/index.ts"),
        "tween/index": resolve(__dirname, "src/tween/index.ts"),
        "system/module": resolve(__dirname, "src/system/module.ts"),
        "actor/module": resolve(__dirname, "src/actor/module.ts"),
        "scene/module": resolve(__dirname, "src/scene/module.ts"),
        "router/module": resolve(__dirname, "src/router/module.ts"),
        "tween/module": resolve(__dirname, "src/tween/module.ts"),
      },
      formats: ["es"],
    },
    rollupOptions: {
      external: (id) => id.startsWith("node:") || /^@gwenjs\//.test(id),
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name].js",
        // The slot lives in @gwenjs/kit. This chunk stays for useEngine / executeAsync.
        manualChunks(id) {
          const norm = id.replaceAll("\\", "/");
          if (norm.endsWith("/engine/context.ts")) return "engine-context";
          return undefined;
        },
      },
    },
  },
});
