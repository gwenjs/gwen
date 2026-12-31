---
title: Building a Custom Renderer Plugin
description: How to create a GWEN renderer plugin that integrates with the LayerManager, provides composables, and passes the conformance test suite.
---

# Building a Custom Renderer Plugin

This guide walks through building a complete renderer plugin for GWEN — from
scaffolding the package to exposing composables and passing the conformance suite.

## What is a renderer plugin?

A renderer plugin connects a graphical technology (Canvas, WebGL, Three.js, a custom
2D engine…) to the GWEN engine. It:

- Implements `RendererService` from `@gwenjs/schema` (re-exported by `@gwenjs/renderer-core`)
- Uses `defineRendererService` from `@gwenjs/renderer-core`
- Registers itself via `engine.provide('renderer:<name>', service)`
- Manages one or more named DOM layers (each a `<canvas>` or `<div>`)
- Exposes composables (`useMyRenderer()`) that game code calls inside `defineActor`

The GWEN engine does not know about rendering at all — everything visual is a plugin.

## Prerequisites

- Read `internals-docs/renderer-system.md` for architecture context
- `@gwenjs/renderer-core` must be installed (it provides the contract)

## Step 1 — Scaffold the package

Use the GWEN CLI to generate the package structure:

```bash
pnpm dlx @gwenjs/cli scaffold package renderer-mytech
```

This generates the full package structure:

```
renderer-mytech/
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── index.ts
    ├── types.ts
    ├── plugin.ts
    ├── composables.ts
    ├── augment.ts
    └── module.ts
```

Then add `@gwenjs/renderer-core` as a dependency:

```bash
cd renderer-mytech
pnpm add @gwenjs/renderer-core
```

## Step 2 — Implement the renderer service

Use `defineRendererService` to define your service. It handles contract version,
element caching, `UnknownLayerError`, and stats wiring automatically.

Create `src/mytech-renderer-service.ts`:

```ts
import { defineRendererService } from '@gwenjs/renderer-core'
import type { LayerDef } from '@gwenjs/schema'
import { MyTechEngine } from 'mytech'

export interface MyTechRendererOptions {
  layers: Record<string, LayerDef>
}

let engine: MyTechEngine | null = null

export const MyTechRenderer = defineRendererService<MyTechRendererOptions>((opts) => ({
  name: 'renderer:mytech',
  layers: opts.layers,

  // Called once per declared layer — result is cached automatically
  createElement() {
    return document.createElement('canvas')
  },

  mount({ getLayer }) {
    const el = getLayer('game')
    if (!(el instanceof HTMLCanvasElement)) {
      throw new TypeError('layer "game" is not a canvas')
    }
    const canvas = el
    engine = new MyTechEngine({ canvas })
  },

  unmount() {
    engine?.dispose()
    engine = null
  },

  resize(width, height) {
    engine?.setSize(width, height)
  },

  // Called each frame via service.flush() — stats are no-ops when disabled
  flush({ reportFrameTime }) {
    const t = performance.now()
    engine?.render()
    reportFrameTime(performance.now() - t)
  },
}))
```

`RendererService.resize` is `(width, height, dpr)`. `defineRendererService` still types the definition as `(width, height)` and does not forward `dpr`.

## How the render host mounts a renderer

`defineRendererService` creates two distinct API surfaces:

| `RendererServiceDef` (what you write) | `RendererService` (what LayerManager calls) |
|---|---|
| `createElement(layerName): HTMLElement` | `getLayerElement(layerName): HTMLElement` |
| `mount(ctx: RendererMountContext): void` | `mount(container: HTMLElement): void` |

The render host mounts each renderer once, in this sequence:

1. **For each declared layer** — LayerManager calls `service.getLayerElement(layerName)`, which triggers your `createElement(layerName)` on first call and caches the result.
2. **DOM insertion** — LayerManager inserts each element into the container in `order` order.
3. **Mount call** — LayerManager calls `service.mount(container)`. Internally, `defineRendererService` translates this to `def.mount({ container, getLayer })`. `getLayer(name)` returns the same element as `getLayerElement(name)`: it calls your `createElement(name)` on first use and caches the result, and it throws `UnknownLayerError` for a layer that `layers` does not declare.
4. **Your `mount({ getLayer })` runs** — at this point, all elements are already in the DOM and fully sized.

::: tip Testing your service directly
When testing outside of LayerManager, call `service.mount(container)` with an `HTMLElement` — not `{ getLayer }`. The `getLayer` context is constructed internally by `defineRendererService`.

```ts
const service = MyTechRenderer({ layers: { main: { order: 0 } } })
const container = document.createElement('div')
document.body.appendChild(container)
service.mount(container) // ✅ correct public API
```
:::

