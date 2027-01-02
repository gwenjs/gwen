---
title: '@gwenjs/camera-core'
description: ECS camera system — components, CameraSystem pipeline, engine verbs, side-car stores, and engine hooks.
---

# `@gwenjs/camera-core`

Low-level ECS camera system shared by `@gwenjs/camera2d` and `@gwenjs/camera3d`. Provides
components, the `CameraSystem` orchestrator, per-engine camera verbs, side-car stores, and
`CameraCorePlugin`.

> **Note** — You normally do not install this package directly. When a plugin declares
> `requires: { plugins: ['camera-core'] }`, the build installs `CameraCorePlugin` first and resolves
> the package from `@gwenjs/app`, so your project needs no direct dependency on it. Until a camera
> plugin declares it, another plugin or user code installs it. User code that imports it directly
> still installs it and depends on it.

```bash
pnpm add @gwenjs/camera-core
```

## Quick start

```ts check
// src/camera-setup.ts
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'
import { Camera, setCameraViewport } from '@gwenjs/camera-core'

export const CameraSetupSystem = defineSystem('CameraSetupSystem', () => {
  const engine = useEngine()

  const camId = engine.createEntity()
  engine.addComponent(camId, Camera, {
    active: 1,
    priority: 0,
    projectionType: 0,
    x: 0, y: 0, z: 0,
    rotX: 0, rotY: 0, rotZ: 0,
    zoom: 1,
    fov: Math.PI / 3,
    near: -1000,
    far: 1000,
  })
  // already registered when this factory runs: declared, or the default
  setCameraViewport(engine, camId, 'main')
})
```

The system lives in a module of its own. The config declares both plugins by package and export:

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  plugins: [
    { src: '@gwenjs/camera-core', export: 'CameraCorePlugin' },
    { src: './src/camera-setup', export: 'CameraSetupSystem' },
  ],
})
```

## ECS components

| Component | Purpose |
|---|---|
| `Camera` | Core state — position, rotation, projection, active flag, priority |
| `FollowTarget` | Moves the camera toward the transform of another entity each frame |
| `CameraBounds` | Limits what an orthographic camera shows, or the position of a camera, after movement |
| `CameraShake` | Trauma-based screen shake — moves and turns the rendered camera without modifying `Camera.x/y/z` or `rotX/Y/Z` |
| `CameraPath` | Bookmark for path-following state (current waypoint index + progress) |

### `Camera` fields

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { Camera as CameraDef } from '@gwenjs/camera-core'

interface Camera {
  active: number // 0 = inactive, 1 = active
  priority: number // higher priority wins the viewport slot
  projectionType: number // 0 = orthographic, 1 = perspective
  x: number // world position
  y: number
  z: number
  rotX: number // Euler rotation (radians)
  rotY: number
  rotZ: number
  zoom: number // orthographic zoom factor
  fov: number // perspective field-of-view (radians)
  near: number // clipping planes
  far: number
  noPlace: number // 1 = no place yet
}

declare const real: InferComponent<typeof CameraDef>
const shown: Camera = real
declare const own: Camera
const back: InferComponent<typeof CameraDef> = own
```

### A camera with no place {#camera-no-place}

`noPlace: 1` on `Camera` says the camera has no place: it takes the first pose its follow reads at
once, offset and bounds included, then glides. The default, 0, glides from `x`, `y`, `z`, as prefabs
and `useCamera` do; `useCamera().setPosition` and a path give a place. A prefab asks for no place:
`definePrefab([OrthographicCameraPrefab, { def: Camera, defaults: { noPlace: 1 } }])`.

### `FollowTarget` fields

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { FollowTarget as FollowTargetDef } from '@gwenjs/camera-core'

interface FollowTarget {
  // target entity, as unpackEntityId(id) returns it
  entityId: { index: number; generation: number }
  lerp: number // share of the distance covered per 1/60 s [0–1]
  offsetX: number
  offsetY: number
  offsetZ: number
  source: number // 0 from the camera projection, 1 = 2D, 2 = 3D
  offsetSpace: number // 0 world, 1 heading
}

