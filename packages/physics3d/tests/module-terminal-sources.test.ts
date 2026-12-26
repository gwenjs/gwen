/** The 3D module registers, through the real `definePhysicsModule` setup, its terminal sources. */

import { expect, it } from "vitest";
import type { GwenKit, GwenSourceTransform } from "@gwenjs/schema";
import mod from "../src/module";
import type { Physics3DConfig } from "../src/types/config";

function terminalSourcesOf(options: Physics3DConfig): GwenSourceTransform["terminalSources"][] {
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
  mod.setup(options, kit);
  return units.map((unit) => unit.terminalSources);
}

it("the 3D module declares terminal sources for the mesh calls only with bvhPrebake", () => {
  expect(terminalSourcesOf({})).toEqual([]);
  expect(terminalSourcesOf({ vite: { bvhPrebake: true } })).toEqual([
    { "@gwenjs/physics3d": ["useMeshCollider", "preloadMeshCollider"] },
  ]);
});