### Exposing renderer-specific methods for composables

Some renderers need to expose infrastructure methods (e.g. `allocateHandle`) that
composables call via `useService`. Use the `extension` field — it is merged into
the returned service and typed via the second generic, with no `Object.assign` and
no boilerplate reimplementation.

```ts
import { defineRendererService, UnknownLayerError } from '@gwenjs/renderer-core'
import type { LayerDef } from '@gwenjs/schema'

export interface MyTechRendererOptions {
  layers: Record<string, LayerDef>
}

export interface MyTechHandle {
  setPosition(x: number, y: number): void
  destroy(): void
}

// The extension type is reflected on ReturnType<typeof MyTechRenderer>
export const MyTechRenderer = defineRendererService<
  MyTechRendererOptions,
  { allocateHandle(layerName: string, key: string): MyTechHandle }
>((opts) => {
  // State scoped to this instance — extension methods close over it
  const layerObjects = new Map<string, MyTechLayer>()
  for (const [name, def] of Object.entries(opts.layers)) {
    layerObjects.set(name, new MyTechLayer(name, def))
  }

  return {
    name: 'renderer:mytech',
    layers: opts.layers,
    createElement(name) {
      const layer = layerObjects.get(name)
      if (!layer) throw new UnknownLayerError(name, 'renderer:mytech')
      return layer.element
    },
    mount: () => {},
    unmount: () => { layerObjects.forEach((l) => l.destroy()) },
    resize: () => {},

    extension: {
      allocateHandle(layerName, key) {
        const layer = layerObjects.get(layerName)
        if (!layer) throw new UnknownLayerError(layerName, 'renderer:mytech')
        return layer.allocate(key)
      },
    },
  }
})

// Declare this service on GwenProvides, then call useService with that key.
export type MyTechRendererService = ReturnType<typeof MyTechRenderer>
```

Then in the composable:

```ts
import { getCurrentScope } from '@gwenjs/kit'
import { useService } from '@gwenjs/core/system'
import type { MyTechHandle, MyTechRendererService } from './mytech-renderer-service.js'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    'renderer:mytech': MyTechRendererService
  }
}

export function useMyTechObject(layerName: string, key: string): MyTechHandle {
  const service = useService('renderer:mytech')
  const handle = service.allocateHandle(layerName, key)
  getCurrentScope()?.onCleanup(() => handle.destroy())
  return handle
}
```

## Step 3 — Create the GwenPlugin

Create `src/mytech-plugin.ts`:

```ts
import { definePlugin } from '@gwenjs/kit/plugin'
import type { LayerDef } from '@gwenjs/schema'
import { MyTechRenderer } from './mytech-renderer-service.js'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    'renderer:mytech': ReturnType<typeof MyTechRenderer>
  }
}

export interface MyTechRendererPluginOptions {
  layers: Record<string, LayerDef>
}

const myTechDefaults: MyTechRendererPluginOptions = { layers: {} }

export const MyTechRendererPlugin = definePlugin(
  { provides: ['renderer:mytech'], options: { defaults: myTechDefaults } },
  (opts) => {
    const service = MyTechRenderer({ layers: opts.layers })

    return {
      name: 'renderer:mytech',
      requires: { services: ['layerManager'] },
      setup(engine) {
        engine.provide('renderer:mytech', service)

        // RenderHostPlugin (gwen:viewports) provides layerManager and owns the rest.
        engine.inject('layerManager').register(service)

        engine.hooks.hook('engine:render', () => {
          service.flush()
        })
      },
    }
  },
)
```

Registering is all the plugin does. It never binds a root, never calls `mount()` and never
unmounts. `RenderHostPlugin` (installed by the bootstrap under the name `gwen:viewports`) does that:

- It binds the root: its `container` option, or `document.body`. With no container and no
  `document`, nothing is mounted.
- It mounts every registered renderer once, also a renderer whose plugin is installed after start.
  A renderer registered after the first mount is mounted at once and receives the last `resize`.
