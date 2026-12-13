import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";
import { gwenLibDevGuard } from "../../scripts/lib-dev-guard.ts";

const bvhWasm = fileURLToPath(new URL("wasm/bvh/gwen_core_bg.wasm", import.meta.url));

/** Stands for the wasm URL in the worker source until `renderChunk` writes the emitted file name. */
const WASM_URL = "__GWEN_BVH_WASM_URL__";

const WASM_REFERENCE =
  /new URL\((["'])(?:[./]*wasm\/bvh\/)?gwen_core_bg\.wasm\1, import\.meta\.url\)/g;

/**
 * Lib mode of Vite inlines every asset a module reaches with `new URL(file, import.meta.url)`, so
 * the packaged BVH worker would carry its 1.5 MB wasm as a `data:` URL and an app build would find
 * no file to emit. This plugin of the worker build emits the wasm as a file next to the worker and
 * writes a plain `new URL("./<file>", import.meta.url)`, which an app build emits in its turn.
 */
function bvhWasmFile(): Plugin {
  let reference = "";
  return {
    name: "physics3d:bvh-wasm-file",
    enforce: "pre",
    buildStart() {
      reference = this.emitFile({
        type: "asset",
        name: "gwen_core_bg.wasm",
        source: readFileSync(bvhWasm),
      });
    },
    transform(code) {
      const replaced = code.replace(WASM_REFERENCE, `new URL(${WASM_URL}, import.meta.url)`);
      return replaced === code ? null : replaced;
    },
    renderChunk(code, chunk) {
      if (!code.includes(WASM_URL)) return null;
      const file = this.getFileName(reference);
      const dir = chunk.fileName.includes("/")
        ? chunk.fileName.slice(0, chunk.fileName.lastIndexOf("/") + 1)
        : "";
      const relative = file.startsWith(dir) ? file.slice(dir.length) : `/${file}`;
      return code.replaceAll(WASM_URL, JSON.stringify(`./${relative}`));
    },
  };
}

/** What lib mode writes for the worker URL: an absolute path and `@vite-ignore`, which no app build follows. */
const WORKER_REFERENCE =
  /new URL\(\s*\/\* @vite-ignore \*\/\s*"\/(assets\/bvh-worker-[^"]+\.js)",\s*"" \+ import\.meta\.url\s*\)/g;

/**
 * Writes the worker URL of the packaged build as `new URL("./assets/<worker>.js", import.meta.url)`, the
 * form an app build bundles as a worker (and from which it emits the wasm the worker references).
 */
function bvhWorkerUrl(): Plugin {
  return {
    name: "physics3d:bvh-worker-url",
    renderChunk(code, chunk) {
      const depth = chunk.fileName.split("/").length - 1;
      const prefix = depth === 0 ? "./" : "../".repeat(depth);
      const replaced = code.replace(
        WORKER_REFERENCE,
        (_match, file: string) => `new URL(${JSON.stringify(prefix + file)}, import.meta.url)`,
      );
      return replaced === code ? null : replaced;
    },
  };
}

const vitePackageJson = fileURLToPath(new URL("../vite/package.json", import.meta.url));

export default defineConfig({
  plugins: [
    gwenLibDevGuard(vitePackageJson),
    bvhWorkerUrl(),
    dts({
      include: ["src"],
      exclude: ["wasm", "src/entity-id.negative.ts"],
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
  // ES format keeps `import.meta.url` in the worker: an iife worker reads `self.location.href`, which an
  // app build does not recognize as an asset reference.
  worker: { format: "es", plugins: () => [bvhWasmFile()] },
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        module: resolve(__dirname, "src/module.ts"),
        internal: resolve(__dirname, "src/internal.ts"),
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: (id) => !id.startsWith(".") && !id.startsWith("/"),
    },
  },
});