declare const real: InferComponent<typeof FollowTargetDef>
const shown: FollowTarget = real
declare const own: FollowTarget
const back: InferComponent<typeof FollowTargetDef> = own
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

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { CameraBounds as CameraBoundsDef } from '@gwenjs/camera-core'

interface CameraBounds {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
  holds: number // orthographic only: 0 (default) the view, 1 the centre
}

declare const real: InferComponent<typeof CameraBoundsDef>
const shown: CameraBounds = real
declare const own: CameraBounds
const back: InferComponent<typeof CameraBoundsDef> = own
```

An orthographic camera holds its **view**: what it shows stays inside `minX`..`maxX` and `minY`..`maxY`. The view is the size of its viewport divided by `zoom`, read at each step, so a new zoom, container size or region applies at the next step.

- To limit the centre of the camera instead, pass `holds: "center"` to `setBounds` (`holds: 1` on the component). A `setBounds` with no `holds` goes back to the view.
- On an axis where the view is not smaller than the bounds, the camera stays at the middle of the bounds.
- A side at `Infinity` limits nothing. The other side still does.
- The shake comes after the limit, so it may show a little of the outside.
- A turned camera (`rotZ`, or a tilted one) is limited with the size of the view that is not turned.
- With no view size (no `screenService`, a viewport that is not registered, a size of 0), the centre is limited, and a dev build warns once, [`CAMERA:BOUNDS_NO_VIEW_SIZE`](/api/errors#camera-bounds-no-view-size). A `zoom` that is 0, negative or not finite limits the centre too.

A perspective camera ignores `holds`: its position is limited on x, y and z. An orthographic camera limits `z` on its position.

### `CameraShake` fields

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { CameraShake as CameraShakeDef } from '@gwenjs/camera-core'

interface CameraShake {
  trauma: number // current trauma [0–1] — call addCameraShake to add to it
  decay: number // trauma lost per second
  maxX: number // peak offset on the camera right axis: pixels (orthographic), world units (perspective)
  maxY: number // peak offset on the camera up axis, same unit
  maxPitch: number // peak turn in radians (perspective only)
  maxYaw: number // peak turn in radians (perspective only)
  maxRoll: number // peak turn in radians
}

declare const real: InferComponent<typeof CameraShakeDef>
const shown: CameraShake = real
declare const own: CameraShake
const back: InferComponent<typeof CameraShakeDef> = own
```

An orthographic offset is in screen pixels: the world offset is `maxX / zoom`. The turn is `q_base * q_shake`, written back as the Euler angles the renderer reads, so it turns the camera about its own axes at any base pose. One table of defaults feeds the prefabs, `addCameraShake` and `useCamera().shake`:

| Field | Orthographic | Perspective |
|---|---|---|
| `decay` | 1 | 1 |
| `maxX`, `maxY` | 20 (pixels) | 0 |
| `maxPitch`, `maxYaw` | 0 | 0.03 (radians) |
| `maxRoll` | 0 | 0.03 (radians) |

Limits:

- A turn about one axis keeps the view direction within its `maxAngle`. A number `maxAngle` sets pitch and yaw together: the view direction can then move by up to `sqrt(2) * maxAngle`. Roll never moves it.
- At a base pitch of exactly ±PI/2, yaw and roll cannot be told apart. The pushed angles may split the turn differently from `Camera.rotX/Y/Z`; the orientation and the view matrix are the same.
- A `CameraShake` added by hand without the angle fields does not turn the camera. Add it through `addCameraShake` or a prefab.

## Engine verbs

`setCameraViewport`, `getCameraViewport`, `setCameraPath`, `getCameraPath`, `clearCameraPath`, `addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow` and `getCameraFollow` live on the package root. Each one takes the engine and the camera entity id. The five viewport and path verbs read or write that engine's stores from `getCameraStores`; `CameraSystem` and `useCamera` use those same stores. The two shake verbs write the `CameraShake` component and do not touch the stores. The three follow verbs write the `FollowTarget` component (see [Follow](#follow)). `getCameraPath` returns the stored object. `CameraSystem` adds to `elapsed` on it. `setCameraPath` throws `CameraEmptyPathError` (`CAMERA:EMPTY_PATH`) when `waypoints` is empty. `setCameraViewport` only stores the id. It does not check that the viewport exists, same as `setViewport`.

