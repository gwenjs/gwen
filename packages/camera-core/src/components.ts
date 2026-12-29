// packages/camera-core/src/components.ts
/**
 * @file ECS component definitions for the camera system.
 *
 * All SoA arrays are indexed by EntityId.
 * String data (viewportId) and object data (CameraPathData) live in separate
 * Maps — see `getCameraStores` in camera-stores.ts.
 */

import { defineComponent, Types } from "#gwen/core";

/**
 * Core camera component. One per camera entity.
 *
 * projectionType: 0 = orthographic, 1 = perspective
 * active: 0 = inactive, 1 = active
 *
 * The `viewportId` string is stored in `getCameraStores(engine).viewports`,
 * not here — strings cannot live in SoA buffers.
 *
 * `noPlace` 1: no place yet, the first pose a follow reads is taken at once. 0 (default) glides.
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
    noPlace: Types.u32, // 1 = no place yet
  },
  defaults: { noPlace: 0 },
});

/**
 * Follow-target behaviour. `CameraSystem` moves the camera toward the transform of the target
 * entity each frame (2D for an orthographic camera, 3D for a perspective one), never toward its
 * `Camera` component.
 *
 * - `entityId` is a `Types.entity` field: `{ index, generation }`, as returned by
 *   `unpackEntityId(id)` from `@gwenjs/core`. Added without it, the empty reference (both lanes
 *   4294967295) follows nothing.
 * - `source`: 0 from the camera projection, 1 the 2D transform, 2 the 3D one. A 2D sample has z = 0.
 * - `offsetSpace`: 0 keeps the offset on the world axes, 1 turns it with the heading of the target:
 *   the yaw of a 3D target, the `rotation` of a 2D one (`follow-heading.ts`). Any other value
 *   follows as 0.
 * - `lerp` in [0, 1]: a frame covers `1 - (1 - lerp) ** (dt * 60)` of the distance.
 *
 * The camera stays put while the history of the target is not committed yet, and when the target
 * is destroyed, recycled or has no such transform, or is a pooled target that its pool released
 * (the actor needs at least one component row for the pool to mark it dormant). A camera that
 * loses its target this way fires `camera:follow-lost` once and keeps its last position. A
 * released pooled target is followed again once the pool acquires it.
 *
 * A camera that holds both follows its target: the frame ignores the path. Only `setCameraFollow`
 * removes the stored path and the `CameraPath` component; adding a `FollowTarget` by hand does not.
 */
export const FollowTarget = defineComponent({
  name: "FollowTarget",
  schema: {
    entityId: Types.entity,
    lerp: Types.f32,
    offsetX: Types.f32,
    offsetY: Types.f32,
    offsetZ: Types.f32,
    source: Types.u32, // 0 = from the projection, 1 = 2D, 2 = 3D
    offsetSpace: Types.u32, // 0 = world, 1 = heading
  },
  defaults: { source: 0, offsetSpace: 0 },
});

/**
 * Spatial clamp. `CameraSystem` clamps `Camera.x/y/z` to [min, max] after
 * applying follow/path each frame.
 *
 * - `holds`, orthographic cameras only: 0 (default) keeps what the camera shows inside x and y, by
 *   the size of its viewport and its zoom; 1 keeps its centre inside. A perspective camera ignores
 *   it, and `z` is always limited on the place.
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
    holds: Types.u32, // 0 = view, 1 = centre
  },
  defaults: { holds: 0 },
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
 * A camera that also holds a `FollowTarget` follows its target and ignores this path.
 * `setCameraFollow` removes this component.
 */
export const CameraPath = defineComponent({
  name: "CameraPath",
  schema: {
    index: Types.u32,
    progress: Types.f32,
  },
});
