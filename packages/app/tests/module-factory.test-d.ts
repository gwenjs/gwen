import { describe, expectTypeOf, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { defineConfig } from "../src/types.js";

const fixture = defineGwenModule<{ level: number }>({
  meta: { name: "@test/fixture" },
  setup() {},
});

describe("module entries", () => {
  it("a value entry compiles in defineConfig without augmentation", () => {
    expectTypeOf(defineConfig).toBeCallableWith({
      modules: [fixture({ level: 1 }), fixture(), fixture, "@gwenjs/physics2d"],
    });
    // An unknown top-level key stays an error: it is not a key of the config.
    expectTypeOf<"bogus">().not.toExtend<keyof Parameters<typeof defineConfig>[0]>();
  });
});
