import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";
import { gwenLibDevGuard } from "../../scripts/lib-dev-guard.ts";
import { gwenVirtualTypes } from "./src/virtual-types.ts";

const vitePackageJson = fileURLToPath(new URL("./package.json", import.meta.url));

export default defineConfig({
  plugins: [
    gwenLibDevGuard(vitePackageJson),
    gwenVirtualTypes(),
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
        "scanners/index": resolve(__dirname, "src/scanners/index.ts"),
        "hmr/runtime": resolve(__dirname, "src/hmr/runtime.ts"),
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      // All deps are external — this is a Vite plugin, loaded by Vite itself
      external: (id) => !id.startsWith(".") && !id.startsWith("/"),
    },
    target: "node18",
  },
});
