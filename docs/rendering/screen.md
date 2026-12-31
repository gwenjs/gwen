---
title: Screen Info
description: Access pixel dimensions, DPR, and world-space bounds for any named viewport using useScreen().
---

# Screen Info

`useScreen()` gives your game code direct access to a viewport's pixel dimensions and
world-space bounds — without coupling to `window.*` or browser APIs.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate, useComponent } from "@gwenjs/core/system";
import { useScreen } from "@gwenjs/renderer-core";

const Position = defineComponent({
  name: "DocsScreenPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const UIBox = defineComponent({
  name: "DocsScreenUi",
  schema: { x: Types.f32 },
});
const PlayerPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: UIBox, defaults: { x: 0 } },
]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const screen = useScreen("main");
  const pos = useComponent(Position);
  const ui = useComponent(UIBox);
  onUpdate(() => {
    if (screen.bounds) {
      pos.x = Math.max(screen.bounds.minX, Math.min(screen.bounds.maxX, pos.x));
      pos.y = Math.max(screen.bounds.minY, Math.min(screen.bounds.maxY, pos.y));
    }
    ui.x = screen.pixels.width / 2;
  });
});
```

## Zero-config setup

`screenService` is a framework service provided by `gwen:screen`.
`viewportManager`, `cameraManager` and `layerManager` are provided by `gwen:viewports`, the render host (`RenderHostPlugin`).
Declare the ones you read in `requires.services` or `requires.optional`, and read them with `engine.inject(key)`.
Nothing creates a service lazily.

`ScreenPlugin` is registered automatically by `@gwenjs/app` — no configuration required for browser games:

```ts
// gwen.config.ts — nothing needed
import { defineConfig } from '@gwenjs/app'
import camera2d from '@gwenjs/camera2d/module'
import rendererHtml from '@gwenjs/renderer-html/module'

export default defineConfig({
  modules: [camera2d(), rendererHtml()],
})
```

In the browser, `ScreenPlugin` reads the size of the game: the `clientWidth` / `clientHeight` of the
element the renderers mount into (`document.body`, or the `container` of `RenderHostPlugin`). With no
render host, it reads `document.documentElement`. The dimensions update on every resize of that
element, and when the device pixel ratio changes (browser zoom, another monitor).

## `useScreen(viewportId?)`

Call during the **synchronous setup phase** of `defineSystem`, `defineActor`, or `defineScene`.

```ts
const screen = useScreen()        // defaults to 'main'
const screen = useScreen('main')  // explicit viewport id
const p1     = useScreen('p1')    // split-screen player 1
```

The returned object is **stable** — the same reference is returned on every call for the same
viewport id. Its properties are mutated in place each frame. Safe to capture in closures
and async callbacks.

| Property | Type | Description | Updated |
|---|---|---|---|
| `pixels.width` | `number` | Viewport width in CSS pixels | On container resize |
| `pixels.height` | `number` | Viewport height in CSS pixels | On container resize |
| `dpr` | `number` | Device pixel ratio | On container resize |
| `bounds` | `ViewportBounds \| undefined` | World-space bounds | Every frame (via camera plugin) |

## World bounds

`bounds` is populated by the active camera plugin each frame in `engine:afterTick` (after
`CameraSystem` writes the camera state).

```ts
interface ViewportBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}
```

| Scenario | `bounds` value |
|---|---|
| Orthographic camera active (via `camera-core`) | Computed from zoom + camera position |
| No camera plugin installed | `undefined` |
| No active camera for this viewport | `undefined` |
| Perspective camera (not yet supported) | `undefined` |

## Split-screen

Each viewport gets its own `useScreen()` instance with independent pixel dimensions and bounds:

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import type {} from '@gwenjs/renderer-core/module'

export default defineConfig({
  viewports: {
    p1: { x: 0,   y: 0, width: 0.5, height: 1 },
    p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
  },
})
```

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { useScreen } from "@gwenjs/renderer-core";

const Position = defineComponent({
  name: "DocsScreenP1Pos",
  schema: { x: Types.f32, y: Types.f32 },
});

export const Player1System = defineSystem(() => {
  const screen = useScreen("p1");
  const players = useQuery([Position]);
  onUpdate(() => {
    if (!screen.bounds) return;
    const minX = screen.bounds.minX;
    for (const chunk of players) {
      const pos = chunk.get(Position);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = Math.max(minX, pos.x[row] ?? 0);
      }
    }
  });
});
```

## Node.js / server

For game servers or non-browser environments, a runtime plugin provides the size as the `screenSizeProvider` service. `gwen.config.ts` holds data only, so it declares that plugin:

```ts check
// src/server-size.ts
import { definePlugin } from '@gwenjs/kit/plugin'
import { StaticSizeProvider } from '@gwenjs/renderer-core'

export const ServerSize = definePlugin({ provides: ['screenSizeProvider'] }, () => ({
  name: 'server-size',
  setup(engine) {
    engine.provide('screenSizeProvider', StaticSizeProvider({ width: 1920, height: 1080 }))
  },
}))
```

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  plugins: [{ src: './src/server-size', export: 'ServerSize' }],
})
```

`ScreenPlugin` resolves its provider at `engine:init`: the `screenSizeProvider` service, then the browser, then a static 0x0 with a warning.

World bounds are still computed if a camera plugin is installed.

## Custom environment

For Electron, native WebViews, or any host that provides its own resize events:

The same runtime plugin provides your own `getSize` and `subscribe`, and the config declares it as above:

