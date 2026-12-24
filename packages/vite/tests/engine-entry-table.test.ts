/**
 * The engine entry table (`#gwen/*` -> `@gwenjs/core[/x]`) against the `exports` map of
 * `@gwenjs/core`. A new runtime subpath in core with no row here fails this test.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as canonical from "../src/pipeline/canonical.js";

const corePackage = fileURLToPath(new URL("../../core/package.json", import.meta.url));

function readExportKeys(): string[] {
  const parsed: unknown = JSON.parse(readFileSync(corePackage, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("exports" in parsed)) {
    throw new Error("core package.json has no exports");
  }
  const exportsMap = parsed.exports;
  if (typeof exportsMap !== "object" || exportsMap === null) {
    throw new Error("core exports is not an object");
  }
  return Object.keys(exportsMap);
}

const SEVEN = [
  { id: "#gwen/core", target: "@gwenjs/core" },
  { id: "#gwen/bridge", target: "@gwenjs/core/bridge" },
  { id: "#gwen/system", target: "@gwenjs/core/system" },
  { id: "#gwen/actor", target: "@gwenjs/core/actor" },
  { id: "#gwen/scene", target: "@gwenjs/core/scene" },
  { id: "#gwen/tween", target: "@gwenjs/core/tween" },
  { id: "#gwen/zone", target: "@gwenjs/core/zone" },
  { id: "#gwen/store", target: "@gwenjs/core/store" },
] as const;

describe("engine entry table", () => {
  it("engine entry table agrees with core exports", () => {
    expect(typeof canonical.engineEntriesAgree).toBe("function");
    const keys = readExportKeys();
    expect(canonical.ENGINE_ENTRIES).toEqual(SEVEN);
    expect(canonical.engineEntriesAgree(SEVEN, keys)).toBe(true);
    expect(canonical.engineEntriesAgree(SEVEN.slice(0, 7), keys)).toBe(false);
    expect(
      canonical.engineEntriesAgree(
        [...SEVEN, { id: "#gwen/missing", target: "@gwenjs/core/missing" }],
        keys,
      ),
    ).toBe(false);
    expect(canonical.engineEntriesAgree([...SEVEN], [...keys, "./missing"])).toBe(false);
    expect(canonical.engineEntriesAgree([], keys)).toBe(false);
  });

  it("engine entry table holds eight rows ending with #gwen/store", () => {
    expect(canonical.ENGINE_ENTRIES).toHaveLength(8);
    expect(canonical.ENGINE_ENTRIES.at(-1)).toEqual({
      id: "#gwen/store",
      target: "@gwenjs/core/store",
    });
  });

  it("ignores the bootstrap and hmr core keys", () => {
    const keys = [
      ".",
      "./bridge",
      "./system",
      "./actor",
      "./scene",
      "./tween",
      "./zone",
      "./store",
    ];
    expect(canonical.engineEntriesAgree(SEVEN, [...keys, "./bootstrap", "./hmr"])).toBe(true);
  });

  it("ignores the excluded core keys", () => {
    expect(typeof canonical.engineEntriesAgree).toBe("function");
    const excluded = [
      "./testing",
      "./internal",
      "./node",
      "./wasm/light",
      "./wasm/light.wasm",
      "./system/module",
      "./package.json",
    ];
    const keys = [
      ".",
      "./bridge",
      "./system",
      "./actor",
      "./scene",
      "./tween",
      "./zone",
      "./store",
      ...excluded,
    ];
    expect(canonical.engineEntriesAgree(SEVEN, keys)).toBe(true);
  });
});
