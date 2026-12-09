import { describe, expectTypeOf, it } from "vitest";
import type { FrameworkHookNamespace } from "@gwenjs/schema";
import { GWEN_FRAMEWORK_HOOK_NAMESPACES } from "@gwenjs/schema";

describe("framework hook namespaces", () => {
  it("framework hook namespaces keep the four-name union", () => {
    expectTypeOf(GWEN_FRAMEWORK_HOOK_NAMESPACES).toEqualTypeOf<
      readonly ["viewport", "camera", "physics", "physics3d"]
    >();
    expectTypeOf<FrameworkHookNamespace>().toEqualTypeOf<
      "viewport" | "camera" | "physics" | "physics3d"
    >();
  });
});
