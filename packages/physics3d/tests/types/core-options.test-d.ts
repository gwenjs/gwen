import { describe, expectTypeOf, it } from "vitest";
import type * as P3 from "../../src/index.js";

describe("physics3d options come from physics-core", () => {
  it("the collider composables take the physics-core 3D options", () => {
    expectTypeOf<Parameters<typeof P3.useBoxCollider>[0]>().toEqualTypeOf<
      P3.BoxColliderOptions<"3d">
    >();
    expectTypeOf<Parameters<typeof P3.useSphereCollider>[0]>().toEqualTypeOf<
      P3.SphereColliderOptions<"3d">
    >();
    expectTypeOf<Parameters<typeof P3.useCapsuleCollider>[0]>().toEqualTypeOf<
      P3.CapsuleColliderOptions<"3d">
    >();
  });

  it("the static and dynamic body composables take the physics-core 3D options", () => {
    expectTypeOf<Parameters<typeof P3.useStaticBody>[0]>().toEqualTypeOf<
      P3.StaticBodyOptions<"3d"> | undefined
    >();
    expectTypeOf<Parameters<typeof P3.useDynamicBody>[0]>().toEqualTypeOf<
      P3.DynamicBodyOptions<"3d"> | undefined
    >();
  });

  it("the entry exports the six core option names", () => {
    expectTypeOf<Parameters<typeof P3.useKinematicBody>[0]>().toEqualTypeOf<
      P3.KinematicBodyOptions<"3d"> | undefined
    >();
    expectTypeOf<P3.BoxColliderOptions<"3d">>().toHaveProperty("friction");
    expectTypeOf<P3.SphereColliderOptions<"3d">>().toHaveProperty("restitution");
    expectTypeOf<P3.CapsuleColliderOptions<"3d">>().toHaveProperty("axis");
    expectTypeOf<P3.StaticBodyOptions<"3d">>().toHaveProperty("material");
    expectTypeOf<P3.DynamicBodyOptions<"3d">>().toHaveProperty("initialPosition");
    expectTypeOf<P3.KinematicBodyOptions<"3d">>().toHaveProperty("initialRotation");
  });
});
