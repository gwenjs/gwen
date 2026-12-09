import { describe, expectTypeOf, it } from "vitest";
import type { GwenEngineConfig } from "@gwenjs/schema";

describe("GwenEngineConfig variant", () => {
  it("engine variant accepts a build name that is not a physics build", () => {
    expectTypeOf<"custom">().toExtend<GwenEngineConfig["variant"]>();
    expectTypeOf<"light">().toExtend<GwenEngineConfig["variant"]>();
  });
});
