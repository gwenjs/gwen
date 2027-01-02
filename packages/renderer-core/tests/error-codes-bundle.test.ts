/** A game holds only the error codes it can reach, checked on a build made by `vite.config.ts`. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, loadConfigFromFile } from "vite";
import { describe, expect, it } from "vitest";
import { RendererErrorCodes, ScreenErrorCodes } from "../src/errors.generated.js";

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

/** The minified bundle of a game that takes `name` from the build in `outDir`. */
async function game(outDir: string, name: string, dev = false): Promise<string> {
  const entry = path.join(outDir, "game.js");
  writeFileSync(entry, `import { ${name} } from "./index.js";\nconsole.log(${name});\n`);
  const result = await build({
    configFile: false,
    root: outDir,
    logLevel: "silent",
    define: { __GWEN_DEV__: String(dev) },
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
  it("a game holds the look code only in development", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "gwen-error-codes-"));
    try {
      await buildPackage(out);
      // A build that fails is the text of its error, so the assertions below say it.
      const production = await game(out, "checkLook").catch(String);
      expect(production).not.toContain("RENDERER:LOOK_INVALID");
      const development = await game(out, "checkLook", true).catch(String);
      expect(development).toContain("RENDERER:LOOK_INVALID");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("a game that takes useScreen holds no colour code", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "gwen-error-codes-"));
    try {
      await buildPackage(out);
      const code = await game(out, "useScreen");

      expect(code).toContain("RENDERER:SCREEN_VIEWPORT_NOT_FOUND");
      expect(code).not.toContain("RENDERER:COLOR_INVALID");

      // The public objects keep every entry of the source, in its order.
      const built: {
        RendererErrorCodes: typeof RendererErrorCodes;
        ScreenErrorCodes: typeof ScreenErrorCodes;
      } = await import(/* @vite-ignore */ pathToFileURL(path.join(out, "index.js")).href);
      expect(Object.entries(built.RendererErrorCodes)).toEqual(Object.entries(RendererErrorCodes));
      expect(Object.entries(built.ScreenErrorCodes)).toEqual(Object.entries(ScreenErrorCodes));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});
