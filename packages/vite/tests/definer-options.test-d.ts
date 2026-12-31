import { expectTypeOf, it } from "vitest";
import type { GwenDefiner } from "../src/pipeline/types.js";

/** A definer of `Makes` that says where its options are. */
interface WithOptions<Makes> {
  readonly call: "defineLevel";
  readonly from: "my-kit";
  readonly makes: Makes;
  readonly optionsAt: 1;
}

it("optionsAt is for a scene only", () => {
  expectTypeOf<WithOptions<"scene">>().toExtend<GwenDefiner>();
  expectTypeOf<WithOptions<"actor">>().not.toExtend<GwenDefiner>();
});