```ts check
// src/host-size.ts
import { definePlugin } from '@gwenjs/kit/plugin'

declare const myApp: {
  windowWidth: number
  windowHeight: number
  on(event: 'resize', callback: (width: number, height: number) => void): void
  off(event: 'resize', callback: (width: number, height: number) => void): void
}

export const HostSize = definePlugin({ provides: ['screenSizeProvider'] }, () => ({
  name: 'host-size',
  setup(engine) {
    engine.provide('screenSizeProvider', {
      getSize() {
        return { width: myApp.windowWidth, height: myApp.windowHeight }
      },
      subscribe(callback) {
        myApp.on('resize', callback)
        return () => myApp.off('resize', callback)
      },
    })
  },
}))
```

The `subscribe` function must return a cleanup function — GWEN calls it automatically on `engine:stop`.

`getSize()` may also return `dpr` (the device pixel ratio), and `subscribe` may call the callback with a third
`dpr` argument. `ScreenPlugin` stores it on `screenService.devicePixelRatio` and sends `resize(width, height, dpr)` to
every renderer through the render host. Without a `dpr` the previous value stays (`1` at the start).
`BrowserSizeProvider` reports `window.devicePixelRatio`. `subscribe` reports `clientWidth` / `clientHeight` like
`getSize()`, not the observer's content box. On `document.documentElement` (`<html>`, its default target) it also follows
a `window` `resize`, and so does `ScreenPlugin` on the root of the game: that event comes before the picture of the
frame. A change of ratio with no change of size (browser zoom, a window moved to another monitor) is followed too,
with a `matchMedia` query on the current ratio. `ScreenPlugin` does not send the renderers a size and a `dpr` equal
to the last ones.

When the element of a game changes its size, a game with a canvas (a mounted renderer of kind `surface`) takes it at
its next picture: it is one picture late, and never empty. While no picture is made, as with a loop that only
`engine.advance()` runs, the last picture stays, at its old size. A game with no canvas, as one drawn with HTML layers
only, does not wait: it takes the size before the browser paints, with or without a picture. The collider overlay is a
canvas while it is shown. A game with no render host waits too. A `resize` of the window reaches the root of the game
in the same picture. The callback of your own provider is applied at once.

## Async context

`useScreen()` follows the same async-context rules as all GWEN composables.
**Call it during the synchronous setup phase** — the returned reference works anywhere:

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";
import { useScreen } from "@gwenjs/renderer-core";

const Position = defineComponent({
  name: "DocsScreenStartPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const screen = useScreen("main");
  const pos = useComponent(Position);
  async function loadAssets(): Promise<void> {
    await Promise.resolve();
  }
  onStart(async () => {
    await loadAssets();
    pos.x = screen.pixels.width / 2;
  });
});
```

See [Async Context](/advanced/async-context) for details.

## A game in a part of a page

The game has the size of its root, not the size of the window. Size the root with CSS.

An app of `@gwenjs/app` draws in `body`. In your own `index.html`:

```css
html { height: 100% }
body { margin: 40px; height: calc(100% - 80px) }
```

A page that starts the engine itself passes its own element as `container`:

```css
#game { width: 400px; height: 300px }
```

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { RenderHostPlugin, ScreenPlugin } from '@gwenjs/renderer-core'

declare const engine: GwenEngine

await engine.use(RenderHostPlugin({ container: document.getElementById('game')! }))
await engine.use(ScreenPlugin())
```

Each engine follows its own root: two games on one page each get their size. A root in `display: none`
is 0 by 0, then gets its size when it is shown.

When the root is `body` and it writes no height, the game takes the room that `body` has in the window, whatever `body` holds. The margins and borders of `body` are taken off, and the margins, borders and padding of `<html>`. The padding of `body` stays: the game fills it. A canvas of `createCanvasBox` in this `body` has that height too. A `body` with its own height (a value, `100%`, `min-height`) keeps it. A `body` of width 0 takes the width of `<html>`. `RENDERER:ROOT_NO_SIZE` still warns while `body` itself has a side of 0.

## The root needs a size

Renderers mount into one element: `document.body`, or the `container` of `RenderHostPlugin`. Their layers are absolute and fill it, so they add nothing to its height: an element that holds only layers has a height of 0, and nothing is drawn. The page GWEN makes gives `body` the size of the window.

In development, a root that holds layers and has a width or a height of 0 gets one console warning, `RENDERER:ROOT_NO_SIZE`. It names the element, the side and the CSS to add:

```css
/* document.body */
html, body { height: 100%; margin: 0 }

/* your own element: works when its parent has no height */
#game { height: 100dvh }
```

The check waits about 2 seconds on screen, so a size that a stylesheet or a script gives just after the start stays silent. A hidden tab and a `display: none` panel are waited for. A `body` with text has a height, so it gets no warning.

## Error reference

| Code | When | Fix |
|---|---|---|
| `RENDERER:SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE` | Browser without `ResizeObserver`, or Node.js without a `screenSizeProvider` service | Provide `screenSizeProvider` from a runtime plugin and declare that plugin in `plugins` |
| `RENDERER:SCREEN_VIEWPORT_NOT_FOUND` | `useScreen('unknown')` for an unregistered id | Check the id or declare the viewport in `gwen.config.ts` |
| `RENDERER:ROOT_NO_SIZE` | Development warning: the root holds layers and has a width or a height of 0 | Add the CSS the message gives |
