import { expectTypeOf, it } from "vitest";
import type { GwenModuleFactory } from "@gwenjs/kit/module";
import { definePhysicsModule } from "../../src/module/index.js";

type Options = { pixelsPerMeter: number };

const physics = definePhysicsModule<Options>({
  name: "@test/physics",
  configKey: "testPhysics",
  coreBuild: { id: "test" },
  defaults: { pixelsPerMeter: 100 },
  plugin: { src: "@test/physics", export: "TestPlugin" },
  vitePlugin: () => ({ name: "test-physics" }),
  autoImports: [],
});

it("a physics module is callable with its options", () => {
  expectTypeOf(physics).toEqualTypeOf<GwenModuleFactory<Options>>();
  physics({ pixelsPerMeter: 50 });
  type Call = Parameters<typeof physics>[0];
  expectTypeOf<{ pixelsPerMeter: string }>().not.toExtend<Call>();
});
