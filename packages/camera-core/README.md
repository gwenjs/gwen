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

| Component      | Purpose                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| `Camera`       | Core camera state — position, rotation, projection, active flag, priority               |
| `FollowTarget` | Lerps the camera toward another entity's position each frame                            |
| `CameraBounds` | Clamps the camera position to a bounding box after movement                             |
| `CameraShake`  | Trauma-based screen shake — offsets the rendered position without moving `Camera.x/y/z` |
| `CameraPath`   | ECS bookmark for path-following state (index + progress in current segment)             |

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
}
```

### `FollowTarget` fields

```ts
{
  // target entity, as unpackEntityId(id) returns it
  entityId: { index: number; generation: number },
  lerp: number,        // interpolation factor per frame [0–1]
  offsetX, offsetY, offsetZ: number,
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
  trauma: number,  // current trauma [0–1], add to it to trigger shake
  decay: number,   // trauma lost per second
  maxX: number,    // max horizontal offset in world units
  maxY: number,    // max vertical offset in world units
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
```

## Side-car stores

Strings and complex objects cannot be stored in SoA buffers. The maps (`viewports`, `paths`, `matrices`) stay on the engine. `@gwenjs/camera-core/internal` exposes `getCameraStores` with no semver guarantee. Viewport and path data on the public entry go through the verbs above.

## Engine hooks

`CameraSystem` emits these hooks each frame via `engine.hooks`:

| Hook                | Payload                                                | When                                                 |
| ------------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| `camera:activate`   | `{ viewportId: string, entityId: EntityId }`           | First time a camera becomes active on a viewport     |
| `camera:deactivate` | `{ viewportId: string }`                               | The active camera is deactivated with no replacement |
| `camera:switch`     | `{ viewportId: string, from: EntityId, to: EntityId }` | Active camera changes from one entity to another     |

```ts
engine.hooks.hook("camera:activate", ({ viewportId, entityId }) => {
  console.log(`camera ${entityId} is now active on ${viewportId}`);
});
```

`viewport:*` hooks (`viewport:add`, `viewport:resize`, `viewport:remove`) are declared in `@gwenjs/schema`.

## `CameraSystem` pipeline (per frame)

1. `CameraManager.clearFrame()` — stale states are discarded
2. For each row of the `useQuery([Camera])` chunk query with `active = 1` (the camera's own `FollowTarget`, `CameraPath`, `CameraBounds` and `CameraShake` are found by component lookups; the pass is one open chunk loop, so a structural change made by an `onComplete` or `onWaypoint` callback waits until the pass ends, and a camera that the pass has not reached yet is still read and pushed in this frame, and is gone after the pass):
   - Apply `FollowTarget` lerp toward the target entity, read through a component lookup — **or** advance `CameraPath` waypoints
   - Clamp to `CameraBounds`
   - Compute `CameraShake` offset (does **not** modify `Camera.x/y/z`)
   - Push `CameraState` to `CameraManager`
3. Detect semantic changes per viewport and emit `camera:activate / deactivate / switch`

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

Values: `Camera`, `CameraBounds`, `CameraCorePlugin`, `CameraEmptyPathError`, `CameraErrorCodes`, `CameraPath`, `CameraShake`, `CameraSystem`, `CameraViewportNotFoundError`, `FollowTarget`, `OrthographicCameraPrefab`, `PerspectiveCameraPrefab`, `XRCameraPrefab`, `clearCameraPath`, `getCameraPath`, `getCameraViewport`, `setCameraPath`, `setCameraViewport`, `useCamera`, `useXRCamera`

Types: `BlendOpts`, `BoundsOpts2D`, `BoundsOpts3D`, `Camera2DHandle`, `Camera2DOpts`, `Camera3DHandle`, `Camera3DOpts`, `CameraErrorCode`, `CameraHandleBase`, `CameraPathData`, `CameraWaypoint`, `EasingName`, `FollowOpts`, `PathOpts`, `ShakeHandle`, `ShakeOpts`, `XRCameraHandle`, `XRCameraOpts`, `XRViewData`

### `./module`

Values: `default`

Types: none

### `./internal`

no semver guarantee — framework packages and generated code only

Values: `getCameraStores`

Types: `CameraStores`

`CameraStores` — Per-engine camera side stores.
