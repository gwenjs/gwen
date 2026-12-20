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
  // @ts-expect-error `lvl` is not an option of the module.
  defineConfig({ modules: [fixture({ lvl: 1 })] });
  // @ts-expect-error `level` is a number.
  defineConfig({ modules: [fixture({ level: "1" })] });
});
