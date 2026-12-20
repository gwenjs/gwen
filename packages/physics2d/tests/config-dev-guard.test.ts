import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("physics2d config in plain node", () => {
  // Vitest defines `__GWEN_DEV__` at compile time, so the source runs in a native `node` child:
  // `config.ts` is transpiled next to the package (its `@gwenjs/*` imports resolve from there)
  // and no `__GWEN_DEV__` is defined, as when a config file loads the source through jiti.
  it("validate runs in plain node", () => {
    const source = readFileSync(path.join(pkgRoot, "src", "config.ts"), "utf8");
    const js = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const dir = mkdtempSync(path.join(pkgRoot, ".config-dev-guard-"));
    try {
      const file = path.join(dir, "config.mjs");
      writeFileSync(file, js);
      const script = `const m = await import(${JSON.stringify(pathToFileURL(file).href)});
const issues = m.checkPhysics2DConfig({ pixelsPerMeter: -1 });
let thrown = "";
try { m.normalizeConfig({ pixelsPerMeter: 50, maxLinearVelocity: -1 }); } catch (error) { thrown = error.message; }
process.stdout.write(JSON.stringify({ paths: issues.map((item) => item.path), thrown }));`;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
      });
      expect(child.stderr).toBe("");
      const out: unknown = JSON.parse(child.stdout);
      expect(out).toMatchObject({ paths: ["pixelsPerMeter"] });
      expect(out).toMatchObject({ thrown: expect.stringContaining("maxLinearVelocity") });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
