import { expectTypeOf, it } from "vitest";
import tween from "@gwenjs/core/tween/module";
import { defineConfig } from "../src/types.js";

it("tween call accepts a number poolSize and refuses a string", () => {
  type Call = Parameters<typeof tween>[0];
  expectTypeOf<{ poolSize: number }>().toExtend<Call>();
  expectTypeOf<{ poolSize: string }>().not.toExtend<Call>();
  defineConfig({ modules: [tween({ poolSize: 512 })] });
});
