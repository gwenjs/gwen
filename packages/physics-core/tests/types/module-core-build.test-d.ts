import { expectTypeOf, it } from "vitest";
import type { PhysicsModuleDefinition } from "../../src/module/index.js";

it("PhysicsModuleDefinition requires a coreBuild with a string id", () => {
  const complete = {
    name: "@gwenjs/physics2d",
    configKey: "physics2d",
    defaults: {},
    plugin: { src: "@gwenjs/physics2d", export: "Physics2DPlugin" },
    vitePlugin: () => ({ name: "physics2d-vite" }),
    autoImports: [],
    validate: () => [],
  };
  const absent = { ...complete };
  const empty = { ...complete, coreBuild: {} };
  const named = { ...complete, coreBuild: { id: "x" } };

  expectTypeOf(absent).not.toExtend<PhysicsModuleDefinition>();
  expectTypeOf(empty).not.toExtend<PhysicsModuleDefinition>();
  expectTypeOf(named).toExtend<PhysicsModuleDefinition>();
});
