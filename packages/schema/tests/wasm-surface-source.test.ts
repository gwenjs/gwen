import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const schemaSrc = path.join(here, "..", "src");
const coreSrc = path.join(here, "..", "..", "core", "src");

const NAMES = ["WasmEntityId", "WasmEngineBase", "WasmSurfaceSpec", "WasmSurfaceHandle"] as const;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

/** Files of `dir` that declare `name` as an interface, a type alias or a class. */
function declaring(dir: string, name: string): string[] {
  const declaration = new RegExp(
    `^\\s*(export\\s+)?(declare\\s+)?(interface|type|class)\\s+${name}\\b`,
    "m",
  );
  return sourceFiles(dir)
    .filter((file) => declaration.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(dir, file));
}

describe("wasm surface source", () => {
  it("core declares none of the wasm surface types and schema declares each once", () => {
    for (const name of NAMES) {
      expect(declaring(coreSrc, name), `core declares ${name}`).toEqual([]);
      // WasmEngineBase has its own test below: only the generated file declares it.
      if (name === "WasmEngineBase") continue;
      expect(declaring(schemaSrc, name), `schema declares ${name}`).toEqual(["wasm-surface.ts"]);
    }
  });

  it("schema declares WasmEngineBase only in the generated file and core declares none", () => {
    expect(declaring(schemaSrc, "WasmEngineBase")).toEqual(["wasm-exports.generated.ts"]);
    expect(declaring(coreSrc, "WasmEngineBase")).toEqual([]);
  });
});
