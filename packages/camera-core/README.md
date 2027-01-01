# `@gwenjs/camera-core`

ECS camera system for Gwen. Provides the components, `CameraSystem` orchestrator, per-engine camera verbs, and `CameraCorePlugin` shared by `@gwenjs/camera2d` and `@gwenjs/camera3d`.

> **Note** — you normally do not install this package directly. When a plugin declares `requires: { plugins: ['camera-core'] }`, the build installs `CameraCorePlugin` first and resolves the package from `@gwenjs/app`, so your project needs no direct dependency on it. Until a camera plugin declares it, another plugin or user code installs it. User code that imports it directly still installs it and depends on it.

## Installation

```sh
npm install @gwenjs/camera-core
```

## Quick start

Since `camera-core` is a low-level primitive, the canonical way to use it is via a
`gwen.config.ts` with `CameraCorePlugin` and a setup system:

```ts
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { useEngine } from "@gwenjs/core";
import { useViewportManager } from "@gwenjs/renderer-core";
import { CameraCorePlugin, Camera, setCameraViewport } from "@gwenjs/camera-core";

const CameraSetupSystem = defineSystem("CameraSetupSystem", () => {
  const engine = useEngine();
  const viewports = useViewportManager();

  // Register a full-screen viewport (normalized [0–1])
  viewports.set("main", { x: 0, y: 0, width: 1, height: 1 });

  // Create the camera entity
  const camId = engine.createEntity();
  engine.addComponent(camId, Camera, {
    active: 1,
    priority: 0,
    projectionType: 0, // 0 = orthographic, 1 = perspective
    x: 0,
    y: 0,
    z: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    zoom: 1,
    fov: Math.PI / 3,
    near: -1000,
    far: 1000,
  });
  setCameraViewport(engine, camId, "main");
});

export default defineConfig({
  plugins: [CameraCorePlugin(), CameraSetupSystem],
});
```

## ECS components

| Component      | Purpose                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `Camera`       | Core camera state — position, rotation, projection, active flag, priority                       |
| `FollowTarget` | Moves the camera toward the transform of another entity each frame                              |
| `CameraBounds` | Limits what an orthographic camera shows, or the position of a camera, after movement           |
| `CameraShake`  | Trauma-based screen shake — shakes the rendered camera only, never `Camera.x/y/z` or `rotX/Y/Z` |
| `CameraPath`   | ECS bookmark for path-following state (index + progress in current segment)                     |

### `Camera` fields

```ts
{
  active: 0 | 1,       // 0 = inactive, 1 = active
  priority: number,    // higher priority wins the viewport slot
  projectionType: 0 | 1, // 0 = orthographic, 1 = perspective
  x, y, z: number,    // world position
  rotX, rotY, rotZ: number, // euler rotation (radians)
  zoom: number,        // orthographic zoom
  fov: number,         // perspective field-of-view (radians)
  near, far: number,   // clipping planes
  noPlace: 0 | 1,      // 1 = no place yet
}
```

### A camera with no place

`noPlace: 1` on `Camera` says the camera has no place: it takes the first pose its follow reads at
once, offset and bounds included, then glides. The default, 0, glides from `x`, `y`, `z`, as prefabs
and `useCamera` do; `useCamera().setPosition` and a path give a place. A prefab asks for no place:
`definePrefab([OrthographicCameraPrefab, { def: Camera, defaults: { noPlace: 1 } }])`.

### `FollowTarget` fields

```ts
{
  // target entity, as unpackEntityId(id) returns it
  entityId: { index: number; generation: number },
  lerp: number,        // share of the distance covered per 1/60 s [0–1]
  offsetX, offsetY, offsetZ: number,
  source: number,      // 0 from the camera projection, 1 = 2D, 2 = 3D
  offsetSpace: number, // 0 world, 1 heading
}
```

`entityId` is a `Types.entity` field. Pass `unpackEntityId(id)` from `@gwenjs/core`. A `FollowTarget`
added without `entityId` holds the empty reference (both lanes 4294967295) and follows nothing.

