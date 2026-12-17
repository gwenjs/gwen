import { describe, expectTypeOf, it } from "vitest";
import type { GwenEngineServiceKey } from "@gwenjs/schema";

describe("engine service keys", () => {
  it("scenes is an engine service key", () => {
    expectTypeOf<"scenes">().toExtend<GwenEngineServiceKey>();
  });
});
