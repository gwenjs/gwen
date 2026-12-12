import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
  name: string;
};
interface SnapEntry {
  values: string[];
  types: string[];
}

function loadSnap(): Record<string, SnapEntry> {
  return JSON.parse(readFileSync(path.join(pkgRoot, "public-api.snap.json"), "utf8")) as Record<
    string,
    SnapEntry
  >;
}

describe(`${manifest.name} public API`, () => {
  it("exports map, build entries and snapshot list ./bridge", () => {
    const pkg = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
      exports: Record<string, { import?: string }>;
    };
    expect(pkg.exports["./bridge"]?.import).toBe("./dist/bridge/index.js");
    const vite = readFileSync(path.join(pkgRoot, "vite.config.ts"), "utf8");
    expect(vite).toContain('"bridge/index"');
    const snap = loadSnap();
    expect(snap["./bridge"]?.values).toEqual(["defineWasmSurface", "useWasmSurface"]);
  });

  it("exports GwenEngineStateMethod", () => {
    const snap = loadSnap();
    expect(snap["."]?.types ?? []).toContain("GwenEngineStateMethod");
    const index = readFileSync(path.join(pkgRoot, "src/index.ts"), "utf8");
    expect(index).toContain("GwenEngineStateMethod");
  });
});
