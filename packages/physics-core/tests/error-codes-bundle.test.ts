/** The built package writes its own error codes as strings, checked on a `vite.config.ts` build. */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { build, loadConfigFromFile } from "vite";
import { describe, expect, it } from "vitest";
import { PhysicsErrorCodes } from "../src/errors.generated.js";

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

/** The member reads of `.member` and the string literals equal to `text` in the built code. */
function inspect(outDir: string, member: string, text: string) {
  let reads = 0;
  let literals = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === member) reads += 1;
    if (ts.isStringLiteralLike(node) && node.text === text) literals += 1;
    ts.forEachChild(node, visit);
  };
  const files = readdirSync(outDir, { recursive: true, encoding: "utf8" });
  for (const file of files.filter((name) => name.endsWith(".js"))) {
    const code = readFileSync(path.join(outDir, file), "utf8");
    visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest));
  }
  return { reads, literals };
}

describe("the error codes in a bundle", () => {
  it("the built package reads no code from the object", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "gwen-error-codes-"));
    try {
      await buildPackage(out);
      const { reads, literals } = inspect(
        out,
        "INVALID_COLLISION_GROUPS",
        "PHYSICS:INVALID_COLLISION_GROUPS",
      );

      expect(reads).toBe(0);
      // The object holds one: the others are the reads, written in place.
      expect(literals).toBeGreaterThan(1);

      // The public object keeps every entry of the source, in its order.
      const built: { PhysicsErrorCodes: typeof PhysicsErrorCodes } = await import(
        /* @vite-ignore */ pathToFileURL(path.join(out, "index.js")).href
      );
      expect(Object.entries(built.PhysicsErrorCodes)).toEqual(Object.entries(PhysicsErrorCodes));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});
