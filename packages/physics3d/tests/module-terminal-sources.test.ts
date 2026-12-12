/**
 * The 3D module registers, through the real `definePhysicsModule` setup, a unit that declares
 * the sources a barrel star may bind to a callee of this package.
 */

import { describe, expect, it } from "vitest";
import type { GwenKit, GwenSourceTransform } from "@gwenjs/schema";
import mod from "../src/module";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The units the module registers at setup, in order. */
function registeredUnits(): GwenSourceTransform[] {
  const units: GwenSourceTransform[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin() {},
    addSourceTransform(unit) {
      units.push(unit);
    },
    extendViteConfig() {},
    hook() {},
    options: {},
  };
  mod.setup({}, kit);
  return units;
}

/** Every `terminalSources` row the registered units declare, merged. */
function declaredRows(): Record<string, readonly string[]> {
  const rows: Record<string, readonly string[]> = {};
  for (const unit of registeredUnits()) {
    const declared: unknown = Reflect.get(unit, "terminalSources");
    if (!isRecord(declared)) continue;
    for (const [source, names] of Object.entries(declared)) {
      if (Array.isArray(names))
        rows[source] = names.filter((n): n is string => typeof n === "string");
    }
  }
  return rows;
}

describe("the 3D module terminal sources", () => {
  it("the 3D module declares its terminal sources", () => {
    expect(declaredRows()).toEqual({
      "@gwenjs/physics3d": ["defineLayers", "useMeshCollider", "preloadMeshCollider"],
      "@gwenjs/physics-core": ["defineLayers"],
    });
  });
});