`addCameraShake(engine, camId, intensity, opts?)` adds trauma (the total is capped at 1) and stores `opts`; an omitted option keeps its stored value. An argument out of range throws `CameraInvalidShakeOptionsError` (`CAMERA:INVALID_SHAKE_OPTIONS`): `maxAngle` is in radians, so `10` (degrees) throws. An id that is not a live entity with a `Camera` throws `CameraNotACameraError` (`CAMERA:NOT_A_CAMERA`). Nothing is written in both cases. `clearCameraShake(engine, camId)` sets trauma to 0 and keeps the options.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'
import {
  CameraPath,
  setCameraViewport,
  setCameraPath,
  getCameraPath,
  clearCameraPath,
  addCameraShake,
  clearCameraShake,
  type CameraPathData,
} from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const camId: EntityId

const pathData: CameraPathData = {
  waypoints: [
    { position: { x: 200, y: 0, z: 0 }, duration: 1.5, easing: 'easeInOut' },
    { position: { x: 200, y: 300, z: 0 }, duration: 1.0 },
  ],
  opts: { loop: false, onComplete: () => console.log('done') },
  elapsed: 0,
}

setCameraViewport(engine, camId, 'main')
setCameraPath(engine, camId, pathData)
engine.addComponent(camId, CameraPath, { index: 0, progress: 0 })

getCameraPath(engine, camId) // the same pathData object
clearCameraPath(engine, camId)

addCameraShake(engine, camId, 0.6, { decay: 2, maxAngle: { roll: 0.1 } })
clearCameraShake(engine, camId)
```

### Calls in a query loop {#verbs-in-a-query-loop}

While a chunk loop is open, the engine holds back `destroyEntity`, `removeComponent` and the `addComponent` of a component the entity does not have, or whose removal is waiting. An add of a component the entity already has applies at once. An actor spawned there runs its factory when the loop closes, still inside this window. `addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow` and `setCameraClock` count what is held back: a camera made there is accepted, a camera removed or destroyed there throws `CAMERA:NOT_A_CAMERA`, and two shakes add up as out of a loop.

`setCameraFollow` counts them for its target too. A target made there is accepted, and the camera follows it from the first frame after the loop. A target destroyed there, also one made there, throws `CAMERA:FOLLOW_TARGET_DEAD`. A call made before the destroy is accepted, and `camera:follow-lost` then says `destroyed`.

Three limits remain. The transform of a target made there is not checked: its actor factory runs when the loop closes, so a target with none is accepted and `camera:follow-lost` then says `no-transform`. A pooled slot that `acquire()` takes back there still reads dormant until the loop closes, and `setCameraFollow` throws `CAMERA:FOLLOW_TARGET_DORMANT`. `getCameraFollow` and `getCameraClock` answer what is stored until the loop closes.

## Camera paths {#camera-paths}

A camera with a stored path (`setCameraPath`) and a `CameraPath` component goes to one waypoint at a time, over its `duration` in seconds. A `duration` of 0 jumps. At most one waypoint is reached per step: the time left over is dropped.

- `position` starts from the waypoint before, else from the camera.
- `rotation` turns each axis by the short way. It is not written when `lookAt` is set.
- `zoom` (orthographic) and `fov` (perspective, radians) start from those of the camera.
- `easing` curves all of them: `linear` (default), or `easeIn`, `easeOut`, `easeInOut` followed by `Quad` or `Cubic`. With no suffix, the curve is `Quad`.

A field left out keeps its value. A step with no time moves nothing and calls nothing.

`onWaypoint(index)` is called once for each waypoint reached, the last one included. With no `loop`, `onComplete` follows. Both run once every camera of the step is pushed: what a call changes (place, rotation, path) is seen at the next step. In `onComplete` the path is already removed, so one started there plays. A call that sets, clears or replaces a path (`setCameraFollow`, `removeComponent(CameraPath)`, a destroyed camera) ends the calls of the old one.

## Follow

A camera that holds a `FollowTarget` reads its target through one reader per engine, and `CameraSystem` uses the same one that `getCameraTargetReader(engine)` returns. Anything else that needs the pose of a followed entity (a look-at, a HUD marker) shares its tracked ref.

The look-at of [Camera adjusters](#camera-adjusters) shows a read.

`read2D(index, generation, out)` reads `transform:2d` and `read3D(index, generation, out)` reads `transform:3d`. Neither takes a bigint. Each returns one of five statuses:

| Status | Meaning |
|---|---|
| `CameraTargetStatus.Ok` (0) | `out` holds the pose |
| `CameraTargetStatus.Pending` (1) | The history of the target is not committed yet, or its create waits for the close of a chunk loop. `out` is untouched: read again next frame |
| `CameraTargetStatus.NoTransform` (2) | The target is alive and has no transform of that kind |
| `CameraTargetStatus.Gone` (3) | The target is destroyed, or its slot was recycled for another entity |
| `CameraTargetStatus.Dormant` (4) | The target is a pooled actor that its pool released. `out` is untouched. It wins over `NoTransform`, and the slot reads `Ok` again once the pool acquires it |

The reader owns the lifetime of the refs it tracks. A ref goes back after two update ticks without a read, whichever phase the readers run in, and when the engine stops. Read every frame, or the next read starts at `Pending`. A `FollowTarget` with no `entityId` is not a target: do not read it.

### Follow verbs

`setCameraFollow(engine, camId, targetId, opts?)` makes a camera follow a target, `clearCameraFollow(engine, camId)` stops it and `getCameraFollow(engine, camId)` reads it. Write the `FollowTarget` component by hand only when you need its raw fields.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'
import { setCameraFollow, getCameraFollow, clearCameraFollow } from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const camId: EntityId
declare const playerId: EntityId

setCameraFollow(engine, camId, playerId, { lerp: 0.2, offset: { y: -40 } })
getCameraFollow(engine, camId) // { targetId, lerp: 0.20000000298, offset: { x: 0, y: -40, z: 0 }, source: '2d', offsetSpace: 'world' }
clearCameraFollow(engine, camId) // the camera stays where it is
```

