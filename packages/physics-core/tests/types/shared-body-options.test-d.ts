import { expectTypeOf, it } from "vitest";
import type { Quat, Vec3 } from "@gwenjs/math";

it("static body options split the dimension fields by D", () => {
  type Static2d = import("../../src/index.js").StaticBodyOptions<"2d">;
  type Static3d = import("../../src/index.js").StaticBodyOptions<"3d">;

  expectTypeOf<keyof Static2d>().toEqualTypeOf<"shape" | "layer" | "mask" | "isSensor">();
  expectTypeOf<keyof Static3d>().toEqualTypeOf<"isSensor" | "layer" | "mask" | "material">();
  expectTypeOf<Static2d["shape"]>().toEqualTypeOf<"box" | "ball" | undefined>();
  expectTypeOf<{ isSensor: true }>().toMatchTypeOf<Static2d>();
});

it("dynamic body options split the dimension fields by D", () => {
  type Dynamic2d = import("../../src/index.js").DynamicBodyOptions<"2d">;
  type Dynamic3d = import("../../src/index.js").DynamicBodyOptions<"3d">;
  type QualityPreset = import("../../src/index.js").QualityPreset;

  expectTypeOf<keyof Dynamic2d>().toEqualTypeOf<
    | "shape"
    | "layer"
    | "mask"
    | "mass"
    | "linearDamping"
    | "angularDamping"
    | "fixedRotation"
    | "gravityScale"
  >();
  expectTypeOf<keyof Dynamic3d>().toEqualTypeOf<
    | "layer"
    | "mask"
    | "mass"
    | "linearDamping"
    | "angularDamping"
    | "fixedRotation"
    | "gravityScale"
    | "ccdEnabled"
    | "isSensor"
    | "material"
    | "initialPosition"
    | "initialRotation"
    | "initialLinearVelocity"
    | "initialAngularVelocity"
    | "quality"
  >();
  expectTypeOf<Dynamic2d["shape"]>().toEqualTypeOf<"box" | "ball" | undefined>();
  expectTypeOf<Dynamic3d["initialPosition"]>().toEqualTypeOf<Partial<Vec3> | undefined>();
  expectTypeOf<Dynamic3d["initialRotation"]>().toEqualTypeOf<Partial<Quat> | undefined>();
  expectTypeOf<Dynamic3d["initialLinearVelocity"]>().toEqualTypeOf<Partial<Vec3> | undefined>();
  expectTypeOf<Dynamic3d["initialAngularVelocity"]>().toEqualTypeOf<Partial<Vec3> | undefined>();
  expectTypeOf<Dynamic3d["quality"]>().toEqualTypeOf<QualityPreset | undefined>();
});

// 3D colliders and the 2D sphere and capsule carry friction and restitution; the 2D box does not.
type Box3d = import("../../src/index.js").BoxColliderOptions<"3d">;
type Sphere3d = import("../../src/index.js").SphereColliderOptions<"3d">;
type Capsule3d = import("../../src/index.js").CapsuleColliderOptions<"3d">;
type Box2d = import("../../src/index.js").BoxColliderOptions<"2d">;
type Sphere2d = import("../../src/index.js").SphereColliderOptions<"2d">;
type Capsule2d = import("../../src/index.js").CapsuleColliderOptions<"2d">;

expectTypeOf<Box3d["friction"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Box3d["restitution"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Sphere3d["friction"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Sphere3d["restitution"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Capsule3d["friction"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Capsule3d["restitution"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Box2d>().not.toHaveProperty("friction");
expectTypeOf<Box2d>().not.toHaveProperty("restitution");
expectTypeOf<Sphere2d["friction"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Sphere2d["restitution"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Capsule2d["friction"]>().toEqualTypeOf<number | undefined>();
expectTypeOf<Capsule2d["restitution"]>().toEqualTypeOf<number | undefined>();
