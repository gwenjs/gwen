import { expectTypeOf, test } from "vitest";
import type { GwenRuntimeHookName } from "@gwenjs/schema";
import "../../src/index";

test("physics3d:step is not a hook", () => {
  expectTypeOf<"physics3d:step">().not.toExtend<GwenRuntimeHookName>();
});
