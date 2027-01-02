---
title: '@gwenjs/renderer-core'
description: Type contracts, LayerManager, stats, and error codes for the GWEN renderer plugin system.
---

# `@gwenjs/renderer-core`

Contract package for GWEN renderer plugins. The contract types (`RendererService`,
`LayerDef`, `CameraState`, `ScreenService`, and the host stores) are declared in
`@gwenjs/schema` and re-exported here. This package also contains `LayerManager`,
stats helpers, error classes, and the `runConformanceTests()` utility.

```ts check
import type { LayerDef, RendererService } from '@gwenjs/schema'
import { RENDERER_CONTRACT_VERSION } from '@gwenjs/schema'
import type { LayerDef as CoreLayerDef, RendererService as CoreRendererService } from '@gwenjs/renderer-core'
import { RENDERER_CONTRACT_VERSION as CORE_VERSION } from '@gwenjs/renderer-core'

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

// the contract is declared in schema and re-exported unchanged
const layerDef: Same<LayerDef, CoreLayerDef> = true
const service: Same<RendererService, CoreRendererService> = true
const version: Same<typeof RENDERER_CONTRACT_VERSION, typeof CORE_VERSION> = true
```

```bash
pnpm add @gwenjs/renderer-core
```

## Constants

### `RENDERER_CONTRACT_VERSION`

```ts check
import { RENDERER_CONTRACT_VERSION as real } from '@gwenjs/renderer-core'

export declare const RENDERER_CONTRACT_VERSION: 2

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof RENDERER_CONTRACT_VERSION, typeof real> = true
```

The current renderer contract version is **2**. Renderer plugins must set
`contractVersion = RENDERER_CONTRACT_VERSION` to pass validation.
`LayerManager` throws `RendererContractVersionError` (`RENDERER:CONTRACT_VERSION`)
on mismatch, including a v1 renderer.

## Interfaces

### `RendererService`

The interface every renderer plugin must implement. Register via
`engine.provide('renderer:<name>', service)`.

```ts check
import type { LayerDef, RendererKind, RendererStatsCollector } from '@gwenjs/renderer-core'
import type { RendererService as Real } from '@gwenjs/renderer-core'

interface RendererService {
  readonly name: string
  readonly contractVersion: number
  readonly kind?: RendererKind
  readonly layers: Readonly<Record<string, LayerDef>>
  mount(container: HTMLElement): void
  unmount(): void
  resize(width: number, height: number, dpr: number): void
  getLayerElement(layerName: string): HTMLElement
  setStatsCollector?(collector: RendererStatsCollector): void
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<RendererService, Real> = true
```

| Member | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | ✅ | Unique key matching the `GwenProvides` declaration |
| `contractVersion` | `number` | ✅ | Must equal `RENDERER_CONTRACT_VERSION` |
| `layers` | `Readonly<Record<string, LayerDef>>` | ✅ | Named depth slots. Minimum 1. |
| `mount(container)` | `void` | ✅ | Called after LayerManager inserts DOM elements |
| `unmount()` | `void` | ✅ | Called on engine shutdown — release all resources |
| `resize(width, height, dpr)` | `void` | ✅ | Called on viewport resize. A two-parameter implementation stays assignable. |
| `getLayerElement(name)` | `HTMLElement` | ✅ | Returns the DOM element for a named layer. A surface renderer returns `HTMLCanvasElement`. |
| `setStatsCollector(c)` | `void` | Optional | Inject stats collector — called after mount() in debug mode |

### `LayerDef`

```ts check
import type { LayerDef as Real } from '@gwenjs/renderer-core'

interface LayerDef {
  order: number
  coordinate?: 'world' | 'screen'  // default: 'screen'
  scope?: 'viewport' | 'global'    // default: 'global' when screen, 'viewport' when world
  parallax?: { readonly x: number; readonly y: number }
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<LayerDef, Real> = true
```

Declares a named rendering slot. `order` controls depth (0 = background, 100 = HUD).
A layer with a negative `order` is under the other layers, over the background of its container, and gets the pointer where nothing is over it.
Orders count inside the container only: the container is a stacking context.

| Field | Description |
|---|---|
| `coordinate` | `'screen'` (default) — CSS pixel positions. `'world'` — the renderer must project world-unit positions to screen space. |
| `scope` | `'viewport'` — the layer is instanced once per viewport and receives the camera transform. `'global'` — mounted once for the entire screen (e.g. HUD above all viewports). Defaults to `'global'` when `coordinate: 'screen'`, `'viewport'` when `coordinate: 'world'`. |

### `RendererKind`

```ts check
import type { RendererKind as Real } from '@gwenjs/renderer-core'

type RendererKind = 'layers' | 'surface'

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<RendererKind, Real> = true
```

Omitted on `RendererService` means `'layers'` (one DOM node per layer). `'surface'`
selects `SurfaceRendererService`.

### `SurfaceRendererService`

A renderer that owns exactly one drawing surface. It extends `RendererService`.

| Member | Type | Description |
|---|---|---|
| `kind` | `'surface'` | Required. |
| `layers` | one `LayerDef` | Exactly one entry, `coordinate: 'world'`. A second layer throws `RENDERER:SURFACE_INVALID` at register. |
| `getLayerElement` | `HTMLCanvasElement` | The canvas created in `mount()` and removed in `unmount()`. |
| `renderViews(views, alpha)` | `void` | Called by `LayerManager` once per `engine:render` after that surface is mounted. `alpha` is `engine.frame.alpha` of that display frame. |

`resize(width, height, dpr)` takes CSS pixels for `width` and `height`. The canvas backing store is
`width × dpr` and `height × dpr`.

A DOM HUD (renderer-html screen layers) stacks above the surface by using a
strictly greater `order`. An equal order throws `RENDERER:LAYER_ORDER_CONFLICT`.
Order clashes that do not involve a surface layer still warn.

### `RenderView`

```ts check
import type { RenderView as Real } from '@gwenjs/renderer-core'

interface RenderView {
  viewportId: string
  eye: 'left' | 'right' | 'none'
  readonly viewMatrix: Float32Array       // length 16, column-major, world → view
  readonly projectionMatrix: Float32Array // length 16, column-major
  readonly pixelRect: { x: number; y: number; width: number; height: number } // device px
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<RenderView, Real> = true
```

Caller-owned. Reused across frames. `eye` matches `XRViewData.eye`. Non-XR views use `'none'`.

`pixelRect` is in whole device pixels. With the `screenService` of GWEN, two viewports that share a
side share its pixel, and a side at 1 ends with the canvas, at `Math.round(size * dpr)`.

### `writeCameraViews()`

```ts check
import { writeCameraViews as real } from '@gwenjs/renderer-core'
import type { RenderView } from '@gwenjs/renderer-core'
import type { GwenPluginEngine } from '@gwenjs/schema'

declare function writeCameraViews(
  engine: Pick<GwenPluginEngine, 'tryInject' | 'frame'>,
  out: RenderView[]): number

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof writeCameraViews, typeof real> = true
```

Fills `out` from `CameraManager`, `ViewportManager`, and screen pixels. Returns how
many active cameras were seen, including slots that were not written. Does not
allocate view objects or replace the matrix buffers. A short `out`, or a slot whose
matrices are shorter than 16, is still counted and left unchanged. Size `out` and
both matrices before reading the slots. Euler `WorldTransform` rotation is YXZ, written
as a column-major view matrix. Projection aspect comes from viewport pixels.
`@gwenjs/math` `Mat4` is not used on this seam.