`opts` is a `FollowOpts`:

| Option | Meaning | Default |
|---|---|---|
| `lerp` | Share of the distance covered per 1/60 s, from 0 to 1 | `0.1` |
| `offset` | `{ x?, y?, z? }` added to the target position, finite numbers. An omitted axis is 0 | 0 on each axis |
| `source` | `"2d"` or `"3d"`: the transform to read | The 2D transform for an orthographic camera, the 3D one for a perspective camera |
| `offsetSpace` | `"world"` or `"heading"`: the space of `offset`. `"heading"` turns it with the target (see Heading offset) | `"world"` |

`setCameraFollow` replaces the whole follow: an option you omit goes back to its default, it does not keep the value of the previous call. It removes the stored path and the `CameraPath` component of the camera, so a path that was running stops and its `onComplete` and `onWaypoint` do not fire. It reads the target once, so the camera tracks it from the first frame.

It checks in this order, and writes nothing when a check fails:

| Code | When |
|---|---|
| `CAMERA:INVALID_FOLLOW_OPTIONS` | `lerp` is not a number from 0 to 1, an `offset` axis is not finite, `source` is not `"2d"` or `"3d"`, or `offsetSpace` is not `"world"` or `"heading"` |
| `CAMERA:NOT_A_CAMERA` | `camId` is destroyed or has no `Camera` component |
| `CAMERA:FOLLOW_TARGET_DEAD` | The target is destroyed, or its slot was reused by another entity |
| `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` | The target is alive and has no transform of the wanted kind. A `Camera` component on the target is not read |
| `CAMERA:FOLLOW_TARGET_DORMANT` | The target is a pooled actor that its pool released. A released target with no transform of the wanted kind gets `CAMERA:FOLLOW_TARGET_NO_TRANSFORM`. The pool releases at the end of the frame, so a follow asked in the frame of the `release()` is accepted |

`clearCameraFollow` throws `CAMERA:NOT_A_CAMERA` for an id that is not a live camera. A camera with no follow is left as it is. A camera that follows stays where it is.

