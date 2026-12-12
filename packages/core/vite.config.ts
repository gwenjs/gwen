import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { resolve } from "path";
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
        "bridge/index": resolve(__dirname, "src/bridge/index.ts"),
        bootstrap: resolve(__dirname, "src/bootstrap.ts"),
        "hmr-entry": resolve(__dirname, "src/hmr-entry.ts"),
        testing: resolve(__dirname, "src/testing.ts"),
        node: resolve(__dirname, "src/node.ts"),
        "system-entry": resolve(__dirname, "src/system-entry.ts"),
        "actor-entry": resolve(__dirname, "src/actor-entry.ts"),
        "scene-entry": resolve(__dirname, "src/scene-entry.ts"),
        "tween-entry": resolve(__dirname, "src/tween-entry.ts"),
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
        // The slot lives in @gwenjs/kit. This chunk stays for requireEngine / executeAsync.
        manualChunks(id) {
          const norm = id.replaceAll("\\", "/");
          if (norm.endsWith("/engine/context.ts")) return "engine-context";
          return undefined;
        },
      },
    },
  },
});
