import { expectTypeOf, it } from "vitest";
// Loads the tween module and its declarations into the program of this file. The app may import
// `@gwenjs/core`, not `@gwenjs/physics2d`, so the core module stands for every module here.
import type {} from "@gwenjs/core/tween/module";
import { defineConfig } from "../src/types.js";

it("a top-level module section is refused by defineConfig", () => {
  // `tween` is configured by the call `tween({ ... })`, never by a section of the config.
  expectTypeOf(defineConfig).parameter(0).not.toHaveProperty("tween");
  expectTypeOf(defineConfig).parameter(0).toHaveProperty("modules");
});