The view matrix holds the blend of the last two fixed steps of the camera at `frame.alpha`.
The zoom of an orthographic camera is blended too, and the projection matrix holds it. It blends
as the size of the view does, `z0 / (1 + (z0 / z1 - 1) * alpha)` from zoom `z0` to zoom `z1`, so a
world point held at one place on screen stays there. The same zoom on both steps gives that zoom,
and a zoom of 0 or less on either step is not blended.
A step is a cut, drawn at the state itself, for a new camera, after a `camera:switch`, and for
an orthographic camera that moves more than a quarter of the view in one step (on x against
the width, on y against the height, in CSS pixels divided by the `zoom` of the new step).
A cut takes the new zoom at once. Exactly a quarter blends, and a view of size 0 never cuts.
A camera may set `pixelPerfect` on its `CameraState`.
With `pixelPerfect: true`, the drawn x and y are whole numbers.
The zoom is never rounded, so while it blends a held point may be off by up to half a world unit.

XR eyes are not copied. `writeCameraViews` stays non-XR. Eye matrices live in `getCameraStores(engine).matrices`.

### `writeViewportRect()`

```ts check
import { writeViewportRect as real } from '@gwenjs/renderer-core'
import type { RenderView } from '@gwenjs/renderer-core'
import type { GwenPluginEngine } from '@gwenjs/schema'

declare function writeViewportRect(
  engine: Pick<GwenPluginEngine, 'tryInject'>,
  viewportId: string,
  out: RenderView['pixelRect']): void

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof writeViewportRect, typeof real> = true
```

Writes in `out` the `pixelRect` of one viewport, with a camera or not. `writeCameraViews` uses it.
Each side comes from its own place in the page, `x` and `x + width`, rounded once, so a renderer
rounds nothing. With a whole density and page size, `width` is `pixels.width * dpr` of
`useScreen()`. With a `screenService` that is not the one of GWEN, the place comes from the pixels
of the viewport. An unknown viewport, a missing service or a page with no size gives zeros. It
allocates nothing.

### Rules of a backdrop

The three renderers of `#gwen/backdrop` share these functions, so that they draw alike. A renderer calls them: a game does not. `scale` is `zoom * density`, and lengths of the screen are pixels of the device.

- `writeBackdropOrigin(view, style, out)` writes where a backdrop starts in a view: `view / 2 + (at - camera * parallax) * scale`.
- `getBackdropEdge(origin, i, size, scale)` is the line `i` of a grid, a whole pixel. Both pieces at a line use it.
- `writeBackdropCells(view, style, cellW, cellH, columns, rows, out)` writes the cells seen, the end not in: the box around a turned view, and half a pixel more. `Infinity` columns or rows have no first and no last cell. Nothing seen gives all 0.
- `getTileGridFault(grid, picture?)` returns the first fault of a map as a `RENDERER:TILES_INVALID`, in development only. A renderer tells it once for a map.
- `getBackdropTile(grid, column, row, picture)` is the tile to draw, or 0: what production does with a wrong map.

`writeBackdropOrigin`, `getBackdropEdge`, `writeBackdropCells` and `getBackdropTile` allocate nothing.

`createBackdropPainter()` draws backdrops on a 2D canvas, so that canvas renderers draw alike. It knows no engine, no actor and no renderer: a renderer gives it each `Backdrop`.

A turned view is drawn straight on a canvas of its own, then turned in one piece. Backdrops that follow each other with the same `smooth` are turned together. That canvas is 4096 pixels on a side at most: a larger view is drawn smaller, then made larger.

- `painter.chunksOf(grid, sheet, picture)` gives the cells of a map, drawn in chunks, each made the first time it is seen. With no 2D canvas, `fail` gets `RENDERER:CANVAS_UNAVAILABLE`, and so it does for a turned view.
- `painter.copiesOf(picture, repeat)` gives the cells of a picture of the scenery. On an axis named by `repeat` (`'x'`, `'y'`, `'both'`) it has no first and no last copy. A small picture that repeats is held several times on one canvas. With no 2D canvas, the call throws `RENDERER:CANVAS_UNAVAILABLE`.
- Call `chunksOf` and `copiesOf` once the picture is loaded. Before that, a chunk once seen stays empty, and the copies of `copiesOf` are never drawn.
- `painter.sort(backdrops)` sorts them in place, back to front: `order`, then `rank`. Call it when one is added and when an `order` changes.
- `painter.beginPicture()`: call it once before each picture. Past its memory limit, it gives back the chunks seen the longest ago, never one of the last picture. Once the camera turns no more, it also gives back the canvas of the turned view.
- `painter.draw(context, view, backdrops)` draws them, the first one at the back. `fail` can be called at each picture while the browser refuses: tell the failure once.
- `cells.free()` gives back the chunks of a map, or the canvas of `copiesOf`. Call it when its backdrop leaves.
- Call `painter.end()` when the renderer stops: it gives back the chunks of every map and the canvas of a camera that turns. The cells of `copiesOf` still need `free()`.

### A renderer that uses the painter

```ts check
import { createBackdropPainter, type Backdrop, type BackdropView } from '@gwenjs/renderer-core'
import type { TileGrid } from '@gwenjs/schema'

export function mapRenderer(context: CanvasRenderingContext2D, grid: TileGrid, sheet: HTMLImageElement) {
  const painter = createBackdropPainter()
  const ref = { kind: 'image', key: 'sheet', url: sheet.src } as const
  const cells = painter.chunksOf(grid, sheet, { ref, width: sheet.width, height: sheet.height })
  const fail = (error: unknown) => console.error(error)
  const backdrops: Backdrop[] = [{ rank: 0, smooth: false, style: {}, present: true, cells, fail }]
  painter.sort(backdrops)
  const render = (view: BackdropView) => {
    painter.beginPicture()
    painter.draw(context, view, backdrops)
  }
  return { render, stop: () => painter.end() }
}
```

### `createCanvasWatch()`

When the graphics process of the browser stops and starts again, each kept canvas is empty, with no error. `createCanvasWatch(onEmptied)` calls `onEmptied` once for each loss, when the browser can draw again. In it, a renderer of pixels does three things:

1. It forgets every canvas it keeps.
2. It makes NEW canvases: in WebKit, a lost canvas that is drawn on again shows wrong colours.
3. It draws again.

`watch.stop()` ends the calls. All the watches of a page share one canvas of one pixel, made by the first one and given back by the last `stop`.

The browser can refuse this canvas, or give it already lost. The page then asks again, 8 asks at most: the second one at once, then after 1, 2, 4, 8, 16 and 32 s. A timer runs only while the browser refuses, and it asks nothing: it ends the wait. The ask is made when `createCanvasWatch` is called, or when a painter keeps a canvas, or begins a picture while it keeps one: a watch with no painter asks only at `createCanvasWatch`. A canvas got after a refusal calls `onEmptied` once, in a microtask: until then, nothing was watched.

`createBackdropPainter(onEmptied)` does this for its own canvases: it forgets its chunks, its copies and the canvas of a turned view, then calls `onEmptied`, where the renderer draws again. The cells that the renderer holds stay valid. Copies are made again when they are next seen: if the browser refuses the canvas then, `fail` gets `RENDERER:CANVAS_UNAVAILABLE`, and the next picture tries again.

Limits:

