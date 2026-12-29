---
title: Cameras
description: Actor-based cameras with orthographic and perspective projections, shake, and bounds.
---

# Cameras

A **camera** in GWEN is an actor. It owns an ECS entity, has a lifecycle, and is declared in a scene like any other actor. In a game, the normal form is `use2DCamera()` or `use3DCamera()`. `useCamera()` is the building block for a custom camera plugin, called inside `defineActor()` to configure the camera and get a typed handle.

::: info Auto-imports
`useCamera`, `OrthographicCameraPrefab`, and `PerspectiveCameraPrefab` are auto-imported in a GWEN project. The plugin must be installed first:

```ts check
import { CameraCorePlugin } from '@gwenjs/camera-core'
```
:::

## The Two Projections

| Prefab | Projection | Handle |
|---|---|---|
| `OrthographicCameraPrefab` | 2D, zoom-based | `Camera2DHandle` |
| `PerspectiveCameraPrefab` | 3D, fov-based | `Camera3DHandle` |

## Defining a Camera Actor

In a game, the normal form is `use2DCamera()` from `@gwenjs/camera2d` or `use3DCamera()` from `@gwenjs/camera3d`. Those composables create the entity and bind the viewport.

`useCamera()` from `@gwenjs/camera-core` is the building block for a custom camera plugin. Call it inside a `defineActor()` factory, with `OrthographicCameraPrefab` or `PerspectiveCameraPrefab`.

**src/game-camera.ts**
```ts check
import { defineActor, onStart } from '@gwenjs/core/actor'
import { OrthographicCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const GameCameraActor = defineActor(OrthographicCameraPrefab, () => {
  const cam = useCamera({ projection: 'orthographic', viewport: 'main', zoom: 1.5 })

  onStart(() => {
    cam.setPosition(0, 0)
    cam.setBounds({ minX: 0, maxX: 4000, minY: 0, maxY: 2000 })
  })

  return cam
})
```

**src/scene-camera.ts**
```ts check
import { defineActor, onStart } from '@gwenjs/core/actor'
import { PerspectiveCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const SceneCameraActor = defineActor(PerspectiveCameraPrefab, () => {
  const cam = useCamera({ projection: 'perspective', viewport: 'main', fov: Math.PI / 3 })

  onStart(() => {
    cam.setPosition(0, 5, 10)
    cam.setRotation(-0.4, 0, 0)
  })
})
```

## Declaring in a Scene

**src/game-scene.ts**
```ts check
import { useActor } from '@gwenjs/core/actor'
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'
import { GameCameraActor } from './game-camera'

export const GameScene = defineScene('game', () => {
  const camera = useActor(GameCameraActor)

  onEnter(() => {
    camera.spawn()
  })
  onExit(() => camera.despawnAll())
})
```

## useCamera Options

### Camera2DOpts

| Option | Type | Default | Description |
|---|---|---|---|
| `projection` | `'orthographic'` | required | Selects orthographic projection. |
| `viewport` | `string` | `'main'` | Viewport to render to. |
| `priority` | `number` | `0` | Higher value wins when multiple cameras target the same viewport. |
| `zoom` | `number` | `1` | Pixels per world unit. Values above 1 zoom in, below 1 zoom out. |
| `near` | `number` | `0.1` | Near clipping plane. |
| `far` | `number` | `1000` | Far clipping plane. |

### Camera3DOpts

| Option | Type | Default | Description |
|---|---|---|---|
| `projection` | `'perspective'` | required | Selects perspective projection. |
| `viewport` | `string` | `'main'` | Viewport to render to. |
| `priority` | `number` | `0` | Higher value wins when multiple cameras target the same viewport. |
| `fov` | `number` | `Math.PI / 3` | Vertical field of view in radians (60° by default). |
| `near` | `number` | `0.1` | Near clipping plane. |
| `far` | `number` | `1000` | Far clipping plane. |

To follow an entity, call `follow` on the handle of `@gwenjs/camera2d` or `@gwenjs/camera3d`. `@gwenjs/camera3d` has `followThirdPerson` too.

## Camera2DHandle API

```ts check
import type { Camera2DHandle } from '@gwenjs/camera-core'

declare const cam: Camera2DHandle
declare const x: number
declare const y: number
declare const zoom: number

cam.setPosition(x, y)       // move to world position
cam.setZoom(zoom)           // set zoom factor
cam.getZoom()               // read current zoom
cam.setViewport('hud')      // reassign to a different viewport
cam.getViewport()           // read current viewport id
cam.setPriority(10)         // override render priority
cam.setActive(false)        // disable — camera is skipped by CameraSystem
cam.setBounds({ minX: 0, maxX: 2000, minY: 0, maxY: 1000 })
cam.clearBounds()           // remove bounds — camera moves freely
cam.shake(0.6)              // apply trauma-based screen shake
```

## Camera3DHandle API

