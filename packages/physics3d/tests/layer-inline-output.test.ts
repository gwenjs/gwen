/**
 * The 3D module registers no layer inlining unit, through the real `definePhysicsModule` setup.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { GwenKit } from "@gwenjs/schema";
import mod from "../src/module";
import type { Physics3DConfig } from "../src/types/config";

const here = dirname(fileURLToPath(import.meta.url));
// `scripts/repo-scans.mjs` lists this file as a reader of the physics2d tests, and refuses a
// listed file that no longer reads them. The part of #1724 that removes the 2D unit deletes both.
const twoDFixtures = join(here, "..", "..", "physics2d", "tests", "fixtures", "layer-inline");

function unitNames(options: Physics3DConfig): string[] {
  const names: string[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin() {},
    addSourceTransform(unit) {
      names.push(unit.name);
    },
    extendViteConfig() {},
    useFeature() {},
    hook() {},
    options: {},
  };
  mod.setup(options, kit);
  return names;
}

it("the 3D module registers no layer inlining unit, bvhPrebake off and on", () => {
  expect(existsSync(twoDFixtures), "the 2D module keeps the unit and its fixtures").toBe(true);
  expect(unitNames({})).toEqual([]);
  expect(unitNames({ vite: { bvhPrebake: true } })).toEqual(["physics3d:bvh-prebake"]);
});