- A renderer whose `mount()` throws does not fail `engine.start()`. The host reports it on
  `engine.errors` (level `error`, source `@gwenjs/renderer-core`), unregisters it and mounts the
  others. The code is the one of the thrown `GwenError`, else
  [`RENDERER:MOUNT_FAILED`](../api/errors#renderer-mount-failed).
- It sends `resize(width, height, dpr)` from the screen size provider (`ScreenPlugin`).
- It calls `renderViews(views, engine.frame.alpha)` for each surface, once per `engine:render`.
- It enables renderer stats when `__GWEN_DEV__ && engine.debug`. A renderer that wants them
  implements `setStatsCollector`.
- At `engine.stop()` it unmounts every renderer and removes its DOM nodes, also those of a
  plugin that has no `teardown`.

In a test, install the host yourself, then your plugin:

```ts
import { RenderHostPlugin } from '@gwenjs/renderer-core'

await engine.use(RenderHostPlugin({ container }))
await engine.use(MyTechRendererPlugin({ layers }))
```

## Step 4 — Expose composables

Composables are the public API for game code. Each composable:
- Retrieves the service via `useService`
- Creates the resource on the service
- Registers `onDestroy` automatically — the game dev never has to
- Hides the look with its owner, through `useOwnerVisibility`

Create `src/composables/use-mytech-object.ts`:

```ts
import { onDestroy } from '@gwenjs/core/actor'
import { useService } from '@gwenjs/core/system'
import { useOwnerVisibility } from '@gwenjs/renderer-core'

export interface MyTechObjectHandle {
  setPosition(x: number, y: number): void
  setVisible(v: boolean): void
  destroy(): void
}

/**
 * Adds a MyTech renderable object to the current actor.
 * Cleaned up automatically when the actor is destroyed.
 *
 * Must be called inside `defineActor()`.
 *
 * @example
 * ```ts
 * export const EnemyActor = defineActor(EnemyPrefab, () => {
 *   const obj = useMyTechObject()
 *   onUpdate(() => obj.setPosition(Position.x[id], Position.y[id]))
 * })
 * ```
 */
export function useMyTechObject(): MyTechObjectHandle {
  const service = useService('renderer:mytech')
  const obj = service.createObject()

  let destroyed = false
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    obj.destroy()
  }
  onDestroy(destroy)

  // Not shown while its owner sleeps, waits in its pool or is paused.
  let ownerShown = true
  let wanted = true
  const apply = () => {
    if (!destroyed) obj.setVisible(ownerShown && wanted)
  }
  useOwnerVisibility('useMyTechObject', (shown) => {
    ownerShown = shown
    apply()
  })

  return {
    setPosition: (x, y) => obj.setPosition(x, y),
    setVisible:  (v) => {
      wanted = v
      apply()
    },
    destroy,
  }
}
```

::: tip No entity ID needed
The composable uses `onDestroy` (public API) for lifecycle — no internal API needed.
If you need transform sync, do it explicitly in `onUpdate` or build a higher-level composable on top.
:::

## Step 5 — Export a GwenModule

Create `src/module.ts`:

```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import type { MyTechRendererOptions } from './mytech-plugin.js'

export default defineGwenModule<MyTechRendererOptions>({
  meta: {
    name: '@gwenjs/renderer-mytech',
  },
  defaults: {
    layers: { main: { order: 0 } },
  },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@gwenjs/renderer-mytech", export: "MyTechRendererPlugin", options })
    gwen.addAutoImports([
      { name: 'useMyTech', from: '@gwenjs/renderer-mytech' },
    ])
  },
})
```

## Step 6 — Add the conformance test

```ts
// tests/conformance.test.ts
import { runConformanceTests } from '@gwenjs/renderer-core/testing'
import { MyTechRenderer } from '../src/mytech-renderer-service.js'

describe('@gwenjs/renderer-mytech conformance', () => {
  it('satisfies the RendererService contract', () => {
    const service = MyTechRenderer({ layers: { main: { order: 0 } } })
    expect(() => runConformanceTests(service)).not.toThrow()
  })
})
```

## Step 7 — Register in `gwen.config.ts`

```ts
import { defineConfig } from '@gwenjs/app'

import rendererMytech from '@gwenjs/renderer-mytech/module'

export default defineConfig({
  modules: [
    rendererMytech({
      layers: {
        background: { order: 0  },
        game:       { order: 10 },
      },
    }),
  ],
})
```

## Integrating with cameras and viewports

The shared managers are framework services provided by `gwen:viewports`
(`viewportManager`, `cameraManager`, `layerManager`) and `gwen:screen` (`screenService`).
Declare them in `requires.services` or `requires.optional`.
Read them with `engine.inject(key)`, or `engine.tryInject(key)` for a `requires.optional` key.
Nothing creates a service lazily: `RenderHostPlugin` and `ScreenPlugin` provide them.

### `ViewportManager` — named screen regions

A viewport is a normalized `[0–1]` region of the output surface. Game code calls
`useViewportManager()` to declare viewports; your renderer reads them to position
and size render targets.

```ts
// Inside GwenPlugin.setup(engine):
const viewports = engine.inject('viewportManager')

// Declared viewports already exist. Read them, then subscribe.
for (const [id, viewport] of viewports.getAll()) {
  // viewport.region: { x, y, width, height } — all normalized [0–1]
  myRenderer.addRenderTarget(id, viewport.region)
}

engine.hooks.hook('viewport:add', ({ id, region }) => {
  myRenderer.addRenderTarget(id, region)
})
engine.hooks.hook('viewport:resize', ({ id, region }) => {
  myRenderer.resizeRenderTarget(id, region)
})
engine.hooks.hook('viewport:remove', ({ id }) => {
  myRenderer.removeRenderTarget(id)
})
```

`ViewportManager` emits `viewport:add`, `viewport:resize`, and `viewport:remove`.
Declared viewports are already registered when `setup` runs, so read `getAll()` first, then subscribe.

### `CameraManager` — per-viewport camera state

After `CameraSystem` runs each frame, `CameraManager` holds the winning `CameraState`
for each viewport. Read it in your render flush to apply transforms.

```ts
import type { CameraState } from '@gwenjs/schema'

// Inside GwenPlugin.setup(engine):
const cameras = engine.inject('cameraManager')

// Inside your flush / onRender callback:
flush({ reportFrameTime }) {
  const t = performance.now()
  for (const [viewportId, target] of myRenderer.targets) {
    const cam = cameras.get(viewportId)
    if (cam) {
      const { x, y, z } = cam.worldTransform.position
      const { rotX, rotY, rotZ } = cam.worldTransform.rotation
      myRenderer.setCamera(viewportId, x, y, z, rotX, rotY, rotZ, cam.projection)
    }
    myRenderer.render(viewportId)
  }
  reportFrameTime(performance.now() - t)
}
```

`CameraState` fields:

| Field | Type | Description |
|---|---|---|
| `entityId` | `EntityId` | The camera entity |
| `viewportId` | `string` | Target viewport |
| `worldTransform` | `WorldTransform` | `{ position: Vec3, rotation: Vec3, scale: Vec3 }` |
| `projection` | `CameraProjection` | `{ type: 'orthographic' \| 'perspective', zoom, fov, near, far }` |

### `LayerDef.scope`

The `scope` field on `LayerDef` lets you declare whether a layer should be replicated
per viewport or shared globally.

```ts
layers: {
  // One game canvas per viewport (default behaviour)
  game: { order: 10, scope: 'viewport' },
  // Single shared HUD layer across all viewports
  hud:  { order: 90, scope: 'global' },
}
```

`scope: 'viewport'` (default) signals to higher-level tooling that the layer is
expected to map 1:1 with a viewport region. `scope: 'global'` signals a full-screen
overlay. `LayerManager` does not enforce layout — the renderer plugin is responsible
for using this metadata to position its elements.

### Surface renderer and HUD

A single-surface renderer (`kind: "surface"`) declares one world layer and owns one
canvas. Create that canvas in `mount()` and remove it in `unmount()`. `LayerManager`
reads it only after `mount()`.

Give every HUD layer a strictly greater `order` than that surface layer.
An equal order fails at register with `RENDERER:LAYER_ORDER_CONFLICT`. Screen-space
HUD layers keep `pointer-events: none`. The surface world layer does not.

`LayerManager` calls `renderViews` once per `engine:render` after that surface is mounted, with the buffer filled
by `writeCameraViews`. The alpha is `engine.frame.alpha` of that display frame. Do not
call `renderViews` yourself and do not read camera stores directly.
At `engine.stop()` the render host calls `LayerManager.dispose()`: it removes the `engine:render` hook,
unmounts every renderer and removes its DOM nodes.
`runSurfaceConformance(service, { dpr? })` from `@gwenjs/renderer-core/testing` checks
this shape on the service alone. `runSurfacePluginConformance({ plugin, serviceKey })` checks
the whole plugin on the real render host: mount at start and after a late install, one draw per
`engine:render`, resize, teardown at `engine.stop()` and two engines in one page.

## Required vs. optional

| RendererService member | Required | Notes |
|---|---|---|
| `name` | ✅ | Must match the `GwenProvides` key |
| `contractVersion` | ✅ | Must equal `RENDERER_CONTRACT_VERSION` |
| `layers` | ✅ | At least one entry |
| `mount()` | ✅ | Called after DOM is ready |
| `unmount()` | ✅ | Must free all resources |
| `resize()` | ✅ | Called on viewport resize |
| `getLayerElement()` | ✅ | Must throw `UnknownLayerError` for unknown names |
| `setStatsCollector()` | Optional | Implement to support devtools stats |

## Checklist before publishing

- [ ] `runConformanceTests()` passes in CI
- [ ] `pnpm typecheck` passes
- [ ] `GwenProvides` augmentation declared in `index.d.ts`
- [ ] `onDestroy` / `unmount()` releases all resources (listeners, GPU buffers, DOM nodes)
- [ ] `setStatsCollector` implemented if the renderer issues draw calls
- [ ] README includes the `gwen.config.ts` snippet