```ts check
import type { Camera3DHandle } from '@gwenjs/camera-core'

declare const cam: Camera3DHandle
declare const x: number
declare const y: number
declare const z: number
declare const rx: number
declare const ry: number
declare const rz: number

cam.setPosition(x, y, z)        // move to world position
cam.setRotation(rx, ry, rz)     // set euler rotation (radians)
cam.setFov(Math.PI / 2)         // set vertical field of view
cam.getFov()                    // read current fov
cam.setViewport('main')
cam.getViewport()
cam.setPriority(5)
cam.setActive(false)
cam.setBounds({ minX: -100, maxX: 100, minZ: -50, maxZ: 50 })
cam.clearBounds()
cam.shake(0.4)
```

## Cuts

A camera is drawn between its last two fixed steps, so at most one step late. With `physicsHz: 0` there is no fixed step and no delay.

The zoom of an orthographic camera is drawn between these two steps too, by the size of the view: a world point that the game holds at one place on screen during a zoom stays there. With `pixelPerfect: true` on the `CameraState`, x and y stay whole numbers while the zoom blends, so a held point may be off by up to half a world unit.

A jump is not blended. An orthographic camera that moves more than a quarter of the view in one step, on x or on y, is drawn at its new place at once. The view is the CSS pixels of the viewport divided by the zoom of the new step. So is a new camera, or a switch to another camera of the viewport. A cut takes the new zoom at once. A perspective camera blends a move of any size.

## A camera with no place {#camera-no-place}

`noPlace: 1` on `Camera` says the camera has no place: it takes the first pose its follow reads at
once, offset and bounds included, then glides. The default, 0, glides from `x`, `y`, `z`, as prefabs
and `useCamera` do; `useCamera().setPosition` and a path give a place. A prefab asks for no place:
`definePrefab([OrthographicCameraPrefab, { def: Camera, defaults: { noPlace: 1 } }])`.

## Screen Shake

`shake(intensity)` adds trauma to a trauma-based shake and returns nothing. The total is capped at 1 and decays each second. Call `shake` again to add more.

**src/player.ts**
```ts check
import { defineActor, definePrefab, useActor } from '@gwenjs/core/actor'
import { GameCameraActor } from './game-camera'

const PlayerPrefab = definePrefab([])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const camera = useActor(GameCameraActor)

  return {
    onHit() {
      camera.get()?.shake(0.5)
    },
  }
})
```

Shake options:

```ts check
import type { Camera2DHandle } from '@gwenjs/camera-core'

declare const cam: Camera2DHandle

cam.shake(0.6, {
  decay: 2,                        // trauma lost per second (default 1)
  maxOffset: { x: 40, y: 40 },     // peak offset: screen pixels (orthographic), world units (perspective)
  maxAngle: { roll: 0.1 },         // peak turn in radians, 0 to PI; an omitted axis is 0
})
```

An omitted option keeps the value of the last call. The defaults are 20 pixels on an orthographic camera and 0.03 radians of pitch, yaw and roll on a perspective one. An out-of-range value, such as `maxAngle: 10` (degrees, not radians), throws `CAMERA:INVALID_SHAKE_OPTIONS`.

## Bounds

`setBounds` limits a camera to a world-space rectangle. A `useCamera()` orthographic camera holds what it shows inside it, so nothing outside the map is drawn. A perspective camera holds its position inside it.

```ts check
import { defineActor } from '@gwenjs/core/actor'
import { OrthographicCameraPrefab, PerspectiveCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const Bounds2DActor = defineActor(OrthographicCameraPrefab, () => {
  const cam = useCamera({ projection: 'orthographic' })

  // 2D — the view stops at the map edges
  cam.setBounds({ minX: 0, maxX: 4000, minY: 0, maxY: 2000 })

  // 2D — only the centre of the camera stops at the edges
  cam.setBounds({ minX: 0, maxX: 4000, minY: 0, maxY: 2000, holds: 'center' })

  // Remove bounds
  cam.clearBounds()
})

export const Bounds3DActor = defineActor(PerspectiveCameraPrefab, () => {
  const cam = useCamera({ projection: 'perspective' })

  // 3D — clamp all axes
  cam.setBounds({ minX: -50, maxX: 50, minY: 0, maxY: 20, minZ: -50, maxZ: 50 })
})
```

Unspecified axes default to `±Infinity`.

For an orthographic camera:

- The view follows its viewport and its zoom: a resize shows at the next step.
- A view larger than the bounds on an axis stays at the middle of the bounds.
- The shake comes after the limit, so it may show a little of the outside.
- A turned camera (`rotZ`, or a tilted one) is limited with the size of the view that is not turned.

## Multiple Cameras and Priority

Multiple cameras can target the same viewport — the one with the highest `priority` wins each frame. Equal priority: the last write wins.

```ts check
import { defineActor } from '@gwenjs/core/actor'
import { OrthographicCameraPrefab, useCamera } from '@gwenjs/camera-core'

// Main gameplay camera
export const MainCameraActor = defineActor(OrthographicCameraPrefab, () => {
  useCamera({ projection: 'orthographic', viewport: 'main', priority: 0 })
})

// Cutscene camera — higher priority takes over when spawned
export const CutsceneCameraActor = defineActor(OrthographicCameraPrefab, () => {
  useCamera({ projection: 'orthographic', viewport: 'main', priority: 10 })
})
```