- Firefox: not proved. It is watched as Chromium is, but no loss of its graphics process could be made.
- A loss while the page is hidden is told when the page is seen again, measured in Chromium; not proved in WebKit.
- WebKit: the witness is a WebGL context. A page with too many contexts can drop it: it is made again once, when a canvas is next kept. Dropped again before a loss, it says nothing more. If the browser refuses the new one, it is asked again after 1 s, then as above. A page that never gives WebGL is never told.

### `createCanvasBox()`

```ts check
import { createCanvasBox as real } from '@gwenjs/renderer-core'
import type { CanvasBox as Real } from '@gwenjs/renderer-core'

interface CanvasBox {
  resize(width: number, height: number, density: number): void
  beginPicture(): void
  endX(side: number): number
  endY(side: number): number
  stop(): void
}

declare function createCanvasBox(
  canvas: HTMLCanvasElement,
  onPixels?: (width: number, height: number) => void): CanvasBox

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof createCanvasBox, typeof real> = true
const sameBox: Same<CanvasBox, Real> = true
```

The size and the pixels of the canvas of a renderer that draws pixels. It gives the canvas the box
of its element, and one pixel for each pixel of the screen. In an element with a height or a width
of 0, that side takes the size of the game. A canvas that is a child of `body` takes the height of
the game while `body` writes no height, whatever `body` holds. A game with its own size, stretched by
the page, keeps its own number of pixels.

```ts check
import { createCanvasBox, RENDERER_CONTRACT_VERSION } from '@gwenjs/renderer-core'
import type { CanvasBox, SurfaceRendererService } from '@gwenjs/renderer-core'

export function squareRenderer(): SurfaceRendererService {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  let box: CanvasBox | undefined
  return {
    name: 'renderer:squares',
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: 'surface',
    layers: { world: { order: 0, coordinate: 'world' } },
    getLayerElement: () => canvas,
    mount(container) {
      container.appendChild(canvas)
      box = createCanvasBox(canvas)
    },
    unmount() {
      box?.stop()
      canvas.remove()
    },
    resize: (width, height, density) => box?.resize(width, height, density),
    renderViews(views) {
      if (box === undefined || context === null) return
      // Once per picture, before the first viewport.
      box.beginPicture()
      context.clearRect(0, 0, canvas.width, canvas.height)
      for (const { pixelRect: { x, y, width, height } } of views) {
        context.fillRect(x, y, box.endX(x + width) - x, box.endY(y + height) - y)
      }
    },
  }
}
```

- `resize(width, height, density)`: call it from `resize` of the renderer. It writes the CSS of the
  canvas and its pixels, rounded from the three numbers.
- `beginPicture()`: call it once per picture, before the first viewport, not once per viewport. It
  asks the browser to count the box at the first picture after each `resize`, also when the size
  comes back to the same numbers, then gives the canvas the last count. With no `resize` before, it
  does nothing. It never asks in `resize`: gwen can call it in a `ResizeObserver`, a window error.
- The count is used when it is less than `density / 2 + 1.5` pixels away from the rounded size on
  each side. Else the canvas has the rounded size.
- With no `ResizeObserver`, or a browser that does not count the pixels (Safari), the canvas has the
  rounded size. There is no error.
- A count with a side of 0, on a hidden canvas, is ignored as it comes: the count before stays.
- `onPixels(width, height)` is called only when the number of pixels changes, as the canvas is only
  written then: a write clears the picture. three.js needs it for `setSize`.
- `endX(side)` and `endY(side)`: `side` is `x + width` or `y + height` of a `pixelRect`. The result
  is in pixels of the canvas: its last one for the viewport that ends with the game, else `side`.
  They allocate nothing.
- `stop()`: nothing observes the canvas, and nothing writes it. A second call does nothing.

### `readCameraPose()`

```ts check
import { readCameraPose as real } from '@gwenjs/renderer-core'
import type { CameraPose as Real, CameraState } from '@gwenjs/renderer-core'
import type { GwenPluginEngine } from '@gwenjs/schema'

type CameraPose = readonly [number, number, number, number, number, number, number] // x y z, euler x y z, zoom

declare function readCameraPose(
  engine: Pick<GwenPluginEngine, 'tryInject' | 'frame'>,
  camera: CameraState): CameraPose

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof readCameraPose, typeof real> = true
const sameTuple: Same<CameraPose, Real> = true
```

The pose `camera` is drawn with in this render, for a renderer that needs the pose and not the
matrices. It returns a `CameraPose`: the one the view matrix of `writeCameraViews` holds, blend,
cut and whole pixels included, looked up by `camera.viewportId`. Outside a render, with no fixed
step or with no camera store, it is the state itself. It never throws.
Its 7th value is the drawn zoom, 1 for a perspective camera.
The next call reuses the tuple. Copy what you keep.

### `screenToWorld()` {#screentoworld}

```ts check
import { screenToWorld as real } from '@gwenjs/renderer-core'
import type { Vec3 } from '@gwenjs/math'

declare function screenToWorld(
  x: number,
  y: number,
  viewportId?: string): Vec3

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof screenToWorld, typeof real> = true
```

The world point under a point of the game, on an orthographic camera. `x`, `y`, `viewportId` and the
choice of the camera are those of `screenToRay()`, below. World y goes down the screen.

A camera turned about z is taken into account, and `z` is then the z of the camera. On a camera
turned about x or y, the point is on the plane of the camera and `z` is not its `z`: use
`screenToRay`. At a zoom of 0, which `setZoom()` accepts, the point is the place of the camera, and
so is the `origin` of `screenToRay()`.

It throws `GwenContextError` outside an engine context, `UnavailableCameraError`
(`RENDERER:UNAVAILABLE_CAMERA`) when no registered viewport asked for has an active camera, and
`ScreenToWorldPerspectiveError` (`RENDERER:SCREEN_TO_WORLD_PERSPECTIVE`) on a perspective camera.

Outside a render, the camera of a scene answers from its first `onUpdate`. A camera made since the
last step counts. One that is destroyed, asleep or inactive does not. The answer is what the next
step draws when nothing moves: no path, no shake, no moving target, no follow with a `lerp` under 1.
Between two steps, a picture can still show the camera that left, while the call finds none.

### `screenToRay()` {#screentoray}

```ts check
import { screenToRay as real } from '@gwenjs/renderer-core'
import type { Vec3 } from '@gwenjs/math'

declare function screenToRay(
  x: number,
  y: number,
  viewportId?: string): { origin: Vec3; direction: Vec3 }

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof screenToRay, typeof real> = true
```

The ray of the world under a point of the game, for a perspective or an orthographic camera. `x`
and `y` are CSS pixels of the game from its top left corner, as `@gwenjs/input` and `toGamePoint`
give them: the origin of the viewport is subtracted for you.

With `viewportId`, that viewport answers, even for a point outside it. Without it, the viewport
under the point that has an active camera answers, the one drawn on top if several. A viewport
holds its left and top sides, not its right and bottom ones. When none holds the point, the active
camera of the highest priority answers.

`origin` is the place of a perspective camera, and a point of the plane of an orthographic one.
`direction` has length 1. Both follow the pose the camera is drawn with, as `readCameraPose()`
gives it. In 3D, give them to `usePhysics3D().castRay(origin, direction, maxDist)`.

World y goes up the screen with a perspective camera and down it with an orthographic one: not
turned, a point of the top half gives `direction.y > 0` in perspective, and an `origin.y` under the
camera's in orthographic.

It throws `GwenContextError` outside an engine context, and `UnavailableCameraError`
(`RENDERER:UNAVAILABLE_CAMERA`) when no registered viewport asked for has an active camera.

