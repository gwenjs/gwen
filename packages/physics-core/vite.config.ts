import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";
import { gwenLibDevGuard } from "../../scripts/lib-dev-guard.ts";
import { gwenLibErrorCodes } from "../../scripts/lib-error-codes.ts";

const vitePackageJson = fileURLToPath(new URL("../vite/package.json", import.meta.url));

export default defineConfig({
  plugins: [
    gwenLibDevGuard(vitePackageJson),
    gwenLibErrorCodes(resolve(__dirname, "src/errors.generated.ts")),
    dts({
      include: ["src"],
      outDir: "dist",
      rollupTypes: false,
      entryRoot: "src",
      pathsToAliases: false,
      // A declaration names the engine through its package entry, not the `#gwen/<x>` build id
      // (a consumer has no such id). `@gwenjs/core` stays a peer; the built `.js` keeps `#gwen/<x>`.
      beforeWriteFile: (filePath, content) => ({
        filePath,
        content: content.replace(/#gwen\/([a-z]+)/g, (_id, entry: string) =>
          entry === "core" ? "@gwenjs/core" : `@gwenjs/core/${entry}`,
        ),
      }),
    }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        "module/index": resolve(__dirname, "src/module/index.ts"),
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: [/^@gwenjs\//, /^#gwen\/(core|system|actor)$/],
    },
  },
});