## Viewport Assignment

A camera targets a single viewport by name. Reassign at runtime with `setViewport()`.

```ts check
import type { Camera2DHandle } from '@gwenjs/camera-core'

declare const cam: Camera2DHandle

cam.setViewport('minimap')
```

Viewport regions are declared in `gwen.config.ts`:

```ts check
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  viewports: {
    main:    { x: 0, y: 0, width: 1,    height: 1 },
    minimap: { x: 0.75, y: 0, width: 0.25, height: 0.25 },
  },
})
```

## Building a Custom Camera

Any plugin or module can build its own camera composable using the lower-level `camera-core` API directly. The only requirement: call `useCamera()` inside `defineActor()` with a prefab that includes `Camera`, `CameraBounds`, and `CameraShake`.

```ts check
import type { EntityId } from '@gwenjs/core'
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { OrthographicCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const TopDownCameraActor = defineActor(OrthographicCameraPrefab, (props: { target: EntityId }) => {
  const cam = useCamera({ projection: 'orthographic', viewport: 'main' })

  // follow props.target every frame
  onUpdate(() => {
    // ... read target position and call cam.setPosition(...)
  })
})
```

## WebXR Cameras

For WebXR (VR/AR) applications, use `useXRCamera()` instead of `useCamera()`. A single logical camera represents the headset (the viewer). The XR renderer plugin drives per-eye rendering internally by feeding the camera views each frame with data from `XRViewerPose.views` — you never manage left/right eyes directly.

`CameraSystem` skips XR cameras entirely (`projectionType === 2`). The XR renderer plugin updates `CameraManager` directly.

### Defining an XR Camera Actor

```ts check
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { XRCameraPrefab, useXRCamera } from '@gwenjs/camera-core'

declare function updateHUDPosition(x: number, y: number, z: number): void

export const XRViewerActor = defineActor(XRCameraPrefab, () => {
  const cam = useXRCamera({ viewport: 'main', priority: 0 })

  onUpdate(() => {
    const head = cam.getHeadPosition()
    if (head) updateHUDPosition(head.x, head.y, head.z)
  })

  // Return the handle so the XR renderer plugin can drive the camera each frame.
  return { cam }
})
```

### XRCameraOpts

| Option | Type | Default | Description |
|---|---|---|---|
| `viewport` | `string` | `'main'` | Viewport to render to. |
| `priority` | `number` | `0` | Render priority. |

### XRCameraHandle API

```ts check
import type { XRCameraHandle } from '@gwenjs/camera-core'

declare const cam: XRCameraHandle

cam.setViewport('main')       // reassign to a different viewport
cam.getViewport()             // read current viewport id
cam.setPriority(10)           // override render priority
cam.setActive(false)          // disable the camera
cam.getHeadPosition()         // world-space head position derived from view matrix, or undefined
```

`getHeadPosition()` derives the camera world position from the first view matrix using the column-major formula `p = -Rᵀ · t`. Returns `undefined` until the XR renderer plugin has fed the first views.

::: info Actor-only
`useXRCamera()` requires a `defineActor()` context (same constraint as `useCamera()`). It uses `useEntityId()` and `useComponent()` internally.
:::

## API Summary

| | |
|---|---|
| `OrthographicCameraPrefab` | Prefab for 2D cameras — includes `Camera`, `CameraBounds`, `CameraShake` |
| `PerspectiveCameraPrefab` | Prefab for 3D cameras — includes `Camera`, `CameraBounds`, `CameraShake` |
| `useCamera(opts)` | Actor composable — returns `Camera2DHandle` or `Camera3DHandle` |
| `cam.setPosition(x, y)` | Move camera (2D) |
| `cam.setPosition(x, y, z)` | Move camera (3D) |
| `cam.setZoom(zoom)` | Set zoom factor (2D only) |
| `cam.setFov(fov)` | Set field of view in radians (3D only) |
| `cam.setRotation(rx, ry, rz)` | Set euler rotation (3D only) |
| `cam.setViewport(id)` | Reassign to viewport |
| `cam.setPriority(n)` | Override render priority |
| `cam.setActive(bool)` | Enable or disable camera |
| `cam.setBounds(opts)` | Limit what a 2D camera shows, or where a 3D one is |
| `cam.clearBounds()` | Remove the bounds |
| `cam.shake(intensity, opts?)` | Add screen shake trauma, returns nothing |

| `XRCameraPrefab` | Prefab for WebXR cameras — includes `Camera` with `projectionType: 2` |
| `useXRCamera(opts?)` | Actor composable — returns `XRCameraHandle` |
| `cam.getHeadPosition()` | World-space head position derived from view matrix |

## Next Steps

- **[Actors](/essentials/actors)** — How actors work in GWEN.
- **[Prefabs](/essentials/prefabs)** — Define component layouts for actors.
- **[Scenes](/essentials/scenes)** — Declare and control actors from a scene.
