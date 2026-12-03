// packages/camera-core/src/components.ts
/**
 * @file ECS component definitions for the camera system.
 *
 * All SoA arrays are indexed by EntityId.
 * String data (viewportId) and object data (CameraPathData) live in separate
 * Maps — see `getCameraStores` in camera-stores.ts.
 */

import { defineComponent, Types } from "@gwenjs/core";

/**
 * Core camera component. One per camera entity.
 *
 * projectionType: 0 = orthographic, 1 = perspective
 * active: 0 = inactive, 1 = active
 *
 * The `viewportId` string is stored in `getCameraStores(engine).viewports`,
 * not here — strings cannot live in SoA buffers.
 */
export const Camera = defineComponent({
  name: "Camera",
  schema: {
    active: Types.u32,
    priority: Types.f32,
    x: Types.f32,
    y: Types.f32,
    z: Types.f32,
    rotX: Types.f32,
    rotY: Types.f32,
    rotZ: Types.f32,
    projectionType: Types.u32, // 0 = orthographic, 1 = perspective
    zoom: Types.f32, // orthographic
    fov: Types.f32, // perspective, radians
    near: Types.f32,
    far: Types.f32,
  },
});

/**
 * Follow-target behaviour. When present on a camera entity, `CameraSystem`
 * lerps the camera position toward the target entity's Camera x/y/z each frame.
 *
 * `entityId` is a `Types.entity` field: `{ index, generation }`, as returned by
 * `unpackEntityId(id)` from `@gwenjs/core`. A `FollowTarget` added without `entityId` holds the
 * empty reference (both lanes 4294967295) and follows nothing. A target that is destroyed,
 * recycled or dormant (a released actor pool slot) is not followed either.
 *
 * Mutually exclusive with `CameraPath` — adding FollowTarget removes CameraPath and vice versa.
 */
export const FollowTarget = defineComponent({
  name: "FollowTarget",
  schema: {
    entityId: Types.entity,
    lerp: Types.f32,
    offsetX: Types.f32,
    offsetY: Types.f32,
    offsetZ: Types.f32,
  },
});

/**
 * Spatial clamp. `CameraSystem` clamps `Camera.x/y/z` to [min, max] after
 * applying follow/path each frame.
 */
export const CameraBounds = defineComponent({
  name: "CameraBounds",
  schema: {
    minX: Types.f32,
    minY: Types.f32,
    minZ: Types.f32,
    maxX: Types.f32,
    maxY: Types.f32,
    maxZ: Types.f32,
  },
});

/**
 * Trauma-based screen shake.
 *
 * - `trauma` accumulates (clamped to [0,1]) and decays by `decay` per second.
 * - `CameraSystem` computes a shake each frame proportional to trauma² and adds it to the final
 *   `CameraState.worldTransform` **without** modifying `Camera.x/y/z` or `rotX/Y/Z`.
 * - `maxX`/`maxY` move the camera along its own right and up axes: screen pixels on an
 *   orthographic camera (divided by `zoom`), world units on a perspective one.
 * - `maxPitch`/`maxYaw`/`maxRoll` turn the camera, in radians. An orthographic camera applies
 *   only `maxRoll`.
 *
 * Add it through `addCameraShake` or a camera prefab: they fill the defaults of the projection.
 * A component added by hand without the angle fields has angles of 0: it does not turn.
 */
export const CameraShake = defineComponent({
  name: "CameraShake",
  schema: {
    trauma: Types.f32,
    decay: Types.f32,
    maxX: Types.f32,
    maxY: Types.f32,
    maxPitch: Types.f32,
    maxYaw: Types.f32,
    maxRoll: Types.f32,
  },
  defaults: { maxPitch: 0, maxYaw: 0, maxRoll: 0 },
});

/**
 * Path-following behaviour. The waypoints and options are stored in
 * `getCameraStores(engine).paths`. This component tracks position in the path.
 *
 * Mutually exclusive with `FollowTarget`.
 */
export const CameraPath = defineComponent({
  name: "CameraPath",
  schema: {
    index: Types.u32,
    progress: Types.f32,
  },
});
