import { describe, expectTypeOf, it } from "vitest";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface.js";

describe("physics2d wasm bridge types", () => {
  it("an optional rigid body, box or ball parameter takes null as the glue declares", () => {
    expectTypeOf<Parameters<Physics2DWasmBridge["physics_add_rigid_body"]>[10]>().toEqualTypeOf<
      number | null | undefined
    >();
    expectTypeOf<Parameters<Physics2DWasmBridge["physics_add_box_collider"]>[9]>().toEqualTypeOf<
      number | null | undefined
    >();
    expectTypeOf<Parameters<Physics2DWasmBridge["physics_add_ball_collider"]>[8]>().toEqualTypeOf<
      number | null | undefined
    >();
  });
});
