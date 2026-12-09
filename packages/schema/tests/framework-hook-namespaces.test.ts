/**
 * GWEN_FRAMEWORK_HOOK_NAMESPACES. A frozen list of the four framework namespace names.
 * The owner of each name lives in `@gwenjs/plugin-conformance`, not in the schema.
 */
import { describe, expect, it } from "vitest";
import { GWEN_FRAMEWORK_HOOK_NAMESPACES } from "@gwenjs/schema";

describe("GWEN_FRAMEWORK_HOOK_NAMESPACES", () => {
  it("framework hook namespaces are a frozen list of the four names", () => {
    expect(Array.isArray(GWEN_FRAMEWORK_HOOK_NAMESPACES)).toBe(true);
    expect(GWEN_FRAMEWORK_HOOK_NAMESPACES).toEqual(["viewport", "camera", "physics", "physics3d"]);
    expect(Object.isFrozen(GWEN_FRAMEWORK_HOOK_NAMESPACES)).toBe(true);
  });
});
