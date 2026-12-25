import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { GwenKit } from "@gwenjs/schema";
import * as physics2d from "../src/index";
import * as physics2dInternal from "../src/internal";
import physicsModule from "../src/module";

describe("API surface (RFC-V2-013)", () => {
  it("drops the module-global physics helpers from every entry (#59)", () => {
    for (const name of [
      "_dispatchContactEvent",
      "_clearContactCallbacks",
      "_setCurrentContactEntityId",
    ]) {
      expect(name in physics2d).toBe(false);
      expect(name in physics2dInternal).toBe(false);
    }
  });

  /** The names the module registers as auto-imports. */
  async function autoImports(): Promise<string[]> {
    const imported: string[] = [];
    const kit: GwenKit = {
      addPlugin() {},
      addAutoImports: (imports) => void imported.push(...imports.map(({ name }) => name)),
      addVitePlugin() {},
      addSourceTransform() {},
      extendViteConfig() {},
      hook() {},
      options: {},
    };
    await physicsModule.setup({}, kit);
    return imported;
  }

  it("exports the ray functions", async () => {
    const exported = Object.keys(physics2d).filter(
      (name) => name === "castRay" || name === "useRaycast",
    );
    expect(exported.sort()).toEqual(["castRay", "useRaycast"]);
    // `castRay` takes the service: only the composable is auto-imported.
    expect(await autoImports()).toContain("useRaycast");
  });

  it("the shape composable is gone", async () => {
    const imported = await autoImports();
    expect(imported).toContain("useStaticBody");
    // The snapshot lists the types too, and `public-api-types.mjs` holds it to the built ones.
    const snapshot = readFileSync(new URL("../public-api.snap.json", import.meta.url), "utf8");
    for (const name of ["useShape", "ShapeOptions", "ShapeComponent", "ShapeData"]) {
      expect(name in physics2d, name).toBe(false);
      expect(name in physics2dInternal, name).toBe(false);
      expect(imported).not.toContain(name);
      expect(snapshot).not.toContain(`"${name}"`);
    }
  });
});
