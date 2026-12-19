import { describe, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { defineConfig } from "../src/types.js";

const fixture = defineGwenModule<{ level: number }>({
  meta: { name: "@test/fixture" },
  setup() {},
});

describe("module entries", () => {
  it("a value entry compiles in defineConfig without augmentation", () => {
    defineConfig({ modules: [fixture({ level: 1 }), fixture(), fixture, "@gwenjs/physics2d"] });
    // @ts-expect-error an unknown top-level key stays an error
    defineConfig({ modules: [fixture()], bogus: {} });
  });
});