`getCameraFollow` returns `{ targetId, lerp, offset, source, offsetSpace }`, with `source` resolved to `"2d"` or `"3d"`: the transform the frame reads. `offsetSpace` is `"world"` or `"heading"`. An XR camera reports the rule of its `source` option (`"2d"` when omitted) although the frame reads nothing. It returns `undefined` for an id that is not a live camera, a camera with no follow, and a `FollowTarget` with no `entityId`. `lerp` and `offset` are 32-bit floats: `0.2` reads back as `0.20000000298`.

An XR camera reads no transform. `setCameraFollow` writes the follow when the target is alive, and the frame leaves the camera alone.

### Heading offset

`offset` is added on the world axes unless the follow has `offsetSpace: 'heading'`. Then it turns with the target, so the camera keeps its place relative to the way the target faces.

- A 3D target: the heading is its yaw, the angle of `f = q * (0, 0, -1)` in the xz plane (forward is -Z, `packages/math/src/quat.ts:106`). At yaw 0 the offset is unchanged. At yaw PI/2 (the target faces -X) `{ z: 6 }` becomes `{ x: 6 }`. Only the yaw of a 3D target turns the offset: pitch and roll do not move the camera. A target that looks straight up or straight down has no heading: the offset is not turned.
- A 2D target: the heading is its `rotation`. The offset turns in the xy plane: `{ y: 10 }` at PI/2 becomes `{ x: -10 }`, and `z` is kept.
- The transform the follow reads picks the formula, not the projection: a perspective camera with `source: '2d'` turns the offset in the xy plane.
- Scale is not read: a sprite mirrored with `scaleX = -1` does not flip the offset.
- The pose is the committed one, so the offset turns one step after the target (`packages/camera-core/src/target-reader.ts:8`, `docs/essentials/engine.md:304`).
- The camera moves toward the rotated goal along a straight lerp. It does not orbit the target. The follow moves the camera and never turns it (`packages/camera-core/src/camera-system.ts:223-240`).
- A `FollowTarget` written by hand with an `offsetSpace` other than 0 or 1 follows as world. `setCameraFollow` throws `CAMERA:INVALID_FOLLOW_OPTIONS` for a value other than `"world"` or `"heading"`.

A third-person camera is one recipe, not a default: 3 up and 6 behind a target that faces -Z, whatever way it turns.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'
import { setCameraFollow } from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const camId: EntityId
declare const playerId: EntityId

setCameraFollow(engine, camId, playerId, { offset: { y: 3, z: 6 }, offsetSpace: 'heading' })
```

### Lost targets

When a camera loses the target it follows, `CameraSystem` fires `camera:follow-lost` once, after the camera loop of that frame, and the camera keeps its last position.

| `reason` | Status read | What else happens |
|---|---|---|
| `"destroyed"` | `Gone`: the target is destroyed or its slot was recycled | Nothing: the hook is the only report. Nothing goes on `engine.errors` |
| `"no-transform"` | `NoTransform`: the target is alive with no transform of the kind the camera reads | `CameraSystem` logs `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` once with `engine.logger.error`, next to the hook. Nothing goes on `engine.errors` |
| `"dormant"` | `Dormant`: the target is a pooled actor that its pool released | Nothing: the hook is the only report. No log, nothing goes on `engine.errors`. The camera follows the slot again once the pool acquires it |

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook('camera:follow-lost', ({ cameraId, targetId, reason }) => {
  // reason is "destroyed", "no-transform" or "dormant"
  console.log(`camera ${cameraId} lost ${targetId}: ${reason}`)
})
```

The hook fires again for the same camera only after it followed a target again (`Ok`), points at another one, or comes back after a pass in which it was inactive or had no viewport. A `Pending` read fires nothing. A `FollowTarget` with no `entityId` follows nothing and fires nothing. A target with no transform that is then destroyed is reported once, for the lost transform. A pooled target that its pool released and that is then destroyed is reported once, as `"dormant"`. A handler of the hook can call `setCameraFollow` to follow another target.

## Side-car stores

Strings and complex objects cannot be stored in SoA buffers. The maps (`viewports`, `paths`, `matrices`) stay on the engine. `@gwenjs/camera-core/internal` exposes `getCameraStores` with no semver guarantee. Viewport and path data on the public entry go through the verbs above.

## Engine hooks

`CameraSystem` may emit these hooks via `engine.hooks` when the active camera changes for a viewport or a camera loses its target:

