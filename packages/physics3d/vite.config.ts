import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";
import { gwenLibDevGuard } from "../../scripts/lib-dev-guard.ts";
import { gwenLibErrorCodes } from "../../scripts/lib-error-codes.ts";

const bvhWasm = fileURLToPath(new URL("wasm/bvh/gwen_core_bg.wasm", import.meta.url));

/** Stands for the wasm URL in the worker source until `renderChunk` writes the emitted file name. */
const WASM_URL = "__GWEN_BVH_WASM_URL__";

/** The URL of output file `to` from output file `from`, as `new URL(url, import.meta.url)` reads it. */
function relativeUrl(from: string, to: string): string {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith(".") ? path : `./${path}`;
}

const WASM_REFERENCE =
  /new URL\((["'])(?:[./]*wasm\/bvh\/)?gwen_core_bg\.wasm\1, import\.meta\.url\)/g;

/**
 * Lib mode inlines every `new URL(file, import.meta.url)` asset, so the worker would carry its wasm as
 * a `data:` URL. This worker-build plugin emits the wasm as a file next to the worker and writes a plain
 * `new URL("./<file>", import.meta.url)`, which an app build emits in its turn.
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
      const url = relativeUrl(chunk.fileName, this.getFileName(reference));
      return code.replaceAll(WASM_URL, JSON.stringify(url));
    },
  };
}

/** What lib mode writes for the worker URL: an absolute path and `@vite-ignore`, which no app build follows. */
const WORKER_REFERENCE =
  /new URL\(\s*\/\* @vite-ignore \*\/\s*"\/(assets\/bvh-worker-[^"]+\.js)",\s*"" \+ import\.meta\.url\s*\)/g;

/** Writes the worker URL as `new URL("./assets/<worker>.js", import.meta.url)`, the form an app build bundles. */
function bvhWorkerUrl(): Plugin {
  return {
    name: "physics3d:bvh-worker-url",
    renderChunk(code, chunk) {
      const replaced = code.replace(
        WORKER_REFERENCE,
        (_match, file: string) =>
          `new URL(${JSON.stringify(relativeUrl(chunk.fileName, file))}, import.meta.url)`,
      );
      return replaced === code ? null : replaced;
    },
  };
}

/** Where `dist` holds the bake tool, from `module.js`. */
const BAKE_TOOL = "bake-tool";

/**
 * Writes the Node tool that bakes a `.glb` into `dist`, unbundled: the glue as CommonJS, which it is,
 * and its wasm beside it, which the glue reads from its own folder.
 */
function bakeTool(): Plugin {
  return {
    name: "physics3d:bake-tool",
    buildStart() {
      for (const [built, written] of [
        ["gwen_core.js", "gwen_core.cjs"],
        ["gwen_core_bg.wasm", "gwen_core_bg.wasm"],
      ]) {
        const file = fileURLToPath(new URL(`build-tools/${built}`, import.meta.url));
        if (!existsSync(file)) {
          this.error(`${file} is missing: run scripts/build-wasm-tools.sh, then build again.`);
        }
        this.emitFile({
          type: "asset",
          fileName: `${BAKE_TOOL}/${written}`,
          source: readFileSync(file),
        });
      }
    },
  };
}

const vitePackageJson = fileURLToPath(new URL("../vite/package.json", import.meta.url));

export default defineConfig({
  plugins: [
    gwenLibDevGuard(vitePackageJson),
    gwenLibErrorCodes(resolve(__dirname, "src/errors.generated.ts")),
    bakeTool(),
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
  define: { __PHYSICS3D_BAKE_GLUE__: JSON.stringify(`./${BAKE_TOOL}/gwen_core.cjs`) },
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        module: resolve(__dirname, "src/module.ts"),
        internal: resolve(__dirname, "src/internal.ts"),
        // One file each, so that an app build can leave the worker out and still load a baked
        // collider. Neither is an export of the package.
        bvh: resolve(__dirname, "src/plugin/bvh.ts"),
        "bvh-fetch": resolve(__dirname, "src/plugin/bvh-fetch.ts"),
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: (id) => !id.startsWith(".") && !id.startsWith("/"),
    },
  },
});