Outside a render, the camera of a scene answers from its first `onUpdate`. A camera made since the
last step counts. One that is destroyed, asleep or inactive does not. The answer is what the next
step draws when nothing moves: no path, no shake, no moving target, no follow with a `lerp` under 1.
Between two steps, a picture can still show the camera that left, while the call finds none.

### `HTMLHandle`

Returned by `useHTML()`. Manages a DOM subtree for one entity.

| Method | Description |
|---|---|
| `mount(content)` | Mount JSX / template string / HTMLElement |
| `update(props)` | Pass new props to the mounted component |
| `setVisible(v)` | Show / hide the container |
| `syncWorldPosition(x, y)` | Project world coords → screen, position the element |
| `unmount()` | Remove DOM nodes — call in `onDestroy()` |

## Functions

### `defineRendererService()`

```ts check
import { defineRendererService as real } from '@gwenjs/renderer-core'
import type { RendererServiceDef, RendererServiceInstance } from '@gwenjs/renderer-core'

declare function defineRendererService<Options, TExtension extends object = {}>(
  factory: (opts: Options) => RendererServiceDef<TExtension>
): (opts: Options) => RendererServiceInstance<TExtension>

const shown: typeof real = defineRendererService
const back: typeof defineRendererService = real
```

Ergonomic factory for `RendererService` implementations. Handles contract version,
DOM element caching, `UnknownLayerError`, and stats collector wiring automatically.

The optional `TExtension` generic lets renderer plugins expose additional methods
(e.g. `allocateHandle` for composable use) without reimplementing the full
`RendererService` boilerplate.

```ts check
import { UnknownLayerError, defineRendererService } from '@gwenjs/renderer-core'
import type { LayerDef } from '@gwenjs/schema'

interface MyOptions {
  layers: Record<string, LayerDef>
}
interface HTMLOptions {
  layers: Record<string, LayerDef>
}
interface LayerEntry {
  element: HTMLElement
}
interface HTMLHandle {
  readonly key: string
}
declare function buildLayerMap(layers: Record<string, LayerDef>): Map<string, LayerEntry>
declare class HTMLHandleImpl implements HTMLHandle {
  constructor(entry: LayerEntry, key: string)
  readonly key: string
}

// Basic usage — no extension
export const MyRenderer = defineRendererService<MyOptions>((opts) => ({
  name: 'renderer:mytech',
  layers: opts.layers,
  createElement: () => document.createElement('canvas'),
  mount({ getLayer }) { /* init renderer */ },
  unmount() { /* dispose */ },
  resize(w, h) { /* resize */ },
  flush({ reportFrameTime }) { reportFrameTime(/* ms */0) },
}))

// With extension — renderer-specific methods typed on the returned service
export const HTMLRenderer = defineRendererService<
  HTMLOptions,
  { allocateHandle(layer: string, key: string): HTMLHandle }
>((opts) => {
  const layers = buildLayerMap(opts.layers)
  return {
    name: 'renderer:html',
    layers: opts.layers,
    createElement: (name) => {
      const layer = layers.get(name)
      if (layer === undefined) throw new UnknownLayerError(name, 'renderer:html')
      return layer.element
    },
    mount: () => {},
    unmount: () => { layers.forEach((l) => l.element.remove()) },
    resize: () => {},
    extension: {
      allocateHandle(layer, key) {
        const entry = layers.get(layer)
        if (entry === undefined) throw new UnknownLayerError(layer, 'renderer:html')
        return new HTMLHandleImpl(entry, key)
      },
    },
  }
})

export type HTMLRendererService = ReturnType<typeof HTMLRenderer>
// HTMLRendererService = ManagedRendererService & { allocateHandle(...): HTMLHandle }
```

**`RendererServiceDef<TExtension>` fields**

| Field | Required | Description |
|---|---|---|
| `name` | ✅ | Unique renderer identifier |
| `layers` | ✅ | Layer declarations |
| `createElement(name)` | ✅ | Create the DOM element for one layer — result is cached |
| `mount(ctx)` | ✅ | Called after all elements are inserted |
| `unmount()` | ✅ | Must release all resources |
| `resize(w, h)` | ✅ | Called on viewport resize |
| `flush(ctx)` | Optional | Called each frame via `service.flush()` |
| `extension` | Optional | Additional methods merged into the returned service |

Contract properties (`name`, `contractVersion`, `layers`, `getLayerElement`,
`mount`, `unmount`, `resize`, `setStatsCollector`, `flush`) always take precedence
over same-named keys in `extension`.

### `pictureOf(engine, ref)`

The picture of an `AssetRef<'image'>`, for a renderer that draws pixels: `{ source, ready }`.

```ts check
import { getPictureName, pictureOf, type Picture } from '@gwenjs/renderer-core'
import type { AssetRef, GwenPluginEngine } from '@gwenjs/schema'

declare const engine: GwenPluginEngine
declare const ref: AssetRef<'image'>
declare const context: CanvasRenderingContext2D

const picture: Picture = pictureOf(engine, ref)
function draw(): void {
  if (picture.source !== undefined) context.drawImage(picture.source, 0, 0)
}
// For a message of your renderer: a `data:` url is named short.
export function pictureRefused(why: string): string {
  return `The picture "${getPictureName(ref)}" cannot be drawn: ${why}.`
}
```

- While the file loads, `source` is undefined and `ready` is pending. It is the same object for everybody, and it is filled in place: a renderer reads `source` when it draws and draws nothing until then. There is no placeholder.
- Two looks, or ten actors, with one url get the same object, so one load. The url is the file: another `key` changes nothing, and each engine has its own pictures. A url already asked comes first, then a load. `pictureOf` never reads the `assets` service: a plugin that preloads pictures calls `pictureOf` too, so there is one object. A picture loaded another way is loaded again by the loader (the cache of the browser may answer).
- A picture that cannot be loaded rejects `ready` with `RENDERER:IMAGE_LOAD_FAILED`: the url is in the message and the browser error is its `cause`. The engine forgets the url: the next `pictureOf` is a new object and a new request. The old object stays failed. The loader never tries again alone. `ready` stays rejected and is not caught inside: when no renderer handles it, the browser reports it, with the url. A renderer must not swallow it. A `data:` url is named short in these messages, see `getPictureName(ref)`.
- The loader holds the engine weakly and opens nothing else, so there is nothing to call when the engine ends. A load that ends after the engine throws nothing. After `engine.stop()`, `pictureOf` throws `CORE:ENGINE_DISPOSED`. The GPU textures belong to each renderer.
- `source` is always an `HTMLImageElement`, its alpha is not multiplied.
- A url of another origin is loaded with `crossOrigin = "anonymous"`, else a canvas and WebGL refuse its pixels later. A url of the same origin gets no attribute, so a CSS picture of the same file can use the same cache. The server of the other origin must send `Access-Control-Allow-Origin`, with `*` or the origin of the game. Without it: `RENDERER:IMAGE_LOAD_FAILED`.
- An SVG can say no size: its root gives neither `width` nor `height` as a length (nothing, `100%`, `auto`). `pictureOf` then gives it the size of its `viewBox`, rounded, at least 1.
- Without a usable `viewBox`, the size is 300 by 150. `source` may then hold a `data:` url.
- To find such a file, some pictures are read a second time: those of natural width 300 or natural height 150 whose url names no bitmap.
- The second read uses `fetch`. A `data:` url is read without it.
- WebKit asks the server again at each second read, whatever the cache headers. Chromium and Firefox ask again only with `no-store`.
- An SVG that cannot be read or repaired is refused: `RENDERER:IMAGE_LOAD_FAILED`.
- To repair it, write `width` and `height` in the root of the SVG, not 300 wide nor 150 tall. Or allow the file in `connect-src` and `data:` in `img-src` of your CSP.
- A url with no extension whose read fails is not refused: it stays as the browser sizes it.
- A picture with a natural width or height of 0 is refused too: `RENDERER:IMAGE_LOAD_FAILED`, with no `cause`.
- Known limit: an SVG in UTF-16 with no size is not repaired. It stays 300 by 150, with no message. Save it in UTF-8.
- Known limit: a `<?xml-stylesheet?>` before the root is lost when the file is repaired. Put the style in the root, or write a size.
- Known limit: in Firefox, `drawImage` keeps the ratio of an SVG that says its size, so a stretched one does not fill its box. Draw it at its own size on a canvas, then stretch that canvas.

