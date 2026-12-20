import { expectTypeOf, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { defineConfig, type GwenModuleEntry } from "../src/types.js";

const fixture = defineGwenModule<{ level: number; mode: string }>({
  meta: { name: "@test/fixture" },
  defaults: { level: 0, mode: "a" },
  setup() {},
});

it("a valid call and the bare module compile and a wrong key or type does not", () => {
  const config = defineConfig({ modules: [fixture({ level: 1 }), fixture(), fixture, "@test/a"] });
  expectTypeOf(config.modules).toEqualTypeOf<GwenModuleEntry[] | undefined>();
  type Call = Parameters<typeof fixture>[0];
  expectTypeOf<{ level: number }>().toExtend<Call>();
  expectTypeOf<{ lvl: number }>().not.toExtend<Call>();
  expectTypeOf<{ level: string }>().not.toExtend<Call>();
});
