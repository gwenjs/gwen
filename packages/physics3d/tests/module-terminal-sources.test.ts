/** The 3D module registers, through the real `definePhysicsModule` setup, its terminal sources. */

import { expect, it } from "vitest";
import type { GwenKit, GwenSourceTransform } from "@gwenjs/schema";
import mod from "../src/module";

it("the 3D module declares its terminal sources", () => {
  const units: GwenSourceTransform[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin() {},
    addSourceTransform: (unit) => void units.push(unit),
    extendViteConfig() {},
    useFeature() {},
    hook() {},
    options: {},
  };
  mod.setup({}, kit);
  expect(units.map((unit) => unit.terminalSources)).toEqual([
    {
      "@gwenjs/physics3d": ["defineLayers", "useMeshCollider", "preloadMeshCollider"],
      "@gwenjs/physics-core": ["defineLayers"],
    },
  ]);
});