### `getPictureName(ref)`

The url of an `AssetRef<'image'>`, short enough for a message of a renderer. The example of `pictureOf` uses it: ``The picture "${getPictureName(ref)}" cannot be drawn.``

- A url that is not `data:` is returned as it is.
- A `data:` url holds its whole file. It becomes the media type it says, with no parameter, its length, and six hexadecimal digits from all its characters: `data:image/svg+xml (1204 characters, 3f9a1c)`.
- With no comma, no type, or a type that is not a plain `word/word` of at most 100 characters: `data: (1204 characters, 3f9a1c)`.
- The same url has the same name at each start and in each browser. It is a name to read, not a key: two urls can have the same six digits.
- It needs no engine and no DOM, and throws nothing.

### `isSvgPicture(image)`

Says if a loaded picture is an SVG, for a renderer that treats one apart: it copies no rule of urls.

```ts check
import { isSvgPicture, pictureOf } from '@gwenjs/renderer-core'
import type { AssetRef, GwenPluginEngine } from '@gwenjs/schema'

declare const engine: GwenPluginEngine
declare const ref: AssetRef<'image'>

export async function isVector(): Promise<boolean> {
  const picture = pictureOf(engine, ref)
  await picture.ready
  return picture.source !== undefined && isSvgPicture(picture.source)
}
```

- `true`: an address that ends in `.svg`, in any case, before `?` or `#`, and a `data:image/svg+xml` url.
- `true` too for an address that does not say its kind (no extension, or another one, as in `/badge.php`) and whose file the browser says is `image/svg+xml`, in its `performance` entries.
- `false`: a bitmap address, another `data:` url, a `blob:` url even of an SVG, and a file whose kind the browser does not say or says to be another one.
- Safari never gives the `contentType` of a file: there, an address that does not say its kind gives `false`.
- Ask it once the picture is loaded. It keeps nothing: a caller that asks at each frame keeps the answer.
- It reads the `src` of the image: after `pictureOf` has given an SVG a size, that is a `data:` url.
- After 250 files (the default of `performance`), the browser may no longer say the kind of a new one.

### `forgetPicture(engine, ref)`

The engine drops the url of `ref`, for a plugin that frees pictures: the next `pictureOf` is a new object and a new load.

```ts check
import { forgetPicture, pictureOf } from '@gwenjs/renderer-core'
import type { AssetRef, GwenPluginEngine } from '@gwenjs/schema'

declare const engine: GwenPluginEngine
declare const ref: AssetRef<'image'>

export function loadAgain(): Promise<void> {
  forgetPicture(engine, ref)
  return pictureOf(engine, ref).ready
}
```

- It goes by url: another `key` with the same url drops it. Another engine keeps its picture.
- It touches nothing else: who holds the old object keeps `source` and `ready`, and a load that runs goes on. When the old load fails later, the new picture stays.
- For a url never asked, or after `engine.stop()`, it does nothing and throws nothing.
- The browser may answer the new load from its own cache.

### `checkHexColor(color)`

In development, a text that is not `#rgb` or `#rrggbb` throws `RENDERER:COLOR_INVALID`, with the colour received and the two forms. It is for every renderer: a value typed `BoxLook` or `HexColor` first is checked for its `#` only by the types.

In production it does nothing and adds no byte to a game.

```ts check
import { checkHexColor } from '@gwenjs/renderer-core'
import type { HexColor } from '@gwenjs/schema'

export function paint(context: CanvasRenderingContext2D, color: HexColor): void {
  checkHexColor(color)
  context.fillStyle = color
}
```

### `checkLook(composable, look)`

In development, a wrong number in a look throws `RENDERER:LOOK_INVALID`, with the function, the field and the value. `composable` is `"useBox"` or `"useImage"`. `look` is a whole look or the change of a `set`: a field that is not given, or `undefined`, is not checked.

It refuses `NaN`, `Infinity` and `-Infinity` in any number, a side of `frame` or of `repeat` that is 0 or negative, and a negative `w` or `h` of a picture: the message says to use `flipX` or `flipY`. A `w` or `h` of 0 is taken with no message. A negative `w` or `h` of a box, a negative `x` or `y` of `frame`, and an `opacity` under 0 or over 1 are taken too.

A renderer calls it before it changes the look, so that a refused `set` changes nothing. In production it does nothing.

```ts check
import { checkLook } from '@gwenjs/renderer-core'
import type { BoxLook } from '@gwenjs/schema'

export function setBox(look: BoxLook, change: Partial<BoxLook>): BoxLook {
  checkLook('useBox', change)
  return { ...look, ...change }
}
```

### `useOwnerVisibility(caller, show, options?)`

Tells a renderer when to draw a look or a text of its own. It calls `show` with whether the owner is visible, now and then at each change, never with the same answer twice in a row. The owner is the actor, the system or the scene whose factory calls. "Visible" says nothing of the frame of the camera.

Not visible: while its scene sleeps, while its actor waits in its pool, while the game pauses it, also under a modal scene. A modal scene alone hides nothing. A system of a scene is paused while its scene enters: `show` gets `true`, `false`, then `true`.