A follow reads the pose of its target through `transform:2d` (orthographic camera) or `transform:3d`
(perspective camera), never its `Camera` component. `source` forces 1 = 2D or 2 = 3D; a 2D pose has
z = 0. A frame covers `1 - (1 - lerp) ** (dt * 60)` of the distance, `lerp` clamped to [0, 1]. The
camera stays put while the history of its target is not committed, and when the target is destroyed,
recycled or has no such transform. A pooled target that its pool released is lost: the camera keeps
its last position, `camera:follow-lost` fires with reason `"dormant"`, and the camera follows it
again once the pool acquires it. A pooled actor needs at least one component for the pool to mark it
dormant. The pose is one step behind the target. `offsetSpace` 0 adds the offset on the world axes
and 1 turns it with the heading of the target (see Heading offset); any other stored value follows
as world.

### `CameraBounds` fields

```ts
{ minX, minY, minZ, maxX, maxY, maxZ: number, holds: number }
```

An orthographic camera holds its **view** inside `minX`..`maxX` and `minY`..`maxY`: the size of its viewport divided by `zoom`, read at each step, so a resize applies at the next step.

- `holds: "center"` in `setBounds` (`holds: 1` on the component) limits the centre instead. A `setBounds` with no `holds` goes back to the view.
- A view not smaller than the bounds on an axis stays at their middle. A side at `Infinity` limits nothing.
- The shake comes after the limit, so it may show a little of the outside.
- A turned camera (`rotZ`, or a tilted one) is limited with the size of the view that is not turned.
- With no view size (no `screenService`, unregistered viewport, size 0) the centre is limited, and a dev build warns once, `CAMERA:BOUNDS_NO_VIEW_SIZE`.

A perspective camera ignores `holds`: its position is limited on x, y and z.

### `CameraShake` fields

```ts
{
  trauma: number,    // current trauma [0–1]; call addCameraShake to add to it
  decay: number,     // trauma lost per second
  maxX: number,      // peak offset on the camera right axis: screen pixels (orthographic), world units (perspective)
  maxY: number,      // peak offset on the camera up axis, same unit
  maxPitch: number,  // peak turn in radians (perspective only)
  maxYaw: number,    // peak turn in radians (perspective only)
  maxRoll: number,   // peak turn in radians
}
```

The offset follows the camera axes; an orthographic offset in pixels is divided by `zoom`. The turn is `q_base * q_shake`, so it is a turn about the camera's own axes at any base pose. Defaults come from one table, shared by the prefabs, `addCameraShake` and `useCamera().shake`:

| Field                | Orthographic | Perspective    |
| -------------------- | ------------ | -------------- |
| `decay`              | 1            | 1              |
| `maxX`, `maxY`       | 20 (pixels)  | 0              |
| `maxPitch`, `maxYaw` | 0            | 0.03 (radians) |
| `maxRoll`            | 0            | 0.03 (radians) |

## Engine verbs

`setCameraViewport`, `getCameraViewport`, `setCameraPath`, `getCameraPath`, `clearCameraPath`, `addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow` and `getCameraFollow` live on the package root. Each one takes the engine and the camera entity id. The five viewport and path verbs read or write that engine's stores from `getCameraStores`; `CameraSystem` and `useCamera` use those same stores. The two shake verbs write the `CameraShake` component and do not touch the stores. The three follow verbs write the `FollowTarget` component (see [Follow](#follow)). `getCameraPath` returns the stored object. `CameraSystem` adds to `elapsed` on it. `setCameraPath` throws `CameraEmptyPathError` (`CAMERA:EMPTY_PATH`) when `waypoints` is empty. `setCameraViewport` only stores the id. It does not check that the viewport exists, same as `setViewport`.

`addCameraShake(engine, camId, intensity, opts?)` adds trauma (the total is capped at 1) and stores `opts` (`decay`, `maxOffset`, `maxAngle`); an omitted option keeps its stored value. It throws `CameraInvalidShakeOptionsError` (`CAMERA:INVALID_SHAKE_OPTIONS`) for an argument out of range, for example `maxAngle: 10` (degrees, not radians), then `CameraNotACameraError` (`CAMERA:NOT_A_CAMERA`) when `camId` is not a live entity with a `Camera`. `clearCameraShake(engine, camId)` sets trauma to 0 and keeps the options.

