import { describe, expectTypeOf, it } from "vitest";

import type {
  CollisionContact,
  LayerSelector,
  PhysicsConfigBase,
  SensorState,
} from "@gwenjs/physics-core";
import { useHook, type GwenProvides } from "#gwen/core";
import type { EntityId } from "@gwenjs/schema";
import { useService } from "#gwen/system";
import {
  useBoxCollider,
  useCapsuleCollider,
  preloadMeshCollider,
  useDynamicBody,
  useKinematicBody,
  useMeshCollider,
  usePhysics3D,
  useSphereCollider,
  useStaticBody,
} from "../../src/index.js";
import type {
  BoxColliderHandle,
  BulkStaticBoxesOptions,
  CapsuleColliderHandle,
  CompoundColliderOptions3D,
  DynamicBodyHandle,
  KinematicBodyHandle,
  MeshColliderHandle3D,
  Physics3DAPI,
  Physics3DConfig,
  Physics3DPluginHooks,
  SphereColliderHandle,
  StaticBodyHandle,
} from "../../src/index.js";
import type { OverlapOpts, RaycastOpts, ShapeCastOpts } from "../../src/types/joints.js";

describe("physics3d composable inference", () => {
  it("physics3d composables return their handle types", () => {
    expectTypeOf(useStaticBody).returns.toEqualTypeOf<StaticBodyHandle>();
    expectTypeOf(useDynamicBody).returns.toEqualTypeOf<DynamicBodyHandle>();
    expectTypeOf(useKinematicBody).returns.toEqualTypeOf<KinematicBodyHandle>();
    expectTypeOf(useBoxCollider).returns.toEqualTypeOf<BoxColliderHandle>();
    expectTypeOf(useSphereCollider).returns.toEqualTypeOf<SphereColliderHandle>();
    expectTypeOf(useCapsuleCollider).returns.toEqualTypeOf<CapsuleColliderHandle>();
    expectTypeOf(usePhysics3D).returns.toEqualTypeOf<Physics3DAPI>();
  });

  it("physics3d service key resolves to Physics3DAPI", () => {
    expectTypeOf(useService("physics3d")).toEqualTypeOf<Physics3DAPI>();
  });

  it("physics3d program does not know the physics2d service key", () => {
    expectTypeOf<"physics2d">().not.toExtend<keyof GwenProvides>();
  });
  it("shared names", () => {
    expectTypeOf<Physics3DConfig["layers"]>().toEqualTypeOf<Record<string, number> | undefined>();
    expectTypeOf<Physics3DConfig>().toExtend<PhysicsConfigBase<"3d">>();
  });

  it("compound and bulk options name their filters layer and mask", () => {
    expectTypeOf<keyof CompoundColliderOptions3D>().toEqualTypeOf<
      "shapes" | "layer" | "mask" | "group"
    >();
    expectTypeOf<keyof BulkStaticBoxesOptions>().toEqualTypeOf<
      "positions" | "halfExtents" | "friction" | "restitution" | "layer" | "mask" | "group"
    >();
    expectTypeOf<CompoundColliderOptions3D["layer"]>().toEqualTypeOf<LayerSelector | undefined>();
    expectTypeOf<CompoundColliderOptions3D["mask"]>().toEqualTypeOf<LayerSelector | undefined>();
    expectTypeOf<BulkStaticBoxesOptions["layer"]>().toEqualTypeOf<LayerSelector | undefined>();
    expectTypeOf<BulkStaticBoxesOptions["mask"]>().toEqualTypeOf<LayerSelector | undefined>();
    expectTypeOf<keyof RaycastOpts>().toEqualTypeOf<
      "direction" | "maxDist" | "layer" | "mask" | "solid" | "origin" | "groups" | "ignore"
    >();
    expectTypeOf<keyof ShapeCastOpts>().toEqualTypeOf<
      | "shape"
      | "direction"
      | "maxDist"
      | "layer"
      | "mask"
      | "origin"
      | "rotation"
      | "groups"
      | "ignore"
    >();
    expectTypeOf<keyof OverlapOpts>().toEqualTypeOf<
      "shape" | "layer" | "mask" | "maxResults" | "origin" | "rotation" | "groups" | "ignore"
    >();
    expectTypeOf<keyof NonNullable<Parameters<Physics3DAPI["castRay"]>[3]>>().toEqualTypeOf<
      "layer" | "mask" | "solid" | "groups" | "ignore"
    >();
    expectTypeOf<keyof NonNullable<Parameters<Physics3DAPI["overlapShape"]>[3]>>().toEqualTypeOf<
      "layer" | "mask" | "maxResults" | "groups" | "ignore"
    >();
  });

  it("shared collision hooks are the physics-core names", () => {
    useHook("physics:collision", (contacts) => {
      expectTypeOf(contacts).toEqualTypeOf<ReadonlyArray<CollisionContact>>();
    });
    useHook("physics:sensor:changed", (entityId, sensorId, state) => {
      expectTypeOf(entityId).toEqualTypeOf<EntityId>();
      expectTypeOf(sensorId).toEqualTypeOf<number>();
      expectTypeOf(state).toEqualTypeOf<SensorState>();
    });
    expectTypeOf<keyof Physics3DPluginHooks>().toEqualTypeOf<"physics3d:body-disabled">();
  });

  it("useMeshCollider takes a relative glb path with options and refuses what the build cannot bake", () => {
    // A call-signature check: `true` when some overload of useMeshCollider takes these arguments.
    type Takes<Args extends unknown[]> = typeof useMeshCollider extends (
      ...args: Args
    ) => MeshColliderHandle3D
      ? true
      : false;
    const vertices = new Float32Array(0);
    const handle = preloadMeshCollider("bvh-1.bin");
    expectTypeOf(useMeshCollider).returns.toEqualTypeOf<MeshColliderHandle3D>();
    useMeshCollider("./a.glb");
    useMeshCollider("../maps/a.glb");
    useMeshCollider("./a.glb", { mesh: "T", friction: 1, sensor: true, layer: "ground" });
    useMeshCollider({ vertices });
    useMeshCollider(handle);
    // The build reads only a literal that starts with ./ or ../ and ends in .glb.
    expectTypeOf<Takes<["./a.glb"]>>().toEqualTypeOf<true>();
    expectTypeOf<Takes<["./a.gltf"]>>().toEqualTypeOf<false>();
    expectTypeOf<Takes<["a.glb"]>>().toEqualTypeOf<false>();
    // A `string` variable cannot be resolved at build time.
    expectTypeOf<Takes<[string]>>().toEqualTypeOf<false>();
    // The path form bakes the file: vertices are refused, and so is the url the build writes.
    expectTypeOf<Takes<["./a.glb", { vertices: Float32Array }]>>().toEqualTypeOf<false>();
    expectTypeOf<Takes<["./a.glb", { __bvhUrl: string }]>>().toEqualTypeOf<false>();
  });

  // The calls a baked mesh refuses are proven by tests/types/mesh-collider-refusals.test.ts.
  it("useMeshCollider takes a preloaded handle with options", () => {
    const vertices = new Float32Array(0);
    const handle = preloadMeshCollider("bvh-1.bin");
    expectTypeOf(useMeshCollider).returns.toEqualTypeOf<MeshColliderHandle3D>();
    useMeshCollider(handle);
    useMeshCollider(handle, { friction: 1, layer: "ground", sensor: true });
    useMeshCollider(handle, {});
    useMeshCollider({ vertices });
    useMeshCollider("./a.glb", { mesh: "T" });
  });
});
