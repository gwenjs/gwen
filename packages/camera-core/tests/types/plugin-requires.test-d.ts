import { expectTypeOf, it } from "vitest";
import type { GwenPluginRequires } from "@gwenjs/schema";
import "../../src/index.js";

// String half of `requires.plugins`. GwenPluginName is not imported: the base does not export it.
type PluginName = Extract<NonNullable<GwenPluginRequires["plugins"]>[number], string>;

// gwen:tween and gwen:scene are registered in engine-types.ts, which the core entry emits.
// camera-core comes from the import above.
it("gwen:tween, gwen:scene and camera-core are plugin names", () => {
  ({ plugins: ["gwen:tween", "gwen:scene", "camera-core"] }) satisfies GwenPluginRequires;
  expectTypeOf<"gwen:tween">().toExtend<PluginName>();
  expectTypeOf<"gwen:scene">().toExtend<PluginName>();
  expectTypeOf<"camera-core">().toExtend<PluginName>();
});
