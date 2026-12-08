import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

const MEMBERS = [
  "defineWasmSurface",
  "useWasmSurface",
  "WasmSurfaceSpec",
  "WasmSurfaceHandle",
  "id",
  "codePrefix",
  "variant",
  "exports",
  "requireExports",
  "memory",
  "mapError",
  "call",
  "allocSharedBuffer",
  "freeSharedBuffer",
] as const;

function read(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), "utf8");
}

describe("wasm surface docs", () => {
  it("snapshot lists WasmSurfaceSpec and WasmSurfaceHandle", () => {
    const snap = JSON.parse(read("packages/core/public-api.snap.json")) as {
      "./bridge": { types: string[] };
    };
    expect(snap["./bridge"].types).toEqual(["WasmSurfaceHandle", "WasmSurfaceSpec"]);
  });

  it("both bridge pages show each member and requireExports in setup", () => {
    const english = read("docs/api/core-bridge.md");
    const french = read("docs/fr/api/core-bridge.md");
    expect(english).toContain("interface Exports");
    expect(french).toContain("interface Exports");
    expect(english).toContain("Call `requireExports()` in setup.");
    expect(french).toContain("Appelez `requireExports()` dans le setup.");
    for (const member of MEMBERS) {
      expect(english).toContain(member);
      expect(french).toContain(member);
    }
  });
});
