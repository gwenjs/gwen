/** The 2D module registers, through the real `definePhysicsModule` setup, its terminal sources. */

import { expect, it } from "vitest";
import type { GwenKit, GwenSourceTransform } from "@gwenjs/schema";
import mod from "../src/module";

it("the 2D module declares its terminal sources", () => {
  const units: GwenSourceTransform[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin() {},
    addSourceTransform: (unit) => void units.push(unit),
    extendViteConfig() {},
    hook() {},
    options: {},
  };
  mod.setup({}, kit);
  expect(units.map((unit) => Reflect.get(unit, "terminalSources"))).toEqual([
    { "@gwenjs/physics2d": ["defineLayers"], "@gwenjs/physics-core": ["defineLayers"] },
  ]);
});
