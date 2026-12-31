import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const engineRoot = join(dirname(fileURLToPath(import.meta.url)), "../../src/engine");
const typesDir = join(engineRoot, "types");
const oldPath = join(engineRoot, "engine-types.ts");

/** Each facet module and the declarations it owns. */
const FACETS: Readonly<Record<string, readonly string[]>> = {
  "wasm-module.ts": ["GwenWasmModules", "WasmModuleHandle", "WasmModuleOptions"],
  "placement.ts": ["PlacementBridge"],
  "error-bus.ts": ["EngineErrorBus"],
  "options.ts": ["GwenEngineOptions"],
  "frame.ts": [
    "EngineCapacity",
    "EngineFrame",
    "EngineFrameInternal",
    "EngineFramePhaseMs",
    "EngineStats",
  ],
  "engine.ts": ["GwenEngine"],
};

/** Facet modules the old path no longer re-exports: internal files import `GwenEngine` from `types/engine`. */
const DROPPED_FROM_OLD_PATH: ReadonlySet<string> = new Set(["engine.ts"]);

/** Names declared once in `@gwenjs/schema`; the facet module re-exports them. */
const DECLARED_IN_SCHEMA: ReadonlySet<string> = new Set([
  "EngineErrorBus",
  "EngineFrame",
  "GwenWasmModules",
  "WasmModuleHandle",
  "WasmModuleOptions",
]);

const EXPORT_FROM = /export\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g;

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function declares(source: string, name: string): boolean {
  return new RegExp(`export\\s+(?:interface|const|type|function)\\s+${name}\\b`).test(source);
}

/** The `export { a, b } from "x"` declarations of a file: the file each specifier points at, with its names. */
function exportDeclarations(path: string): { file: string; names: string[] }[] {
  const out: { file: string; names: string[] }[] = [];
  for (const match of read(path).matchAll(EXPORT_FROM)) {
    const spec = match[2] ?? "";
    if (!spec.startsWith(".")) continue;
    const file = normalize(join(dirname(path), spec.replace(/\.js$/, ""))) + ".ts";
    const names = (match[1] ?? "")
      .split(",")
      .map((part) => part.trim().replace(/^type\s+/, ""))
      .filter((part) => part !== "");
    out.push({ file, names });
  }
  return out;
}

describe("engine-types facets", () => {
  it("declares each facet in its own module under engine/types", () => {
    const present = existsSync(typesDir)
      ? readdirSync(typesDir)
          .filter((name) => name.endsWith(".ts"))
          .sort()
      : [];
    expect(present).toEqual(Object.keys(FACETS).sort());
    for (const [file, names] of Object.entries(FACETS)) {
      const source = read(join(typesDir, file));
      for (const name of names) {
        if (DECLARED_IN_SCHEMA.has(name)) {
          expect(source, `${file} re-exports ${name}`).toMatch(
            new RegExp(`export\\s+type\\s+\\{\\s*${name}\\s*\\}`),
          );
          expect(declares(source, name), `${file} does not redeclare ${name}`).toBe(false);
        } else {
          expect(declares(source, name), `${file} declares ${name}`).toBe(true);
        }
      }
      expect(source, `${file} is not a re-export`).not.toMatch(/^export\s+\*/m);
    }
  });

  it("re-exports every facet name from the old path", () => {
    const declarations = exportDeclarations(oldPath);
    for (const [file, names] of Object.entries(FACETS)) {
      const target = join(typesDir, file);
      const reexported = declarations
        .filter((declaration) => declaration.file === target)
        .flatMap((declaration) => declaration.names);
      const wanted = DROPPED_FROM_OLD_PATH.has(file) ? [] : [...names].sort();
      expect(reexported.sort(), `engine-types.ts re-exports ${file}`).toEqual(wanted);
    }
    expect(read(oldPath)).toContain("export function checkPluginApiVersion");
  });

  it("reaches the schema augmentation through the export declarations of the old path", () => {
    const reached = exportDeclarations(oldPath)
      .map((declaration) => declaration.file)
      .filter((file) => file !== oldPath && existsSync(file));
    const carriers = reached.filter((file) => {
      const source = read(file);
      return source.includes('declare module "@gwenjs/schema"') && source.includes('"wasm:bridge"');
    });
    expect(carriers).toEqual([join(typesDir, "error-bus.ts")]);
  });
});
