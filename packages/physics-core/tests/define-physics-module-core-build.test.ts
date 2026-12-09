/**
 * `definePhysicsModule` forwards the core build a module needs to `meta.coreBuild`.
 *
 * This file is not typechecked (`tsconfig.test.json` only includes `tests/types`),
 * so the call without a build compiles. The type side lives in `tests/types`.
 */

import { expect, it } from "vitest";
import { definePhysicsModule, type PhysicsModuleDefinition } from "../src/module/index.js";

const withoutBuild = {
  name: "@gwenjs/physics2d",
  configKey: "physics2d",
  defaults: { gravity: 0 },
  plugin: { src: "@gwenjs/physics2d", export: "Physics2DPlugin" },
  vitePlugin: () => ({ name: "physics2d-vite" }),
  autoImports: [],
};

it("definePhysicsModule forwards coreBuild to meta and adds no default", () => {
  const first = definePhysicsModule({ ...withoutBuild, coreBuild: { id: "x" } });
  expect(first.meta.coreBuild).toEqual({ id: "x" });

  const second = definePhysicsModule({ ...withoutBuild, coreBuild: { id: "y" } });
  expect(second.meta.coreBuild).toEqual({ id: "y" });
  expect(first.meta.coreBuild).toEqual({ id: "x" });

  const none = definePhysicsModule(withoutBuild as PhysicsModuleDefinition);
  expect("coreBuild" in none.meta).toBe(false);
});
