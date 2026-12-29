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

  it("exports the ray functions", () => {
    expect(Object.keys(physics2d)).toContain("castRay");
  });

  /** The names the module asks the build to auto-import. */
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

  it("useRaycast is auto-imported", async () => {
    expect(Object.keys(physics2d)).toContain("useRaycast");
    expect(await autoImports()).toContain("useRaycast");
  });

  it("useShapeCast is auto-imported", async () => {
    expect(Object.keys(physics2d)).toContain("useShapeCast");
    expect(await autoImports()).toContain("useShapeCast");
  });

  it("useOverlap is auto-imported", async () => {
    expect(Object.keys(physics2d)).toContain("useOverlap");
    expect(await autoImports()).toContain("useOverlap");
  });

  it("useGravity is auto-imported", async () => {
    expect(Object.keys(physics2d)).toContain("useGravity");
    expect(await autoImports()).toContain("useGravity");
  });

  it("linkGroups is auto-imported", async () => {
    expect(Object.keys(physics2d)).toContain("linkGroups");
    expect(await autoImports()).toContain("linkGroups");
  });

  it("the point colliders are auto-imported", async () => {
    const names = ["usePolygonCollider", "usePolylineCollider"];
    expect(Object.keys(physics2d)).toEqual(expect.arrayContaining(names));
    expect(await autoImports()).toEqual(expect.arrayContaining(names));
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
