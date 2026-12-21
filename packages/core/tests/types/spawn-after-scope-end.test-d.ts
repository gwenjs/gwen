import { describe, expectTypeOf, it } from "vitest";
import type { ScopeEndReason, SpawnAfterScopeEndDetail } from "@gwenjs/schema";

describe("spawn after scope end detail", () => {
  it("SpawnAfterScopeEndDetail reason is disposed or asleep", () => {
    expectTypeOf<SpawnAfterScopeEndDetail["reason"]>().toEqualTypeOf<"disposed" | "asleep">();
    expectTypeOf<ScopeEndReason>().toEqualTypeOf<"disposed" | "asleep">();
    expectTypeOf<SpawnAfterScopeEndDetail["scope"]>().toEqualTypeOf<string>();
  });
});