`options` is `{ sleepHides?: boolean }`, `true` by default. Pass `{ sleepHides: false }` for a look put in something that already hides with its scene, such as a slot of an HTML layer: the sleep no longer counts, so no empty picture shows while the next scene enters. The pool and the pause count at once, also during the sleep. It reads the pause with [`watchPause`](./core.md#watchpause-scope-fn).

`caller` is the function that the game called. Call `useOwnerVisibility` in the factory. With no current scope it throws `CORE:OUTSIDE_CLEANUP_CONTEXT`, whose `composable` is `caller`, and `show` is not called. It does not remove your node: do that with `onCleanup`.

```ts check
import { getCurrentScope } from '@gwenjs/kit'
import { useOwnerVisibility } from '@gwenjs/renderer-core'

export function useBadge(parent: HTMLElement): void {
  const badge = document.createElement('div')
  parent.append(badge)
  getCurrentScope()?.onCleanup(() => badge.remove())
  useOwnerVisibility('useBadge', (shown) => {
    badge.style.display = shown ? '' : 'none'
  })
}
```

Known limits:

- In dev, an actor that the game resumes while it waits in its pool is shown by a hot reload, until its next release, when no modal scene is open or the actor has no component.
- In dev, after a hot reload in the pool, the next acquire can call `show(true)` before `onReset`, if the actor has no component or if its scene slept at the reload.
- With `sleepHides: false`, a system of a scene still gets `false` then `true` at the wake: its scene pauses it while it enters.

### `HUD_TEXT_STYLE`

The style sheet of a text of `useHudText`, the same for every renderer. The element of the text must carry `data-gwen-hud`. The selector weighs nothing: one simple rule of the game wins.

```ts check
import { HUD_TEXT_STYLE } from '@gwenjs/renderer-core'

export function hudText(parent: HTMLElement, text: string): HTMLElement {
  const sheet = document.createElement('style')
  sheet.textContent = HUD_TEXT_STYLE
  const node = document.createElement('div')
  node.setAttribute('data-gwen-hud', '')
  node.textContent = text
  parent.append(sheet, node)
  return node
}
```

### `RenderHostPlugin(options?)`

```ts check
import { RenderHostPlugin as real } from '@gwenjs/renderer-core'
import type { RenderHostOptions as RealOptions, ViewportRegion } from '@gwenjs/renderer-core'
import type { GwenPlugin } from '@gwenjs/schema'

interface RenderHostOptions {
  /** Element the renderers mount into. Defaults to `document.body`. */
  container?: HTMLElement | undefined
  /** Viewports registered at plugin setup (install). Absent or empty registers a full-screen `main`. */
  viewports?: Record<string, ViewportRegion> | undefined
}

declare const RenderHostPlugin: (options?: RenderHostOptions) => GwenPlugin

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
const sameOptions: Same<RenderHostOptions, RealOptions> = true
const shown: typeof RenderHostPlugin = real
const backArgs: (options?: RealOptions) => unknown = RenderHostPlugin
```

The render host. The bootstrap installs it under the name `gwen:viewports`, before `gwen:screen` and
before every renderer or camera plugin. It provides `viewportManager`, `cameraManager` and `layerManager`
(declare the ones you read in `requires.services` or `requires.optional`), and owns the renderers
registered on `layerManager`:

| What | When |
|---|---|
| Registers the `viewports` option, or a full-screen `main` | plugin setup (install) |
| Binds the root (`container`, else `document.body`) and mounts every registered renderer once | `engine:init` |
| Mounts a renderer registered later at once and sends it the last `resize` | `layerManager.register()` after start |
| Reports a renderer whose `mount()` throws on `engine.errors`, unregisters it, mounts the others | `engine:init`, or `register()` after start |
| Calls `renderViews(views, engine.frame.alpha)` for each mounted surface | each `engine:render` |
| Enables renderer stats | `__GWEN_DEV__ && engine.debug` |
| Warns once, `RENDERER:ROOT_NO_SIZE`, when the root holds layers and has a [width or height of 0](/rendering/screen#the-root-needs-a-size) | development only, after about 2 s on screen |
| Unmounts every renderer and removes its DOM nodes | `engine.stop()` |

With no `container` and no `document` (a Node.js engine), the host registers the viewports and mounts nothing.
`container` is an element and cannot be serialised: the host is a bootstrap plugin, never a `PluginDeclaration`.
A user project gets it from `@gwenjs/app`, which re-exports `RenderHostPlugin` and `ScreenPlugin`.

A renderer whose `mount()` throws does not fail `engine.start()`. The event on `engine.errors` has level
`error`, source `@gwenjs/renderer-core`, the thrown value as `error`, and `context.renderer` set to the
renderer name. Its code is the code of the thrown `GwenError`, else `RENDERER:MOUNT_FAILED`.

A renderer plugin only registers its service:

```ts check
import type { GwenPluginEngine, RendererService } from '@gwenjs/schema'
import '@gwenjs/renderer-core'

declare const service: RendererService

// Inside a renderer plugin:
export const MyRendererPlugin = {
  name: 'renderer:mytech',
  setup(engine: GwenPluginEngine) {
    engine.inject('layerManager').register(service)
  },
}
```

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { RenderHostPlugin, ScreenPlugin } from '@gwenjs/renderer-core'

declare const engine: GwenEngine

await engine.use(RenderHostPlugin({ container: document.getElementById('game')! }))
await engine.use(ScreenPlugin())
```

### `LayerManager`

Read with `engine.inject('layerManager')`. The class is not exported: plugin authors use the `LayerHost` methods below (`register`, `unregister`, `has`, `setParallax`).

| Method | Description |
|---|---|
| `register(service)` | Validates and stores the renderer. Before the first mount it mounts nothing. After it, the renderer is mounted at once and receives the last `resize`. |
| `unregister(name)` | Calls `unmount()` and removes the DOM nodes `data-gwen-layer="<name>:…"`. An unknown name is a no-op. |
| `has(name)` | `true` when a renderer with this name is registered. |
| `setParallax(layer, factor)` | Writes `{ x, y }` onto each registered renderer's own `LayerDef` for `layer`. That object is shared by every holder. An unknown layer throws `GwenError` `RENDERER:UNKNOWN_LAYER`: no registered renderer declares it, and the hint lists the registered renderer names. A frozen `LayerDef` throws `TypeError`. |
| `resize(width, height, dpr = 1)` | Forwards the three numbers to every renderer and keeps them for a renderer registered later. An omitted `dpr` forwards `1`. Not a `LayerHost` method: `ScreenPlugin` calls it. |

### `ScreenService`

The `screenService` host. `devicePixelRatio` is `1` before any `setContainerSize` call, then the last `dpr` passed. `setContainerSize(width, height, dpr?)` leaves `devicePixelRatio` unchanged when `dpr` is omitted.

| Member | Description |
|---|---|
| `devicePixelRatio` | `1` before `setContainerSize`, then the last `dpr` argument. |
| `setContainerSize(width, height, dpr?)` | Updates the container size. `dpr` is optional. |
| `toGamePoint?(clientX, clientY, out)` | Writes in `out` the game point under a point of the page. Optional: a `screenService` of your own may leave it out, so call it with `?.`. |

`toGamePoint` takes a point of the page, such as `event.clientX` and `event.clientY`. `out.x` and `out.y` are in the CSS pixels of the game, the ones `useScreen()` splits between viewports, from the top left corner of the game. `out.scaleX` and `out.scaleY` are the ratio, in game pixels per page pixel: `out.x = (clientX - left) * out.scaleX`, and `y` alike.

- The box is the canvas of the mounted surface renderer. With no surface, it is the padding box of the root of the game: no border, no scroll bar.
- A side of the box under 1 px from the side of the game, or a side of 0, has a ratio of 1.
- With no surface, a `body` root with no written height has a height ratio of 1.
- With no root, before the engine starts and after it stops, `out` gets the point as given, with a ratio of 1.
- A CSS `rotate` of the game, or of an element around it, is not supported.

Example: read `screen = engine.inject('screenService')` once, keep one `const out = { x: 0, y: 0, scaleX: 1, scaleY: 1 }`, and call `screen.toGamePoint?.(event.clientX, event.clientY, out)` in your `pointermove` listener. Each move writes the same `out`: `out.x` and `out.y` are the pointer in the game.

## Save storage

### `indexedDbStorage()`

Returns a [`SaveStorage`](/api/schema#savestorage) that keeps one text per slot in the browser's IndexedDB. `useSave` uses one by itself in a browser, with no plugin. A plugin of yours provides `saveStorage`:

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'
import { indexedDbStorage } from '@gwenjs/renderer-core'

export const SaveStoragePlugin = definePlugin({ provides: ['saveStorage'] }, () => ({
  name: 'my-game:save-storage',
  setup(engine) {
    engine.provide('saveStorage', indexedDbStorage())
  },
}))
```

Making the storage opens nothing. Where `indexedDB` is missing (Node, a server render), every call rejects with the platform's `ReferenceError`.

`write` resolves when the text is committed. A write that fails or is cut rejects and leaves the last text.

Every game of one web origin shares the database. Two games on the same origin need two slot names.

## Camera and viewport

> For a user-facing guide on declaring and managing viewports, see **[Viewports](/rendering/viewports)**.

These types, interfaces, and composables are shared between renderer plugins and
camera-aware systems. Renderer plugins read `CameraState` each frame to project
the world; game code writes `ViewportRegion`s to declare screen regions.

### Types

#### `ViewportRegion`

```ts check
import type { ViewportRegion as Real } from '@gwenjs/renderer-core'

interface ViewportRegion {
  x: number       // left edge [0–1]
  y: number       // top edge  [0–1]
  width: number   // [0–1]
  height: number  // [0–1]
}

declare const real: Real
const shown: ViewportRegion = real
declare const own: ViewportRegion
const back: Real = own
```

Normalised screen region. `{ x: 0, y: 0, width: 1, height: 1 }` = full screen,
`{ x: 0, y: 0, width: 0.5, height: 1 }` = left half.

#### `ViewportContext`

```ts check
import type { ViewportContext as Real, ViewportRegion } from '@gwenjs/renderer-core'

interface ViewportContext {
  id: string              // e.g. 'main', 'p1', 'minimap'
  region: ViewportRegion
}

declare const real: Real
const shown: ViewportContext = real
declare const own: ViewportContext
const back: Real = own
```

A registered viewport — its id and current screen region. Returned by
`ViewportManager.get()` and `ViewportManager.getAll()`.

#### `WorldTransform`

```ts check
import type { WorldTransform as Real } from '@gwenjs/renderer-core'
import type { Vec3Like } from '@gwenjs/schema'

interface WorldTransform {
  position: Vec3Like   // world-space position
  rotation: Vec3Like   // Euler angles in radians. 2D cameras: only z is used.
}

declare const real: Real
const shown: WorldTransform = real
declare const own: WorldTransform
const back: Real = own
```

Position and orientation of a camera in world space.

#### `CameraProjection`

```ts check
import type { CameraProjection as Real } from '@gwenjs/renderer-core'

type CameraProjection =
  | { type: 'orthographic'; zoom: number; near: number; far: number }
  | { type: 'perspective';  fov: number;  near: number; far: number }

declare const real: Real
const shown: CameraProjection = real
declare const own: CameraProjection
const back: Real = own
```

How the world is projected onto the screen. `aspect` is always derived from the
viewport pixel dimensions at render time — never stored here.

| Field | Orthographic | Perspective |
|---|---|---|
| `zoom` | Pixels per world unit. `1` draws one world unit as one pixel, `2` draws it as two pixels | — |
| `fov` | — | Vertical FOV in radians |
| `near` | Near clip plane (default `-1`) | Near clip plane (default `0.1`) |
| `far` | Far clip plane (default `1`) | Far clip plane (default `1000`) |

#### `CameraState`

```ts check
import type { CameraState as Real, WorldTransform, CameraProjection } from '@gwenjs/renderer-core'

interface CameraState {
  worldTransform: WorldTransform
  projection: CameraProjection
  viewportId: string   // which viewport this camera is bound to
  active: boolean
  priority: number     // higher wins when multiple cameras target the same viewport
  pixelPerfect?: boolean // drawn at a whole x and y
}

declare const real: Real
const shown: CameraState = real
declare const own: CameraState
const back: Real = own
```

The complete camera state for one viewport. Written by `CameraSystem` (camera-core)
at the start of each frame and read by renderer plugins.

---

### `ViewportManager`

Registry of named screen regions. Emits engine hooks when viewports are added,
resized, or removed.

```ts check
import type { ViewportManager as Real, ViewportContext, ViewportRegion } from '@gwenjs/renderer-core'

interface ViewportManager {
  set(id: string, region: ViewportRegion): void
  remove(id: string): void
  get(id: string): ViewportContext | undefined
  getAll(): ReadonlyMap<string, ViewportContext>
}

declare const real: Real
const shown: ViewportManager = real
declare const own: ViewportManager
const back: Real = own
```

| Method | Description |
|---|---|
| `set(id, region)` | Register or update a viewport. Emits `viewport:add` on first call, `viewport:resize` on update. |
| `remove(id)` | Remove a viewport. Emits `viewport:remove`. No-op for unknown ids. |
| `get(id)` | Read a viewport context, or `undefined` if not registered. |
| `getAll()` | All registered viewports. The returned map is live — do not mutate it. |

Calling `set()` on an id that is already registered (a declared viewport, or `main`) emits `viewport:resize` and replaces its region; a new id emits `viewport:add`.

#### `useViewportManager()`

```ts check
import { useViewportManager as real, type ViewportManager } from '@gwenjs/renderer-core'

declare function useViewportManager(): ViewportManager

const shown: typeof useViewportManager = real
const back: typeof real = useViewportManager
```

Composable accessor for the shared `ViewportManager`. Call inside `defineSystem`,
`defineActor`, or `defineScene` setup functions.

Provided by `gwen:viewports`. Declare `viewportManager` in `requires.services`
or `requires.optional`.

```ts check
import { useViewportManager } from '@gwenjs/renderer-core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const player2Joined: boolean

const ViewportSetupSystem = defineSystem('ViewportSetupSystem', () => {
  const viewports = useViewportManager()
  // already registered: declared, or the default full screen
  const main = viewports.get('main')
})

// Dynamic split-screen example
const SplitScreenSystem = defineSystem('SplitScreenSystem', () => {
  const viewports = useViewportManager()
  onUpdate(() => {
    if (player2Joined) {
      viewports.set('p1', { x: 0,   y: 0, width: 0.5, height: 1 })
      viewports.set('p2', { x: 0.5, y: 0, width: 0.5, height: 1 })
      viewports.remove('main')
    }
  })
})
```

#### Reading the manager in a plugin

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

export const MyRendererPlugin = definePlugin(() => ({
  name: 'renderer:my',
  requires: { services: ['viewportManager'] },
  setup(engine) {
    const viewports = engine.inject('viewportManager')
    for (const viewport of viewports.getAll().values()) {
      console.log(viewport.id, viewport.region)
    }
  },
}))
```

Use `engine.inject('viewportManager')` inside `definePlugin`'s `setup(engine)`, not in systems or actors.
`RenderHostPlugin` provides the service; nothing creates it lazily.

#### Viewport hooks

Declared on `GwenRuntimeHooks` by `@gwenjs/renderer-core`:

| Hook | Payload | When |
|---|---|---|
| `viewport:add` | `{ id: string, region: ViewportRegion }` | New viewport registered |
| `viewport:resize` | `{ id: string, region: ViewportRegion }` | Existing viewport's region updated |
| `viewport:remove` | `{ id: string }` | Viewport removed |

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook('viewport:add', ({ id, region }) => {
  console.log(`viewport "${id}" added`, region)
})
```

---

### `CameraManager`

Per-frame camera state store. Written by `CameraSystem` at the start of each frame;
read by renderer plugins during rendering.

```ts check
import type { CameraManager as Real, CameraState } from '@gwenjs/renderer-core'

interface CameraManager {
  set(viewportId: string, state: CameraState): void
  get(viewportId: string): CameraState | undefined
  getAll(): ReadonlyMap<string, CameraState>
  clearFrame(): void
}

declare const real: Real
const shown: CameraManager = real
declare const own: CameraManager
const back: Real = own
```

| Method | Description |
|---|---|
| `set(viewportId, state)` | Write camera state. Ignored if an existing state has strictly higher priority. |
| `get(viewportId)` | Read the active camera state for a viewport, or `undefined` if none. |
| `getAll()` | All current states. Live map — do not mutate. |
| `clearFrame()` | Clear all states. Called by `CameraSystem` before writing new states. |

From the start of a step to the pass of `CameraSystem`, `get()` and `getAll()` give the cameras of this
step, one made in `onUpdate` included. At any other time they give those of the last step or picture.

#### `useCameraManager()`

```ts check
import { useCameraManager as real, type CameraManager } from '@gwenjs/renderer-core'

declare function useCameraManager(): CameraManager

const shown: typeof useCameraManager = real
const back: typeof real = useCameraManager
```

Composable accessor for the shared `CameraManager`. Call inside `defineSystem`,
`defineActor`, or `defineScene` setup functions.

Provided by `gwen:viewports`. Declare `cameraManager` in `requires.services`
or `requires.optional`.

```ts check
import { useCameraManager } from '@gwenjs/renderer-core'
import { defineSystem, onRender } from '@gwenjs/core/system'

const MyRenderSystem = defineSystem('MyRenderSystem', () => {
  const cameras = useCameraManager()
  onRender(() => {
    const state = cameras.get('main')
    if (state?.active) {
      const { position, rotation } = state.worldTransform
      // apply to renderer…
    }
  })
})
```

#### Reading the manager in a plugin

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

export const MyCameraPlugin = definePlugin(() => ({
  name: 'renderer:my-camera',
  requires: { services: ['cameraManager'] },
  setup(engine) {
    const cameras = engine.inject('cameraManager')
    // cameras is now available via useCameraManager() in systems/actors
  },
}))
```

Use `engine.inject('cameraManager')` inside `definePlugin`'s `setup(engine)`, not in systems or actors.
Declare `cameraManager` in `requires.services` or `requires.optional`.

A plugin or a game that writes the store by hand draws a new level with a cut: after `cameraManager.set` for another level, emit `camera:switch`. Without it, the first picture can show the old camera, or the view slides.

---

## Error codes

```ts check
import { RendererErrorCodes as Real } from '@gwenjs/renderer-core'

const RendererErrorCodes = {
  ALREADY_REGISTERED:        'RENDERER:ALREADY_REGISTERED',
  CONTRACT_VERSION:          'RENDERER:CONTRACT_VERSION',
  UNKNOWN_LAYER:             'RENDERER:UNKNOWN_LAYER',
  LAYER_ORDER_CONFLICT:      'RENDERER:LAYER_ORDER_CONFLICT', // warn, or throw if a surface layer is involved
  MISSING_LAYER:             'RENDERER:MISSING_LAYER',
  SURFACE_INVALID:           'RENDERER:SURFACE_INVALID',
  UNAVAILABLE_CAMERA:        'RENDERER:UNAVAILABLE_CAMERA',
  SCREEN_TO_WORLD_PERSPECTIVE: 'RENDERER:SCREEN_TO_WORLD_PERSPECTIVE',
  MOUNT_FAILED:             'RENDERER:MOUNT_FAILED',
  CONFORMANCE_FAILED:       'RENDERER:CONFORMANCE_FAILED',
  IMAGE_LOAD_FAILED:        'RENDERER:IMAGE_LOAD_FAILED',
  COLOR_INVALID:            'RENDERER:COLOR_INVALID',
  LOOK_INVALID:             'RENDERER:LOOK_INVALID',
  TILES_INVALID:            'RENDERER:TILES_INVALID',
  CANVAS_UNAVAILABLE:       'RENDERER:CANVAS_UNAVAILABLE',
} as const

const shown: typeof Real = RendererErrorCodes
const back: typeof RendererErrorCodes = Real
```

## Stats (dev only)

Stats collection is off by default. The render host turns it on when the engine runs in
dev/debug mode. Read the snapshot with `engine.inject('layerManager').getStats()`.

```ts check
import type { LayerHost } from '@gwenjs/schema'
import type { RendererStats } from '@gwenjs/renderer-core'

declare const manager: LayerHost

const stats: RendererStats = manager.getStats()
// frame time of one renderer, in ms, for this frame
const frameTimeMs: number | undefined = stats.renderers['renderer:canvas']?.frameTimeMs
// draw calls across all renderers for the current frame
const totalDrawCalls: number = stats.totalDrawCalls
// draw calls of one frame in the 60-frame ring buffer
const frameDrawCalls: number | undefined = stats.history.drawCalls[0]
```

## Testing utilities

Import from `@gwenjs/renderer-core/testing`:

```ts check
import { runConformanceTests } from '@gwenjs/renderer-core/testing'
```

### `runConformanceTests(service)`

Validates a `RendererService` implementation against the contract. Throws a
descriptive error on the first violation. Does not call `mount()` or `unmount()`.
Run this in every renderer plugin's test suite.

### `runSurfaceConformance(service, { dpr? })`

Extends `runConformanceTests` for a `SurfaceRendererService`. It needs a DOM and no engine.
It checks `kind`, exactly one world layer, and canvas ownership. It runs
`mount()`, `resize(320, 180, dpr)` and `unmount()` twice: the second `mount()` must give a new
connected canvas and the first one stays disconnected. A second `unmount()` in a row must not
throw. `renderViews` with 0, 1 and 2 views, called after unmount, must not throw and must
leave no canvas connected. `dpr` defaults to `2` and must be a positive finite number.
Every failure is a `RENDERER:CONFORMANCE_FAILED` error naming `runSurfaceConformance`.

### `runSurfacePluginConformance({ plugin, serviceKey, createEngine? })`

Checks a surface renderer plugin on the real render host. `plugin` builds a new plugin on every
call and `serviceKey` is the service key under which it provides its `SurfaceRendererService`.
The suite opens three real engines (`createEngine` replaces the default
`createRealEngine({ variant: 'light', maxEntities: 64, physicsHz: 60 })`), installs
`RenderHostPlugin` and `ScreenPlugin` with a `MockSizeProvider` on each, and disposes them.
It counts the calls to `renderViews` and checks: one connected canvas after start; one call per
`engine:render` with 0, 1 and 2 views and `alpha === engine.frame.alpha`; the canvas size follows
`round(css * dpr)` after a size change; `engine.stop()` disconnects the canvas, removes the layer
and stops every call; two engines keep two canvases and the second keeps rendering when the
first stops; a plugin installed after start is mounted at once. Any `level: "error"` event on `engine.errors` fails the run, and the suite advances frames of `1/120` s. It rejects
`RENDERER:CONFORMANCE_FAILED` naming `runSurfacePluginConformance`. Run the generic plugin
checks of `@gwenjs/plugin-conformance` next to it.

### `runCameraProviderConformance(engine, { viewportId, dt? })`

Checks that the camera provider for `viewportId` wrote `CameraState` no later than
`engine:after-update`, and that the state is still present in `engine:render`.
`dt` defaults to `1 / 60`. No `cameraManager`, a missing or late write, or a state
cleared before `engine:render` rejects `RENDERER:CONFORMANCE_FAILED`.
Run it on an engine that is not started, or pass a `dt` of at least one fixed step.