```ts
import {
  setCameraViewport,
  setCameraPath,
  getCameraPath,
  clearCameraPath,
  addCameraShake,
  clearCameraShake,
  type CameraPathData,
} from "@gwenjs/camera-core";

const pathData: CameraPathData = {
  waypoints: [
    { position: { x: 200, y: 0, z: 0 }, duration: 1.5, easing: "easeInOut" },
    { position: { x: 200, y: 300, z: 0 }, duration: 1.0 },
  ],
  opts: { loop: false, onComplete: () => console.log("done") },
  elapsed: 0,
};

setCameraViewport(engine, camId, "main");
setCameraPath(engine, camId, pathData);
engine.addComponent(camId, CameraPath, { index: 0, progress: 0 });

getCameraPath(engine, camId); // the same pathData object
clearCameraPath(engine, camId);

addCameraShake(engine, camId, 0.6, { decay: 2, maxAngle: { roll: 0.1 } });
clearCameraShake(engine, camId);
```

A path plays every field of its waypoints along `easing`, and calls `onWaypoint(index)` for each one reached. See [the API page](https://gwenjs.github.io/gwen/api/camera-core#camera-paths).

While a chunk loop is open, the two shake verbs, `setCameraFollow`, `clearCameraFollow` and `setCameraClock` count what the engine holds back: `destroyEntity`, `removeComponent` and the `addComponent` of a component the entity does not have, or whose removal is waiting (an add of a component the entity already has applies at once). A camera made there is accepted and a camera removed there throws `CAMERA:NOT_A_CAMERA`.

`setCameraFollow` counts them for its target too. A target made there is accepted, and the camera follows it from the first frame after the loop. A target destroyed there, also one made there, throws `CAMERA:FOLLOW_TARGET_DEAD`. A call made before the destroy is accepted, and `camera:follow-lost` then says `destroyed`. The transform of a target made there is not checked: its actor factory runs when the loop closes, so a target with none is accepted and `camera:follow-lost` then says `no-transform`. A pooled slot that `acquire()` takes back there still reads dormant until the loop closes, and throws `CAMERA:FOLLOW_TARGET_DORMANT`.

## Follow

A camera that holds a `FollowTarget` reads its target through one reader per engine, and `CameraSystem` uses the same one that `getCameraTargetReader(engine)` returns. Anything else that needs the pose of a followed entity (a look-at, a HUD marker) shares its tracked ref.

```ts
import { getCameraTargetReader, CameraTargetStatus } from "@gwenjs/camera-core";
import { unpackEntityId } from "@gwenjs/core";

const reader = getCameraTargetReader(engine);
const pose = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
const { index, generation } = unpackEntityId(targetId);

// Call it every frame: it writes `pose` only when the status is Ok.
if (reader.read2D(index, generation, pose) === CameraTargetStatus.Ok) {
  // pose.x and pose.y are where the target is drawn
}
```

`read2D(index, generation, out)` reads `transform:2d` and `read3D(index, generation, out)` reads `transform:3d`. Neither takes a bigint. Each returns one of five statuses:

| Status                               | Meaning                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CameraTargetStatus.Ok` (0)          | `out` holds the pose                                                                                                                                         |
| `CameraTargetStatus.Pending` (1)     | The history of the target is not committed yet, or its create waits for the close of a chunk loop. `out` is untouched: read again next frame                 |
| `CameraTargetStatus.NoTransform` (2) | The target is alive and has no transform of that kind                                                                                                        |
| `CameraTargetStatus.Gone` (3)        | The target is destroyed, or its slot was recycled for another entity                                                                                         |
| `CameraTargetStatus.Dormant` (4)     | The target is a pooled actor that its pool released. `out` is untouched. It wins over `NoTransform`, and the slot reads `Ok` again once the pool acquires it |

The reader owns the lifetime of the refs it tracks. A ref goes back after two update ticks without a read, whichever phase the readers run in, and when the engine stops. Read every frame, or the next read starts at `Pending`. A `FollowTarget` with no `entityId` is not a target: do not read it.

### Follow verbs

`setCameraFollow(engine, camId, targetId, opts?)` makes a camera follow a target, `clearCameraFollow(engine, camId)` stops it and `getCameraFollow(engine, camId)` reads it. Write the `FollowTarget` component by hand only when you need its raw fields.

```ts
import { setCameraFollow, getCameraFollow, clearCameraFollow } from "@gwenjs/camera-core";

setCameraFollow(engine, camId, playerId, { lerp: 0.2, offset: { y: -40 } });
getCameraFollow(engine, camId); // { targetId, lerp: 0.20000000298, offset: { x: 0, y: -40, z: 0 }, source: "2d", offsetSpace: "world" }
clearCameraFollow(engine, camId); // the camera stays where it is
```

`opts` is a `FollowOpts`:

| Option        | Meaning                                                                                                    | Default                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `lerp`        | Share of the distance covered per 1/60 s, from 0 to 1                                                      | `0.1`                                                                            |
| `offset`      | `{ x?, y?, z? }` added to the target position, finite numbers. An omitted axis is 0                        | 0 on each axis                                                                   |
| `source`      | `"2d"` or `"3d"`: the transform to read                                                                    | The 2D transform for an orthographic camera, the 3D one for a perspective camera |
| `offsetSpace` | `"world"` or `"heading"`: the space of `offset`. `"heading"` turns it with the target (see Heading offset) | `"world"`                                                                        |

`setCameraFollow` replaces the whole follow: an option you omit goes back to its default, it does not keep the value of the previous call. It removes the stored path and the `CameraPath` component of the camera, so a path that was running stops and its `onComplete` and `onWaypoint` do not fire. It reads the target once, so the camera tracks it from the first frame.

It checks in this order, and writes nothing when a check fails:

| Code                                | When                                                                                                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CAMERA:INVALID_FOLLOW_OPTIONS`     | `lerp` is not a number from 0 to 1, an `offset` axis is not finite, `source` is not `"2d"` or `"3d"`, or `offsetSpace` is not `"world"` or `"heading"`                                                                                                         |
| `CAMERA:NOT_A_CAMERA`               | `camId` is destroyed or has no `Camera` component                                                                                                                                                                                                              |
| `CAMERA:FOLLOW_TARGET_DEAD`         | The target is destroyed, or its slot was reused by another entity                                                                                                                                                                                              |
| `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` | The target is alive and has no transform of the wanted kind. A `Camera` component on the target is not read                                                                                                                                                    |
| `CAMERA:FOLLOW_TARGET_DORMANT`      | The target is a pooled actor that its pool released. A released target with no transform of the wanted kind gets `CAMERA:FOLLOW_TARGET_NO_TRANSFORM`. The pool releases at the end of the frame, so a follow asked in the frame of the `release()` is accepted |

`clearCameraFollow` throws `CAMERA:NOT_A_CAMERA` for an id that is not a live camera. A camera with no follow is left as it is. A camera that follows stays where it is.

`getCameraFollow` returns `{ targetId, lerp, offset, source, offsetSpace }`, with `source` resolved to `"2d"` or `"3d"`: the transform the frame reads. `offsetSpace` is `"world"` or `"heading"`. An XR camera reports the rule of its `source` option (`"2d"` when omitted) although the frame reads nothing. It returns `undefined` for an id that is not a live camera, a camera with no follow, and a `FollowTarget` with no `entityId`. `lerp` and `offset` are 32-bit floats: `0.2` reads back as `0.20000000298`.

An XR camera reads no transform. `setCameraFollow` writes the follow when the target is alive, and the frame leaves the camera alone.

### Heading offset

`offset` is added on the world axes unless the follow has `offsetSpace: "heading"`. Then it turns with the target, so the camera keeps its place relative to the way the target faces.

- A 3D target: the heading is its yaw, the angle of `f = q * (0, 0, -1)` in the xz plane (forward is -Z, `packages/math/src/quat.ts:106`). At yaw 0 the offset is unchanged. At yaw PI/2 (the target faces -X) `{ z: 6 }` becomes `{ x: 6 }`. Only the yaw of a 3D target turns the offset: pitch and roll do not move the camera. A target that looks straight up or straight down has no heading: the offset is not turned.
- A 2D target: the heading is its `rotation`. The offset turns in the xy plane: `{ y: 10 }` at PI/2 becomes `{ x: -10 }`, and `z` is kept.
- The transform the follow reads picks the formula, not the projection: a perspective camera with `source: "2d"` turns the offset in the xy plane.
- Scale is not read: a sprite mirrored with `scaleX = -1` does not flip the offset.
- The pose is the committed one, so the offset turns one step after the target (`packages/camera-core/src/target-reader.ts:8`, `docs/essentials/engine.md:304`).
- The camera moves toward the rotated goal along a straight lerp. It does not orbit the target. The follow moves the camera and never turns it (`packages/camera-core/src/camera-system.ts:223-240`).
- A `FollowTarget` written by hand with an `offsetSpace` other than 0 or 1 follows as world. `setCameraFollow` throws `CAMERA:INVALID_FOLLOW_OPTIONS` for a value other than `"world"` or `"heading"`.

A third-person camera is one recipe, not a default: 3 up and 6 behind a target that faces -Z, whatever way it turns.

```ts
setCameraFollow(engine, camId, playerId, { offset: { y: 3, z: 6 }, offsetSpace: "heading" });
```

### Lost targets

When a camera loses the target it follows, `CameraSystem` fires `camera:follow-lost` once, after the camera loop of that frame, and the camera keeps its last position.

| `reason`         | Status read                                                                       | What else happens                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `"destroyed"`    | `Gone`: the target is destroyed or its slot was recycled                          | Nothing: the hook is the only report. Nothing goes on `engine.errors`                                                                      |
| `"no-transform"` | `NoTransform`: the target is alive with no transform of the kind the camera reads | `CameraSystem` logs `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` once with `engine.logger.error`, next to the hook. Nothing goes on `engine.errors` |
| `"dormant"`      | `Dormant`: the target is a pooled actor that its pool released                    | Nothing: the hook is the only report. No log, nothing goes on `engine.errors`. The camera follows the slot again once the pool acquires it |

```ts
engine.hooks.hook("camera:follow-lost", ({ cameraId, targetId, reason }) => {
  // reason is "destroyed", "no-transform" or "dormant"
  console.log(`camera ${cameraId} lost ${targetId}: ${reason}`);
});
```

The hook fires again for the same camera only after it followed a target again (`Ok`), points at another one, or comes back after a pass in which it was inactive or had no viewport. A `Pending` read fires nothing. A `FollowTarget` with no `entityId` follows nothing and fires nothing. A target with no transform that is then destroyed is reported once, for the lost transform. A pooled target that its pool released and that is then destroyed is reported once, as `"dormant"`. A handler of the hook can call `setCameraFollow` to follow another target.

## Side-car stores

Strings and complex objects cannot be stored in SoA buffers. The maps (`viewports`, `paths`, `matrices`) stay on the engine. `@gwenjs/camera-core/internal` exposes `getCameraStores` with no semver guarantee. Viewport and path data on the public entry go through the verbs above.

## Engine hooks

`CameraSystem` emits these hooks each frame via `engine.hooks`:

| Hook                 | Payload                                                                                          | When                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `camera:activate`    | `{ viewportId: string, entityId: EntityId }`                                                     | First time a camera becomes active on a viewport                                                       |
| `camera:deactivate`  | `{ viewportId: string }`                                                                         | The active camera is deactivated with no replacement                                                   |
| `camera:switch`      | `{ viewportId: string, from: EntityId, to: EntityId }`                                           | Active camera changes from one entity to another                                                       |
| `camera:follow-lost` | `{ cameraId: EntityId, targetId: EntityId, reason: "destroyed" \| "no-transform" \| "dormant" }` | A camera loses the target it follows, once; the camera keeps its last position (see [Follow](#follow)) |

```ts
engine.hooks.hook("camera:activate", ({ viewportId, entityId }) => {
  console.log(`camera ${entityId} is now active on ${viewportId}`);
});
```

`viewport:*` hooks (`viewport:add`, `viewport:resize`, `viewport:remove`) are declared in `@gwenjs/schema`.

## Camera adjusters

`addCameraAdjuster(engine, owner, adjust)` is for package authors: it writes a camera once it has its place, in a step and in a picture that pushes a camera or shows one another camera hid. `camera.waypoint` is the path waypoint that moved it in a step. The place written is for this pass only; the rotation is kept in `Camera.rotX/Y/Z`. See [the API page](https://gwenjs.github.io/gwen/api/camera-core#camera-adjusters).

## `CameraSystem` pipeline (per frame)

1. `CameraManager.clearFrame()` — stale states are discarded
2. For each row of the `useQuery([Camera])` chunk query with `active = 1` (the camera's own `FollowTarget`, `CameraPath`, `CameraBounds` and `CameraShake` are found by component lookups; the pass is one open chunk loop; `onWaypoint` and `onComplete` run once it is closed):
   - Apply `FollowTarget` (time-based lerp toward the transform of the target) — **or** advance the camera path: place, rotation, zoom or fov
   - Clamp to `CameraBounds`
   - Run the adjusters of `addCameraAdjuster`
   - Compute the `CameraShake` offset and turn (does **not** modify `Camera.x/y/z` or `Camera.rotX/Y/Z`)
   - Push `CameraState` to `CameraManager`
3. Detect semantic changes per viewport and emit `camera:activate / deactivate / switch`
4. Emit `camera:follow-lost` for every follow that lost its target in this pass

## Multi-camera / priority

Multiple cameras can target the same viewport. The one with the highest `Camera.priority` wins. On equal priority, the last entity to push its state wins.

## Building a custom camera handle

If `camera2d`/`camera3d` don't fit your needs, you can build your own on top of `camera-core`:

```ts
import { CameraCorePlugin, Camera } from "@gwenjs/camera-core";
import { useCameraManager } from "@gwenjs/renderer-core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

// gwen:viewports must already be installed.
// The bounds provider is registered when gwen:screen is installed before it.
await engine.use(CameraCorePlugin());

// Your system reads CameraManager after CameraSystem runs
const MyRenderSystem = defineSystem("MyRenderSystem", () => {
  const cameras = useCameraManager();
  onUpdate(() => {
    const state = cameras.get("main");
    if (state) {
      const { x, y, z } = state.worldTransform.position;
      // apply to your renderer
    }
  });
});
```

## Public exports

### `.`

<!-- readme-exports:start . generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Camera`, `CameraBounds`, `CameraCorePlugin`, `CameraEmptyPathError`, `CameraErrorCodes`, `CameraFollowTargetDeadError`, `CameraFollowTargetDormantError`, `CameraFollowTargetNoTransformError`, `CameraInvalidClockError`, `CameraInvalidFollowOptionsError`, `CameraInvalidShakeOptionsError`, `CameraNotACameraError`, `CameraPath`, `CameraShake`, `CameraSystem`, `CameraTargetStatus`, `CameraViewportNotFoundError`, `FollowTarget`, `OrthographicCameraPrefab`, `PerspectiveCameraPrefab`, `XRCameraPrefab`, `addCameraAdjuster`, `addCameraShake`, `clearCameraFollow`, `clearCameraPath`, `clearCameraShake`, `getCameraClock`, `getCameraFollow`, `getCameraPath`, `getCameraTargetReader`, `getCameraViewport`, `getRealClockCameras`, `setCameraClock`, `setCameraFollow`, `setCameraPath`, `setCameraViewport`, `useCamera`, `useXRCamera`

Types: `AdjustedCamera`, `BlendOpts`, `BoundsOpts2D`, `BoundsOpts3D`, `Camera2DHandle`, `Camera2DOpts`, `Camera3DHandle`, `Camera3DOpts`, `CameraAdjuster`, `CameraClock`, `CameraErrorCode`, `CameraFollowInfo`, `CameraHandleBase`, `CameraPathData`, `CameraState`, `CameraTargetReader`, `CameraTargetSource`, `CameraWaypoint`, `EasingName`, `FollowOffsetSpace`, `FollowOpts`, `PathOpts`, `ShakeOpts`, `XRCameraHandle`, `XRCameraOpts`, `XRViewData`

<!-- readme-exports:end -->

### `./module`

<!-- readme-exports:start ./module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `default`

Types: none

<!-- readme-exports:end -->

### `./internal`

no semver guarantee — framework packages and generated code only

<!-- readme-exports:start ./internal generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `getCameraStores`

Types: `CameraStores`

<!-- readme-exports:end -->

`CameraStores` — Per-engine camera side stores.