| Hook | Payload | When |
|---|---|---|
| `camera:activate` | `{ viewportId: string, entityId: EntityId }` | First time a camera becomes active on a viewport |
| `camera:deactivate` | `{ viewportId: string }` | Active camera deactivated with no replacement. In a dev build the viewport also logs `CAMERA:NO_ACTIVE_CAMERA` once |
| `camera:switch` | `{ viewportId: string, from: EntityId, to: EntityId }` | Active camera changes from one entity to another |
| `camera:follow-lost` | `{ cameraId: EntityId, targetId: EntityId, reason: "destroyed" \| "no-transform" \| "dormant" }` | A camera loses the target it follows, once; the camera keeps its last position (see [Follow](#follow)) |

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook('camera:activate', ({ viewportId, entityId }) => {
  console.log(`camera ${entityId} is now active on ${viewportId}`)
})
```

`viewport:*` hooks (`viewport:add`, `viewport:resize`, `viewport:remove`) are declared in
`@gwenjs/schema`.

## Camera adjusters (for package authors) {#camera-adjusters}

`addCameraAdjuster(engine, owner, adjust)` writes each camera once it has its place: after the follow or the path and `CameraBounds`, before the shake and the push. It does not run for an XR or inactive camera. `owner` names your package in an error. It returns a disposer. A look-at:

```ts check
import { unpackEntityId, type EntityId, type GwenEngine } from '@gwenjs/core'
import {
  addCameraAdjuster,
  CameraTargetStatus,
  getCameraTargetReader,
} from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const cameraId: EntityId
declare const targetId: EntityId

const reader = getCameraTargetReader(engine)
const { index, generation } = unpackEntityId(targetId)
const pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 }

const remove = addCameraAdjuster(engine, 'my-look-at', (camera) => {
  if (camera.cameraId !== cameraId) return
  // With no pose, write nothing: the last aim stays in `Camera.rotX/Y/Z`.
  if (reader.read3D(index, generation, pose) !== CameraTargetStatus.Ok) return
  const dx = pose.x - camera.x
  const dy = pose.y - camera.y
  const dz = pose.z - camera.z
  camera.rotX = Math.atan2(dy, Math.hypot(dx, dz))
  camera.rotY = Math.atan2(-dx, -dz)
  camera.rotZ = 0
})
```

`camera` is one `AdjustedCamera` per engine, used again for each camera: copy what you keep. `cameraId` and `viewportId` are read-only. **The place and the rotation are not kept the same way:**

| Write | Kept |
|---|---|
| `x`, `y`, `z` | This pass only: to the renderer, with the shake on it, never to `Camera.x/y/z`. The follow does not start from it, the bounds do not limit it again |
| `rotX`, `rotY`, `rotZ` | In `Camera.rotX/Y/Z`, without the shake. So write it absolute: `rotY += x` adds up at each pass |

**When an adjuster runs:**

- In a step.
- In a picture that pushes a camera, such as a new one.
- In a read of the game (`screenToRay`, `screenToWorld`, `CameraManager.get()` in a step) while a camera waits for its first pass: once per read. The read keeps nothing in `Camera`, the rotation included.
- In a picture that shows a camera another one hid: the top camera is destroyed, asleep or inactive, and a new lower camera takes its viewport. Each hidden camera of that viewport is adjusted. `x`, `y`, `z` start from its place of the last step before the adjusters, so `x += 1` adds once. `rotX/Y/Z` start from `Camera`, so a `setRotation()` made since that step is kept. The shake of that step goes on what you write, and the trauma does not move. With no adjuster at that step, the camera is shown as the step left it.

**`camera.waypoint`** is the [path](#camera-paths) waypoint that gave the camera its place in this pass: the object of your path, also in the step that ends it. It is `undefined` with no path, with a follow, in a step with no time for the camera (`timeScale` 0 on the simulation clock) and in every picture. You cannot write it.

- **Order:** the order of the calls. Each adjuster reads what the one before wrote: a look-at added after a pixel grid aims from the rounded place.
- **A throw**, or a value that is not finite (`NaN`, or too large for a 32-bit float): reported once on `engine.errors` (`CORE:PLUGIN_RUNTIME_ERROR`, target `owner`) and the adjuster is removed. None of its writes reaches the renderer or `Camera`. The camera is drawn, and the other adjusters run.
- **Removal:** a second call of the disposer does nothing, and an adjuster can call it on itself. Added while a scope is current (the `setup` of a plugin, a system), it also goes away with that scope. After an `await` in `setup`, keep the disposer and call it in `teardown`.

## `CameraSystem` pipeline

Each frame, `CameraSystem` runs the following steps:

1. `CameraManager.clearFrame()` — stale states are discarded
2. For each entity with `Camera.active = 1`:
   - Apply `FollowTarget` (time-based lerp toward the transform of the target) — **or** advance the [camera path](#camera-paths): place, rotation, zoom or fov
   - Clamp to `CameraBounds`
   - Run the [camera adjusters](#camera-adjusters): their place is for this pass, their rotation is kept in `Camera.rotX/Y/Z`
   - Compute the `CameraShake` offset and turn (does **not** modify `Camera.x/y/z` or `rotX/Y/Z`)
   - Push `CameraState` to `CameraManager`
3. Call `onWaypoint` and `onComplete` of the [camera paths](#camera-paths), then detect semantic changes per viewport and emit `camera:activate / deactivate / switch`
4. Emit `camera:follow-lost` for every follow that lost its target in this pass

## Requirements and phase contract

`CameraCorePlugin` requires the services `cameraManager` and `viewportManager`. Without
`gwen:viewports`, `engine.use(CameraCorePlugin())` rejects `CORE:PLUGIN_DEPENDENCY_MISSING`.
`screenService` is optional. Without it, this plugin registers no orthographic bounds provider, and
`CameraBounds` limits the centre of an orthographic camera, not its view.

A camera provider writes `CameraStateStore` state no later than `engine:after-update`.
Renderers read that state in `engine:render`. `CameraSystem` writes in `onAfterUpdate` after
`clearFrame()`. Check a provider with `runCameraProviderConformance(engine, { viewportId })`
from `@gwenjs/renderer-core/testing`.

## Multi-camera / priority

Multiple cameras can target the same viewport. The one with the highest `Camera.priority`
wins. On equal priority, the last entity to push its state wins.

## Building a custom camera handle

```ts check
import { CameraCorePlugin, Camera } from '@gwenjs/camera-core'
import { useCameraManager } from '@gwenjs/renderer-core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

const MyRenderSystem = defineSystem('MyRenderSystem', () => {
  const cameras = useCameraManager()
  onUpdate(() => {
    const state = cameras.get('main')
    if (state) {
      const { x, y, z } = state.worldTransform.position
      // apply to your renderer
    }
  })
})
```

## Error codes

```ts check
import { CameraErrorCodes } from '@gwenjs/camera-core'

export const listed = {
  VIEWPORT_NOT_FOUND: 'CAMERA:VIEWPORT_NOT_FOUND',
  EMPTY_PATH: 'CAMERA:EMPTY_PATH',
  FOLLOW_TARGET_DEAD: 'CAMERA:FOLLOW_TARGET_DEAD',
  FOLLOW_TARGET_DORMANT: 'CAMERA:FOLLOW_TARGET_DORMANT',
  FOLLOW_TARGET_NO_TRANSFORM: 'CAMERA:FOLLOW_TARGET_NO_TRANSFORM',
  INVALID_FOLLOW_OPTIONS: 'CAMERA:INVALID_FOLLOW_OPTIONS',
  INVALID_SHAKE_OPTIONS: 'CAMERA:INVALID_SHAKE_OPTIONS',
  INVALID_CLOCK: 'CAMERA:INVALID_CLOCK', // dev build only, a `clock` that is not "sim" or "real"
  FEATURE_DISABLED: 'CAMERA:FEATURE_DISABLED', // dev build only, `clock: "real"` with `cameraRealClock` off
  NOT_A_CAMERA: 'CAMERA:NOT_A_CAMERA',
  PERSPECTIVE_FALLBACK: 'CAMERA:PERSPECTIVE_FALLBACK', // warn only, never thrown
  PRIORITY_CONFLICT: 'CAMERA:PRIORITY_CONFLICT', // warn only, never thrown
} satisfies typeof CameraErrorCodes
```
