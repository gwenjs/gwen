/** A game holds only the error codes it can reach, checked on a build made by `vite.config.ts`. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, loadConfigFromFile } from "vite";
import { describe, expect, it } from "vitest";
import { Physics2DErrorCodes } from "../src/errors.generated.js";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The package built into `outDir` by its own config, without the declarations. */
async function buildPackage(outDir: string): Promise<void> {
  const env = { command: "build", mode: "production" } as const;
  const loaded = await loadConfigFromFile(env, path.join(pkgRoot, "vite.config.ts"), pkgRoot);
  if (!loaded) throw new Error("vite.config.ts did not load");
  const plugins = (loaded.config.plugins ?? [])
    .flat()
    .filter((plugin) => !(plugin && "name" in plugin && plugin.name === "vite:dts"));
  await build({
    ...loaded.config,
    root: pkgRoot,
    configFile: false,
    logLevel: "silent",
    plugins,
    build: { ...loaded.config.build, outDir, emptyOutDir: true },
  });
}

/** The minified bundle of a production game that takes `name` from the build in `outDir`. */
async function game(outDir: string, name: string): Promise<string> {
  const entry = path.join(outDir, "game.js");
  writeFileSync(entry, `import { ${name} } from "./index.js";\nconsole.log(${name});\n`);
  const result = await build({
    configFile: false,
    root: outDir,
    logLevel: "silent",
    define: { __GWEN_DEV__: "false" },
    build: {
      write: false,
      minify: true,
      lib: { entry, formats: ["es"] },
      rollupOptions: { external: (id) => !/^[./]/.test(id) },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("the error codes in a bundle", () => {
  it("a game holds only the codes it can reach", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "gwen-error-codes-"));
    try {
      await buildPackage(out);
      const code = await game(out, "Physics2DPlugin");

      expect(code).toContain("PHYSICS2D:STALE_ENTITY");
      expect(code).not.toContain("PHYSICS2D:TILEMAP_CHUNK_NOT_LOADED");

      // The public object keeps every entry of the source, in its order.
      const built: { Physics2DErrorCodes: typeof Physics2DErrorCodes } = await import(
        /* @vite-ignore */ pathToFileURL(path.join(out, "index.js")).href
      );
      expect(Object.entries(built.Physics2DErrorCodes)).toEqual(
        Object.entries(Physics2DErrorCodes),
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});
