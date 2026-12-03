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

```ts
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'
import { CameraCorePlugin, Camera, setCameraViewport } from '@gwenjs/camera-core'

const CameraSetupSystem = defineSystem('CameraSetupSystem', () => {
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

export default defineConfig({
  plugins: [CameraCorePlugin(), CameraSetupSystem],
})
```

## ECS components

| Component | Purpose |
|---|---|
| `Camera` | Core state — position, rotation, projection, active flag, priority |
| `FollowTarget` | Lerps the camera toward another entity's position each frame |
| `CameraBounds` | Clamps the camera position to a bounding box after movement |
| `CameraShake` | Trauma-based screen shake — offsets the rendered position without modifying `Camera.x/y/z` |
| `CameraPath` | Bookmark for path-following state (current waypoint index + progress) |

### `Camera` fields

```ts
{
  active: 0 | 1         // 0 = inactive, 1 = active
  priority: number      // higher priority wins the viewport slot
  projectionType: 0 | 1 // 0 = orthographic, 1 = perspective
  x, y, z: number       // world position
  rotX, rotY, rotZ: number // Euler rotation (radians)
  zoom: number          // orthographic zoom factor
  fov: number           // perspective field-of-view (radians)
  near, far: number     // clipping planes
}
```

### `FollowTarget` fields

```ts
{
  // target entity, as unpackEntityId(id) returns it
  entityId: { index: number; generation: number }
  lerp: number          // interpolation factor per frame [0–1]
  offsetX, offsetY, offsetZ: number
}
```

`entityId` is a `Types.entity` field. Pass `unpackEntityId(id)` from `@gwenjs/core`. A `FollowTarget`
added without `entityId` holds the empty reference (both lanes 4294967295) and follows nothing. A target that is destroyed,
recycled or dormant (a released actor pool slot) is not followed.

### `CameraBounds` fields

```ts
{ minX, minY, minZ, maxX, maxY, maxZ: number }
```

### `CameraShake` fields

```ts
{
  trauma: number  // current trauma [0–1] — add to trigger shake
  decay: number   // trauma lost per second
  maxX: number    // max horizontal offset in world units
  maxY: number    // max vertical offset in world units
}
```

## Engine verbs

`setCameraViewport`, `getCameraViewport`, `setCameraPath`, `getCameraPath`, and `clearCameraPath` live on the package root. Each one takes the engine and the camera entity id, and reads or writes that engine's stores from `getCameraStores`. `CameraSystem` and `useCamera` use those same stores. `getCameraPath` returns the stored object. `CameraSystem` adds to `elapsed` on it. `setCameraPath` throws `CameraEmptyPathError` (`CAMERA:EMPTY_PATH`) when `waypoints` is empty. `setCameraViewport` only stores the id. It does not check that the viewport exists, same as `setViewport`.

```ts
import {
  setCameraViewport,
  setCameraPath,
  getCameraPath,
  clearCameraPath,
  type CameraPathData,
} from '@gwenjs/camera-core'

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
```

## Side-car stores

Strings and complex objects cannot be stored in SoA buffers. The maps (`viewports`, `paths`, `matrices`) stay on the engine. `@gwenjs/camera-core/internal` exposes `getCameraStores` with no semver guarantee. Viewport and path data on the public entry go through the verbs above.

## Engine hooks

`CameraSystem` may emit these hooks via `engine.hooks` when the active camera changes for a viewport:

| Hook | Payload | When |
|---|---|---|
| `camera:activate` | `{ viewportId: string, entityId: EntityId }` | First time a camera becomes active on a viewport |
| `camera:deactivate` | `{ viewportId: string }` | Active camera deactivated with no replacement |
| `camera:switch` | `{ viewportId: string, from: EntityId, to: EntityId }` | Active camera changes from one entity to another |

```ts
engine.hooks.hook('camera:activate', ({ viewportId, entityId }) => {
  console.log(`camera ${entityId} is now active on ${viewportId}`)
})
```

`viewport:*` hooks (`viewport:add`, `viewport:resize`, `viewport:remove`) are declared in
`@gwenjs/schema`.

## `CameraSystem` pipeline

Each frame, `CameraSystem` runs the following steps:

1. `CameraManager.clearFrame()` — stale states are discarded
2. For each entity with `Camera.active = 1`:
   - Apply `FollowTarget` lerp toward the target entity, read through a component lookup — **or** advance `CameraPath` waypoints
   - Clamp to `CameraBounds`
   - Compute `CameraShake` offset (does **not** modify `Camera.x/y/z`)
   - Push `CameraState` to `CameraManager`
3. Detect semantic changes per viewport and emit `camera:activate / deactivate / switch`

## Requirements and phase contract

`CameraCorePlugin` requires the services `cameraManager` and `viewportManager`. Without
`gwen:viewports`, `engine.use(CameraCorePlugin())` rejects `CORE:PLUGIN_DEPENDENCY_MISSING`.
`screenService` is optional. Without it, this plugin registers no orthographic bounds provider.

A camera provider writes `CameraStateStore` state no later than `engine:after-update`.
Renderers read that state in `engine:render`. `CameraSystem` writes in `onAfterUpdate` after
`clearFrame()`. Check a provider with `runCameraProviderConformance(engine, { viewportId })`
from `@gwenjs/renderer-core/testing`.

## Multi-camera / priority

Multiple cameras can target the same viewport. The one with the highest `Camera.priority`
wins. On equal priority, the last entity to push its state wins.

## Building a custom camera handle

```ts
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

```ts
const CameraErrorCodes = {
  VIEWPORT_NOT_FOUND:   'CAMERA:VIEWPORT_NOT_FOUND',
  EMPTY_PATH:           'CAMERA:EMPTY_PATH',
  PERSPECTIVE_FALLBACK: 'CAMERA:PERSPECTIVE_FALLBACK', // warn only, never thrown
  PRIORITY_CONFLICT:    'CAMERA:PRIORITY_CONFLICT',    // warn only, never thrown
}
```
