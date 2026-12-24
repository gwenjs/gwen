import { it } from "vitest";
// The generated types of a game load each default module the same way.
import type {} from "@gwenjs/core/tween/module";
import { defineConfig } from "../src/types.js";

it("features of defineConfig accepts tweens", () => {
  defineConfig({ features: { tweens: false } });
});
