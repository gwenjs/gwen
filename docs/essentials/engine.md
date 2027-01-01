---
title: The Engine
description: Configuring the GWEN engine with gwen.config.ts and accessing it at runtime.
---

# The Engine

The **GWEN engine** is the runtime that boots your game, loads WASM, manages scenes, and runs your systems each frame. Configuration happens in **`gwen.config.ts`** at build time — you never bootstrap the engine manually.

::: info Import required
`useEngine` is not auto-imported. Import it explicitly when you need direct engine access:
```ts check
import { useEngine } from '@gwenjs/core'
```
:::

## Build Configuration

Use `defineConfig()` from `@gwenjs/app` to declare modules and engine options:

```ts check
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d()],
  engine: {
    maxEntities: 10_000,
  },
})
```

This file is processed at build time by the Vite plugin.

The generated bootstrap imports `@gwenjs/core/wasm/<variant>/factory`, or `@gwenjs/core/wasm/<variant>-dev/factory` under `vite dev`. In dev the binary is served next to that module. A build emits the binary as a hashed asset. `engine.maxEntities` sizes the WASM engine.

`@gwenjs/core` also ships a checked core for each variant, at `@gwenjs/core/wasm/<variant>-dev` (`opt-level=1`, debug assertions and overflow checks on). The dev server (`vite dev`) loads it. `vite build` always loads the release binary, whatever the mode. A missing `-dev` folder fails with a Vite resolve error: run `pnpm build:wasm` to produce it.

## Config Reference

| Property | Type | Description |
|---|---|---|
| `modules` | `GwenModuleEntry[]` | Modules to activate: the call of a module (e.g. `[physics2d()]`) |
| `engine.maxEntities` | `number` | Max simultaneous entities (default `10_000`) |
| `engine.targetFPS` | `number` | Limit of pictures per second, in the variable and the fixed loop. `0` = no limit. Default `0`, or `60` with `loop: 'external'` |
| `engine.variant` | `'light' \| 'physics2d' \| 'physics3d'` | WASM variant to load |
| `engine.loop` | `'internal' \| 'external'` | Game loop mode (default `'internal'`) |
| `engine.maxDeltaSeconds` | `number` | Max delta time per frame (default `0.1`) |
| `engine.physicsHz` | `number` | Fixed simulation rate in Hz. `0` = variable dt. Default `60`, or `0` with `loop: 'external'` |
| `engine.maxCatchupSteps` | `number` | Max fixed steps per real frame. Default `Math.max(2, Math.ceil(physicsHz / 15))` (`4` at 60 Hz), or `2` with `loop: 'external'` |
| `engine.debug` | `boolean` | Enable global debug mode |
| `vite` | `object` | Static Vite config extension |
| `hooks` | `Partial<GwenBuildHooks>` | Build-time hook subscriptions |
| `plugins` | `GwenPlugin[]` | Direct plugin registration (escape hatch) |

## Config layering

Later layers win.

| Layer | Source | What it sets |
|---|---|---|
| L0 | Package defaults (`defaults` on the module; `ENGINE_DEFAULTS` from `@gwenjs/schema` for `engine`) | Starting values for that module's section |
| Derived | `engine.variant` | A default under L1, chosen from the modules you list. With `@gwenjs/physics2d` or `@gwenjs/physics3d` listed, a different variant is `APP:CONFIG_CONFLICT`. Otherwise the value in the file wins |
| L1 | The matching section in `gwen.config.ts` | Your values, over L0 |

Vite is a separate stack. The GWEN base comes first, then extenders registered by modules, then your `vite` key last.

| Merge | Rule |
|---|---|
| Plain objects | Deep merge |
| Arrays | The higher layer replaces the array |
| `undefined` | The lower value stays |
| Other values | The higher value is kept, including the same object reference |

| Code | Example |
|---|---|
| `APP:CONFIG_INVALID` | `[GWEN] Invalid gwen.config:` then `"engine" expected an object, received null` |
| `APP:CONFIG_CONFLICT` | The invalid line adds ` (conflicts with @gwenjs/app)` |
| `APP:CONFIG_LOAD_FAILED` | `[GWEN] No gwen.config.ts (or .js / .mjs / .cjs) found in <cwd>.` and `See https://gwenjs.github.io/gwen/api/errors#app-config-load-failed (APP:CONFIG_LOAD_FAILED)` |
| `CORE:INVALID_CONFIG` | `Invalid config "maxEntities": -1.` |

Sources: `packages/app/src/app.ts:270`, `packages/app/src/config.ts:79-91`, `packages/app/src/config.ts:93-99`, `packages/vite/src/index.ts:287-324`, `packages/app/src/app.ts:330-332`, `packages/app/src/app.ts:436`, `packages/app/src/merge.ts:21-22`, `packages/app/src/config-error.ts:14-22`, `packages/app/tests/config-layering.test.ts:128-130`, `packages/app/tests/config-layering.test.ts:133-138`, `packages/app/tests/config-layering.test.ts:541-549`, `packages/app/tests/config-layering.test.ts:154-157`, `packages/app/src/config-loader.ts:204-209`, `packages/app/tests/config-loader.test.ts:123-126`, `packages/core/src/engine/config-error.ts:30`, `packages/core/tests/engine/config-validator.test.ts:33`.

## Extending Vite

GWEN manages your Vite configuration — no `vite.config.ts` needed. Use the `vite` field for static config:

```ts check
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  vite: {
    resolve: {
      alias: { '~assets': '/src/assets' },
    },
  },
})
```

For programmatic or conditional config, compute the value first, then give it to `vite`:

```ts check
import { defineConfig } from '@gwenjs/app'

const folders = ['assets']
const alias = Object.fromEntries(folders.map((name) => [`~${name}`, `/src/${name}`]))

export default defineConfig({
  vite: { resolve: { alias } },
})
```

In a module, use [`kit.extendViteConfig`](/advanced/vite-config#from-a-module) instead.

## Accessing the Engine at Runtime

Inside a system or actor factory, call `useEngine()` to get the raw engine instance. This is rarely needed — composables like `useQuery`, `useService`, and `useHook` cover most use cases.

```ts check
import { useEngine } from '@gwenjs/core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const DebugSystem = defineSystem(() => {
  const engine = useEngine()

  onUpdate(() => {
    const stats = engine.getStats()
    console.log(`FPS: ${stats.fps}, frame: ${stats.frameCount}`)
  })
})
```

## Engines on one instance

Under `wasmInstance: "shared"`, two engines can run on one WASM instance. `@gwenjs/core` defaults to `auto` (`packages/core/src/engine/wasm-bridge.ts:528`). Each engine owns its entities, its physics world, and its path buffers. A path written by one engine is not the path the other engine reads.

`jsUrl` is the URL of `gwen_core_factory.js`. `init()` with `jsUrl` or `wasmUrl` on an already initialised bridge rejects `CORE:WASM_LOAD_ERROR`.

They still share three things:

- The linear-memory budget. One instance has one `WebAssembly.Memory`. Every engine of that instance allocates from it. `wasmMemoryBytes` is the size of that memory.
- The allocator. One allocator serves every engine of the instance.
- The fault domain. A trap leaves the shared instance's memory in an unknown state. A trap poisons every engine of that shared instance with `CORE:WASM_PANIC`. The next engine gets a new instance.

## Several engines per page or process

`wasmInstance` selects the WASM instance (`packages/core/src/engine/wasm-bridge.ts:528`).

| Mode | Behaviour |
| --- | --- |
| `shared` | One instance per compiled module. Engines of that module share its linear memory. |
| `isolated` | One instance per engine, with its own linear memory (`packages/core/src/engine/wasm-instance-provider.ts:144`). |
| `auto` (default) | The first engine of a module goes on that module's pool instance, the one `shared` uses (`packages/core/src/engine/wasm-instance-provider.ts:240`). Each later engine gets its own instance while fewer than `wasmIsolatedBudget` isolated instances are live in the page or process (`packages/core/src/engine/wasm-instance-provider.ts:241`, `:243`). Past the budget, or on a `RangeError` or a thrown value that is not an `Error`, it joins the pool (`packages/core/src/engine/wasm-instance-provider.ts:241`, `:248`). `engine.wasmInstance` is the resolved placement, `"shared"` or `"isolated"` (`packages/core/src/engine/engine-types.ts:504`). |

`createEngine` from `@gwenjs/core` defaults to `auto` (`packages/core/src/engine/wasm-bridge.ts:528`). Breaking change: engines 2..K of a module each get their own instance until `wasmIsolatedBudget` (16, `packages/core/src/engine/wasm-instance-provider.ts:162`), then join the pool; the first fallback logs one warning per reason. `createEngine` from `@gwenjs/core/node` defaults to `isolated` (see [Headless / server](#headless-server)).

`wasmIsolatedBudget` is an integer >= 0, else `CORE:INVALID_CONFIG` (`packages/core/src/engine/engine-config-validator.ts:124`). The default is 16 (`packages/core/src/engine/wasm-instance-provider.ts:162`). `0` puts every engine on the pool (`packages/core/src/engine/wasm-instance-provider.ts:213`). A running engine never moves (`packages/core/src/engine/wasm-bridge.ts:535`). `auto` never allocates an instance to test capacity (`packages/core/src/engine/wasm-instance-provider.ts:240`). `LinkError` and `CompileError` are not a fallback: they reject `CORE:WASM_LOAD_ERROR` (`packages/core/src/engine/wasm-instance-provider.ts:199`). When an engine joins the pool, the engine logger writes one warning per reason (`budget` or `capacity`) per page or process, with payload `{ reason, mode: "auto", isolatedLive, cause? }` (`packages/core/src/engine/engine-factory.ts:22`, `packages/core/src/engine/wasm-instance-provider.ts:168`).

Under `auto`, the engines on the pool share one fault domain: a trap poisons them all with `CORE:WASM_PANIC`. Isolated engines are not registered with the pool, so they are not poisoned (`packages/core/src/engine/wasm-bridge.ts:537`).

Browser `isolated` is supported. Three Playwright projects gate it: Chromium, Firefox and WebKit (`packages/core/playwright.config.ts:21-23`). They run `packages/core/tests/browser/isolation.pw.ts` and `packages/core/tests/browser/capacity.pw.ts`. The browser default is `auto`. On iOS devices, pass `wasmInstance: "shared"`. iOS is not in CI.

Measured capacity:

| Browser | Version | Measured limit | Date |
| --- | --- | --- | --- |
| Chromium | 153.0.8010.12 | 123 isolated engines created. The 124th rejects `CORE:WASM_CAPACITY_EXHAUSTED`, with one shared engine created first (`packages/core/tests/browser/capacity.pw.ts:46`). | 2026-10-30 |
| Firefox | 155.0 | 998 isolated engines created. The 999th rejects `CORE:WASM_CAPACITY_EXHAUSTED`. The thrown value is not an `Error`; `packages/core/src/engine/wasm-instance-provider.ts:58` maps it. | 2026-10-30 |
| WebKit | 26.6 | No limit observed up to 500 isolated engines: 500 distinct memories, no crash. The test loop stops at 500 and never probes further (`packages/core/tests/browser/capacity.pw.ts:142`). | 2026-10-30 |
| Node 22 | — | About 10 GiB of virtual memory per instance with the trap handler on. Budget with `ulimit -v`. | — |

The browser values come from CI run 41059346720 (ubuntu-latest, Playwright 1.63.0, job `Browser WASM (Playwright)`). They are measured values on one runner and one date. They are not guarantees. Browser versions change them.

A manual run, not in CI, saw the WebKit page process die at about 13,575 to 14,600 instances. That is an observation, not a limit, and not a guarantee.

Firefox on ARM64 Android reserves room for 75 huge memories (SpiderMonkey source); this is unmeasured.

The default budget of 16 (`packages/core/src/engine/wasm-instance-provider.ts:162`) comes from WebKit 26.6 medians in CI run 41061814726: 0.492 milliseconds per step for engines 1-8, 0.5 milliseconds for engines 9-16 (+1.6 %), no cliff up to 16. It is the largest count measured without slowdown. It is at least 4x below the smallest documented cap, Firefox ARM64 Android (about 75, documented from source, not measured). The measured caps are Chromium 123 and Firefox 998. It is not a guarantee. Override it with `wasmIsolatedBudget`.

When `glue.initSync` throws a `RangeError` or a value that is not an `Error`, `initWasm` throws `CORE:WASM_CAPACITY_EXHAUSTED` in `shared` and `isolated` (`packages/core/src/engine/wasm-instance-provider.ts:58`). In `auto`, the engine joins the pool instead. It rejects only when the pool instance itself cannot be created, with `mode "auto"` (`packages/core/src/engine/wasm-instance-provider.ts:198`). The fallbacks are `wasmInstance: "shared"`, `wasmInstance: "auto"`, fewer engines per process, or worker threads.

When the capacity code is thrown, the shared engine created first keeps working. `capacity.pw.ts` asserts that it still advances (`packages/core/tests/browser/capacity.pw.ts:74`, `:92`) and that a second shared engine initialises after the rejection (`packages/core/tests/browser/capacity.pw.ts:75`, `:93`).

```ts check
import { createEngine } from '@gwenjs/core'

const room = await createEngine({ variant: "physics2d", wasmInstance: "isolated" });
const lobby = await createEngine({ variant: "physics2d", wasmInstance: "auto", wasmIsolatedBudget: 4 });
```

## Frame Stats

`engine.getStats()` returns live performance metrics:

| Field | Type | Description |
|---|---|---|
| `fps` | `number` | Smoothed frames per second from the raw frame duration |
| `rawFrameTime` | `number` | Uncapped, unscaled frame duration in seconds |
| `frameCount` | `number` | Completed frames. In fixed mode, one per simulation step |
| `deltaTime` | `number` | Last step in seconds, after the cap and `timeScale` |
| `entityCount` | `number` | Alive entities at the time of the call |
| `budgetMs` | `number` | Frame budget in ms (`1000 / targetFPS`, or `1000 / 60` with `targetFPS: 0`) |
| `wasmMemoryBytes` | `number` | WASM linear memory in bytes. Omitted when the bridge has no memory |
| `phaseMs` | `object` | Per-phase timings in ms. Present only when `__GWEN_DEV__` and `debug` are both true |
| `overBudget` | `boolean` | Present only with `phaseMs`. `true` when `phaseMs.total` exceeds `budgetMs` |

`deltaTime` is in seconds. A fresh engine reports `frameCount` `0`. One `advance(1 / 60)` reports that step as `deltaTime`.

```ts run
import assert from "node:assert/strict";

const before = engine.getStats().frameCount;
await engine.advance(1 / 60);
const stepped = engine.getStats().deltaTime;
const after = engine.getStats().frameCount;
assert.equal(before, 0);
assert.equal(stepped, 1 / 60);
assert.equal(after, 1);
```

For external loop mode (`engine.loop: 'external'`), advance frames manually with `engine.advance(delta)`:

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine
declare const delta: number

engine.advance(delta)  // tick one frame with the given delta (seconds)
```

## Units {#units}

A transform is in world units. Angles are radians. Time is seconds.

In 2D, one world unit is one CSS pixel when the camera zoom is 1. At zoom `z`, one world unit is `z` pixels. `zoom` is pixels per world unit, so a camera at zoom 2 shows half as many world units across the viewport. A pixel offset of `d` from the centre of the viewport is `d / zoom` world units: [`screenToWorld`](/api/renderer-core#screentoworld) does that conversion.

In 3D, one world unit is one metre.

A plugin that reads or writes a transform uses world units. A plugin whose library works in another unit converts inside itself and never exposes that unit. `physics2d` is the example: it simulates in world units, never converts a value you pass or read, and its `pixelsPerMeter` option (default 50) tells the solver how many world units are one metre. See [World units](/api/physics2d#world-units).

## Loop Modes

GWEN supports three loop configurations, set via `engine.loop` and `engine.physicsHz` in `gwen.config.ts`.

With the internal loop, a `defineConfig` game draws at the rate of the screen and runs 60 steps a second. The fixed timestep is the default: `physicsHz` is `60`, `targetFPS` is `0` (no limit) and `maxCatchupSteps` is `4`. To limit the drawing, write `targetFPS: 60`. To go back to one update per picture, at most 60 a second, write `targetFPS: 60, physicsHz: 0`. With `loop: 'external'` the defaults are `targetFPS` 60, `physicsHz` 0 and `maxCatchupSteps` 2. `createEngine` keeps its own defaults: `physicsHz` 0, `maxCatchupSteps` 2, and `targetFPS` 60, or 0 when `physicsHz > 0`.

For a jump or a shot, read the press, not the hold: `isJustPressed` of a key (`useKeyboard`), `isJustTriggered` of an action (`useAction`). Both come from `@gwenjs/input`. A press shorter than a step gives it true and `isPressed` false at the next step. To walk, `isPressed` is right.

### Internal loop (default)

The framework calls `requestAnimationFrame` internally. `onUpdate` receives a fixed `1 / 60` and runs 0, 1 or several times per picture. With `physicsHz: 0` it runs once per picture, with a variable `dt`. `engine.start()` throws `GwenError` `CORE:WASM_NOT_INITIALIZED` when the WASM bridge is not active, and it does not schedule a frame. `start()`, `startExternal()`, and `advance()` throw `GwenEngineStateError` (`CORE:INVALID_STATE_TRANSITION`) on an illegal lifecycle call. `use()` and `unuse()` are allowed in `idle` and `running` only. They reject with `GwenEngineStateError` in `starting`, `stopping`, `stopped`, and `faulted`. A stopped engine is final: it cannot take new plugins. A fatal error moves the engine to `faulted` and does not call `stop()`. Only the first `stop()` runs teardown. `stop()` is not re-entrant-blocking: a `stop()` called while teardown runs returns immediately. To know when teardown has finished, watch `engine:state-change` to `stopped`. `stop()` then runs, in this order: the `engine:stop` hook, each plugin `teardown` in reverse install order, clearing hooks, clearing isolation, clearing this engine's WASM modules, disposing disposables, disposing the owned WASM bridge, disposing the error policy, then the state `stopped`. When you pass `_bridge`, call `bridge.dispose()` after `stop()`. `stop()` disposes the WASM bridge it owns. After an owned bridge is disposed, every bridge call that reaches WASM throws `CORE:ENGINE_DISPOSED`; `isActive()` returns false. Plugin `teardown` must be idempotent with work already done on `engine:stop`. Services provided through the `engine` argument of `setup()` are removed before its `teardown`. A `provide` on a captured engine, or `useEngine().provide(...)` inside `setup`, is not removed. A `faulted` engine stays `faulted`.

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  engine: { loop: 'internal' },
})
```

### External loop

Set `loop: 'external'` when you control the frame loop yourself — for example inside a custom renderer, a test harness, or a server-side simulation.

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  engine: { loop: 'external' },
})
```

The framework calls `engine.startExternal()` instead of `engine.start()`. Drive frames manually:

```ts check
// your loop
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine
declare function getDelta(): number

function tick(dt: number) {
  engine.advance(dt) // seconds
  requestAnimationFrame(() => tick(getDelta()))
}
```

### Fixed timestep

A non-zero `physicsHz` (`60` by default with the internal loop) enables a fixed-step accumulator loop. `onUpdate` always receives `1 / physicsHz` as `dt`, regardless of actual frame pacing. `maxCatchupSteps` defaults to `Math.max(2, Math.ceil(physicsHz / 15))`: `4` steps per picture at 60 Hz.

The fixed step copies the history of the transforms and keeps it in memory. That cost follows `maxEntities`: a lower `maxEntities` lowers it. At 15 pictures a second or less the game slows down (15 pictures: 52.5 steps a second). A higher `maxCatchupSteps` avoids it. A game whose step costs more than one picture of a 60 Hz screen draws less often: `maxCatchupSteps: 2` or `physicsHz: 0` helps.

```ts check
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  engine: {
    physicsHz: 120, // 120 fixed steps per second
  },
})
```

The accumulator pattern:
1. Each display frame, elapsed time accumulates. `advance(dt)` adds `dt` to the same accumulator.
2. For each `1 / physicsHz` seconds accumulated, one simulation step fires, up to `maxCatchupSteps`.
3. Whole steps still left after that cap are dropped.
4. One `engine:render(alpha)` runs after those steps, including when no step ran. `alpha` is the leftover fraction of a step, in `[0, 1)`, and ignores `timeScale`.

### Interpolation

With `physicsHz > 0`, each fixed step stores a 2D history sample after `update_transforms` and before `engine:update`. `engine.frame` is the same object for the life of the engine.

`engine.frame.alpha` is the value passed to the latest `engine:render`. It is `1` when `physicsHz` is `0`, and the leftover fraction of a step otherwise. `engine.frame.rendering` is true only while those handlers run.

A renderer reads the render pose of an entity from the `transform:2d` service, which every core engine provides. `track` once, at spawn or follow time, and keep the ref. `read` writes into a sample you own and allocates nothing, so hoist `out`.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine
declare const entityId: EntityId
declare function draw(x: number, y: number, rotation: number): void

const transform = engine.inject('transform:2d')
const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }
const ref = transform.track(entityId)

engine.hooks.hook('engine:render', () => {
  if (!transform.read(ref, out)) return
  draw(out.x, out.y, out.rotation)
})
```

Inside `engine:render`, `read` interpolates at `engine.frame.alpha`. Outside it, `read` returns the latest committed pose. It returns false, and leaves `out` untouched, when the ref was released, its entity was destroyed, the entity has no transform, the history is not committed yet, or the engine stopped. `release(ref)` is idempotent. A ref is opaque: it is not a slot index, and it only reads on the engine that tracked it.

`track` throws `CORE:TRANSFORM_REF_INVALID` for a destroyed entity (`dead-entity`) and after `stop()` (`engine-stopped`). `read` throws it for a ref tracked on another engine (`foreign-engine`). A ref never reads through a reused slot: `entity:destroy` invalidates every ref of that slot.

`has(entity)` tells whether `entity` is alive and has a 2D transform right now. It needs no ref and no `track`, and it starts no history commit. At `physicsHz: 0` it is already true while `read` is still false, before the first history commit. It is false for a destroyed or stale id, an id past the entity capacity, and after `stop()`. It ignores dormancy, like `read`. It throws `CORE:INVALID_ENTITY_ID` for a non-bigint id.

A teleport flag, or a previous sample with no transform, copies the current sample. A pool reuse snaps both history buffers to the pose of the reused actor's own node and of its child nodes, 2D and 3D, with the teleport flag set, so no render reads the previous life. A sibling of the reused node is not snapped: it follows its parent at the next update.

A change of sign of a local scale, on any axis, sets the teleport flag too, on the node and its whole subtree, 2D and 3D, for one commit. It does so only for a flip: a plain `teleport` of a parent does not flag its children.

`useTransform().world` uses the same pose for `x`, `y`, `rotation`, `scaleX`, and `scaleY` during render when the history pair is published and the current slot has a transform. `worldRaw` always reads the raw world cache. `z` stays `0` on both. Under a parent, a mirror is a negative `scaleY`: read it with `rotation`, because a parent at `scaleTo(-1, 1)` gives a half turn and `scaleY` `-1`, the same picture. The skew from a rotated, non-uniform parent is not in it. `teleport(x, y)` sets the local position and marks the next history commit, so the following renders snap instead of blending.

The sample stored on a step does not include the `engine:update` writes of that same step. Those writes are published on the next step. A render at `alpha` 0 copies the previous sample. That is the one-step lag.

`createEntity()` allocates a wasm entity. `destroyEntity` calls `delete_entity`, which removes the transform node and zeroes its history slot, and emits `entity:destroy`. The slot reads false at once. Release the ref of a destroyed entity, or let `entity:destroy` invalidate it.

`physicsHz === 0` allocates no history buffer until the first `track`. After that, each frame commits the history right after `update_transforms`, and the buffers exist from the next frame: a ref reads false until then. `alpha` stays `1`, and `read` equals `worldRaw` inside `engine:render`. A game that never tracks a ref pays nothing.

A new entity shows its own place or nothing, never the place of the entity that had its slot before. An entity created under a hold is drawn at its place from the next picture, and stays there until the hold ends.

### 3D transforms

Every core engine provides `transform:3d`.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine
declare const entityId: EntityId
declare function draw(x: number, y: number, z: number): void

const transform = engine.inject('transform:3d')
const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 }
const ref = transform.track(entityId)

engine.hooks.hook('engine:render', () => {
  if (!transform.read(ref, out)) return
  draw(out.x, out.y, out.z)
})
```

`read` allocates nothing. Inside `engine:render` it interpolates position and scale at `engine.frame.alpha`, and the quaternion with a normalised lerp on the shorter arc. Outside `engine:render` it returns the latest committed pose. It returns false, and leaves `out` untouched, when the ref was released, its entity was destroyed, the slot has no 3D node, the history is not committed yet, or the engine stopped.

`has(entity)` tells whether `entity` is alive and has a 3D transform right now. It needs no ref and no `track`, and it starts no 3D history commit. At `physicsHz: 0` it is already true while `read` is still false, before the first 3D history commit. It is false for a destroyed or stale id, an id past the entity capacity, and after `stop()`. It ignores dormancy, like `read`. It throws `CORE:INVALID_ENTITY_ID` for a non-bigint id.

`useTransform3D()` writes the local pose of the current actor and keeps a 3D node that is already there. `teleport` marks the next sample so the following render snaps. A change of sign of a local scale axis does so for the node and its subtree, as in 2D: that step does not glide. `world` is the interpolated pose during `engine:render` when `physicsHz > 0` and the slot has a node. Otherwise it is the raw world pose, or the identity when there is no node. One object is shared by every `useTransform3D()` handle of the engine. The next `world` read of any actor overwrites it. Copy the fields you keep.

The 3D history is committed on the first `track`, in either mode. `useTransform3D()` also asks for it while `physicsHz > 0`, so `world` can interpolate with no tracked ref. At `physicsHz === 0` the buffers appear on the frame after `track`, and `read` is false until that frame. A game that never tracks a ref, and never calls `useTransform3D()` while `physicsHz > 0`, allocates no 3D buffer. At `physicsHz === 0`, `read` returns the pose committed at the start of the frame, before `engine:update`, so it does not include that frame's `engine:update` writes, while `useTransform3D().world` does.

In 3D too, a new entity shows its own place or nothing, never the place of another one. Created under a hold, it is drawn at its place from the next picture, and stays there until the hold ends.

A surface renderer `renderViews` callback still receives `1`. This page does not change that call.

`engine.timeScale` scales the step `dt` only. A `timeScale` of `0.5` halves simulation speed and leaves `alpha` unchanged. There is no `pause()` and no `paused` state. `timeScale` of `0` makes the step `dt` `0`. The state does not change.

A never-started engine is already `idle`. After `startExternal()`, the state is `running`. Neither step changes it.

```ts run
import assert from "node:assert/strict";

assert.equal(engine.state, "idle");
engine.timeScale = 0;
await engine.advance(1 / 60);
const frozen = engine.getStats().deltaTime;
assert.equal(frozen, 0);
assert.equal(engine.state, "idle");
```

```ts run
import assert from "node:assert/strict";

await engine.startExternal();
engine.timeScale = 0;
await engine.advance(1 / 60);
const scaled = engine.getStats().deltaTime;
assert.equal(scaled, 0);
const startedState = engine.state;
assert.equal(startedState, "running");
```

::: info Determinism
With `physicsHz > 0`, every simulation step runs with the same `dt`. Two runs reach the same world state when every fixed step receives the same inputs in the same order, starting from the same configuration, on the same GWEN version, WASM variant and browser or runtime. To control steps exactly, drive the loop yourself with `engine.advance(1 / physicsHz)`. GWEN 1.0 makes no determinism guarantee across browsers, operating systems or CPUs, and none for the variable-dt loop (`physicsHz: 0`). Reading `performance.now()`, `Date.now()` or `Math.random()` inside a system breaks reproducibility. GWEN 1.0 has no built-in world snapshot or save/restore.
:::

::: info Multiplayer (1.0)
Networked play is not part of GWEN 1.0. Transport, prediction, and interest management stay future plugins. In Node, the only supported loop is `startExternal()` followed by `advance(dt)`. `start()` and its `setTimeout` fallback are not a supported server loop.

These are 1.0 targets. A line marked Target is not true on this tree.

1. The engine starts in Node with no DOM globals, from bytes or a compiled module, for the light, 2D, and 3D variants.
2. `startExternal()` plus one `advance(1 / physicsHz)` runs one fixed step and one render. `engine:afterTick` runs once per step, and `frameCount` counts those steps. `advance(dt)` accumulates on the same clock as `start()`.
3. With `physicsHz === 0`, `advance(dt)` runs one step. Its `dt` is the caller value, capped by `maxDeltaSeconds` and scaled by `timeScale`, and it does not come from the wall clock. With `physicsHz > 0`, the capped caller value is added to the accumulator and each step uses `1 / physicsHz` scaled by `timeScale`.
4. Target (#59): several engines in one process share no runtime state, and `stop()` on one engine leaves the others running. The bridge does not store a glue module on `globalThis`.
5. A fatal error moves only that engine to `faulted`.
6. Global error handlers are optional. Core installs none unless `window` exists.
7. Determinism is not guaranteed. The Determinism note on this page says so (#84).
8. Running out of entity capacity throws `GwenWasmError` with code `CORE:ENTITY_LIMIT_REACHED`. The bridge stays usable. The WASM module does not trap.

1.0 does not provide lockstep, rollback, a world snapshot, tick-indexed input, or an `advance(dt, inputs)` overload. Two peers on different platforms may diverge.
:::

## Headless / server

The engine runs in Node with no DOM. The only supported server loop is `startExternal()`, then `advance(dt)` once per tick, then `stop()`. The Multiplayer (1.0) note above names the same loop.

Import from `@gwenjs/core/node`. The import is the declaration that the code runs in Node. Nothing is sniffed at runtime. No option is needed.

The main entry never reads files.

```ts check
import { createEngine, loadGwenModule } from "@gwenjs/core/node";

async function runServer(): Promise<number> {
  await loadGwenModule("light");
  const engine = await createEngine();
  try {
    await engine.startExternal();
    for (let i = 0; i < 10; i++) await engine.advance(1 / 60);
    return engine.frameCount;
  } finally {
    await engine.stop();
  }
}
```

`createEngine()` uses the `light` variant. Pass `variant: "physics2d"` or `"physics3d"` for the others. The packaged glue and binary are found for you. Nothing is fetched.

- Each engine gets its own WASM instance and linear memory. `wasmInstance` defaults to `"isolated"`.
- `loadGwenModule(variant)` compiles the binary once per variant and returns the same `WebAssembly.Module` on every call. Calling it first, as above, moves the compile cost to boot.
- Your sources win. A `glue` or `jsUrl` you pass replaces the default glue. A `wasmBytes`, `wasmModule` or `wasmUrl` you pass replaces the default binary. Each side is filled only when you left it empty, so the defaults never cause a two-source error.

The suite runs on Node 22. Bun and Deno with Node compatibility are not tested.

In a Vite SSR build, keep `@gwenjs/core` external. If the build bundles it, the server looks for `wasm/` relative to the bundled file instead of inside `@gwenjs/core`, does not find it, and fails with `CORE:WASM_LOAD_ERROR`. Vite keeps a dependency installed in `node_modules` external by default. A linked workspace package is bundled by default: force it with `ssr.external: ["@gwenjs/core"]`, which also takes priority over a `noExternal` entry. When `ssr.noExternal` covers `@gwenjs/core`, the plugin logs a warning at config time. The build still succeeds. The warning applies to `vite build --ssr`, not to the dev server.

To control every source yourself, use the low-level `setupGwen` from `@gwenjs/core`. Read the `.wasm` bytes from the packaged binary. Pass them with the pre-imported glue. Nothing is fetched.

```ts check
import { readFile } from "node:fs/promises";
import { setupGwen } from "@gwenjs/core";
import type { GwenCoreGlueFactoryModule } from "@gwenjs/core";

async function runServer(glue: GwenCoreGlueFactoryModule): Promise<number> {
  const wasmBytes = await readFile(glue.wasmUrl);
  const engine = await setupGwen({ variant: "light", glue, wasmBytes, wasmInstance: "isolated" });
  try {
    await engine.startExternal();
    for (let i = 0; i < 10; i++) await engine.advance(1 / 60);
    return engine.frameCount;
  } finally {
    await engine.stop();
  }
}
```

The `GwenCoreGlueFactoryModule` import only types the helper. Real code passes `import * as glue from "@gwenjs/core/wasm/light/factory"` directly.

`wasmInstance: "isolated"` gives each engine its own WASM instance and linear memory. To compile once and share the result, pass `wasmModule: await WebAssembly.compile(wasmBytes)` instead of `wasmBytes`. Use `variant: "physics2d"` or `"physics3d"` with the matching `@gwenjs/core/wasm/<variant>/factory` import.

`engine.loadWasmModule({ name, bytes })` loads a community module in a server with no fetch. Pass `module` for a compiled `WebAssembly.Module`. Pass exactly one of `url`, `bytes` or `module`. Zero or several, or invalid bytes, reject with `CORE:WASM_LOAD_ERROR`. A `url` source is yours to serve: the Vite plugin no longer serves `/wasm/` and no longer copies plugin wasm. Point `url` at `new URL("./x.wasm", import.meta.url)`. The Vite plugin types `getWasmModule("name")` from the `loadWasmModule<T>` calls it finds; see [Typed names](/kit/custom-plugin#typed-names).

### Many rooms on worker threads

Rooms in one thread share one event loop. One room that never returns stops all of them. One thread also uses one core.

Run rooms on worker threads. Each worker has its own event loop and can run on another core. This is a recipe, not a worker-pool API: GWEN adds none.

On the main thread, compile the module once. Start the workers. Post the module to each one.

```ts check
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { loadGwenModule } from "@gwenjs/core/node";

async function startWorkers(rooms: number): Promise<Worker[]> {
  const module = await loadGwenModule("physics2d");
  const workers: Worker[] = [];
  for (let i = 0; i < availableParallelism(); i++) {
    const worker = new Worker(new URL("./room-worker.mjs", import.meta.url));
    worker.postMessage({ type: "init", module, rooms });
    workers.push(worker);
  }
  return workers;
}

async function closeWorkers(workers: Worker[]): Promise<void> {
  await Promise.all(workers.map((worker) => worker.terminate()));
}
```

`room-worker.mjs`, in the worker:

```js
import { parentPort } from "node:worker_threads";
import { setupGwen } from "@gwenjs/core/node";

parentPort.on("message", async ({ module, rooms }) => {
  const engines = [];
  for (let i = 0; i < rooms; i++) {
    engines.push(await setupGwen({ variant: "physics2d", wasmModule: module }));
  }
  // Start each engine with startExternal(), then call advance(dt) on every tick.
});
```

`setupGwen` from `@gwenjs/core/node` defaults to `wasmInstance: "isolated"` (`packages/core/src/node.ts:100`, `:114`). Each room is its own engine, with its own instance and linear memory. One compiled module serves every engine and every worker.

Sizing:

- Start about one worker per CPU. `os.availableParallelism()` gives that number.
- Put several rooms in each worker.
- Workers are for cores and for crash containment. Do not start one worker per room.

Measured cost: 4 workers with 250 `physics2d` rooms each, all built from one module, used about 380 MiB of RSS. Each extra worker added about 10.6 MiB of RSS, measured with 8 workers. These come from local runs on arm64 on 2026-10-19 (ticket #268). The timings are in ticket #268. They are not a guarantee. Measure on your own hardware.

A room that never returns blocks every room of its own worker. Call `worker.terminate()` on that worker. The other workers keep advancing. An integration test covers this.

For how many isolated engines one process can hold, see [Several engines per page or process](#several-engines-per-page-or-process).

### Limits the host must enforce

`loadWasmModule` rejects a `url` or `bytes` source over `maxBytes` before `WebAssembly.compile` (`packages/core/src/engine/wasm-module-runner.ts:225`, `packages/core/src/engine/wasm-module-runner.ts:252`). The default is `16 MiB` (`16777216` bytes) (`packages/core/src/engine/wasm-module-runner.ts:83`). A `module` source is already compiled and is not checked (`packages/core/src/engine/engine-types.ts:74`).

GWEN does not cap `memory.grow`. The load path checks the byte length, then compiles (`packages/core/src/engine/wasm-module-runner.ts:225`, `packages/core/src/engine/wasm-module-runner.ts:252`). It does not limit later growth of the module memory.

GWEN cannot interrupt a call that never returns on the main thread. A module `step` runs directly on that thread (`packages/core/src/engine/wasm-module-runner.ts:419`).

Run a module you do not trust in a worker and call `worker.terminate()` on it. See [Many rooms on worker threads](#many-rooms-on-worker-threads).

## Limits

Each engine has two hard limits. Both are per engine: a second engine in the same page or process counts its own types and entities. Types: `packages/core/tests/integration-wasm/capacity-limits.test.ts:285`. Entities: each `Engine` builds its own `EntityManager` and `ChunkStore` (`crates/gwen-core/src/engine.rs:54-55`).

### Component types

An engine holds at most `128` component types (`crates/gwen-core/src/ecs/error.rs:9`, `packages/core/src/engine/engine-component-registry.ts:25`). The component mask has 128 bits (`crates/gwen-core/src/ecs/chunk_store.rs:85`). Each distinct component name takes one slot, the first time the engine sees it.

The 129th name throws `GwenComponentLimitError` with code `CORE:COMPONENT_TYPE_LIMIT_REACHED` (`packages/core/src/engine/engine-errors.ts:312-346`). It carries `component`, `owner` (the plugin name, or `null`), `max` and `used`.

`engine.unuse(name)` frees the slots a plugin owns (`packages/core/src/engine/plugin-registry.ts:360-366`). A plugin owns the types it first registers synchronously in `setup`, before its first `await`. A type first registered after an `await` has no owner and stays after `unuse` (`packages/core/tests/integration-wasm/capacity-limits.test.ts:159`). A type that still has live rows, or that a live query references, is kept: `CORE:COMPONENT_TYPE_IN_USE` is handled inside the registry and the type stays (`packages/core/src/engine/engine-component-registry.ts:228-246`).

Read the current use with [`engine.getCapacity()`](/api/core#enginegetcapacity).

### Entities

`maxEntities` is an integer from `1` to `2_000_000` (`crates/gwen-core/src/ecs/error.rs:6`, `crates/gwen-core/src/ecs/chunk_store.rs:233`). The default is `10_000` (`packages/schema/src/engine-config.ts:20`). A value outside that range is refused. `createEngine` and `setupGwen` check it first and throw `GwenConfigError` with code `CORE:INVALID_CONFIG` (`packages/core/src/engine/engine-factory.ts:58`, `packages/core/src/engine/engine-factory.ts:100`, `packages/schema/src/engine-config.ts:141-150`, `packages/core/src/engine/config-error.ts:30`). In `gwen.config.ts` the error is `APP:CONFIG_INVALID` (`docs/api/errors.md:168`). `CORE:INVALID_MAX_ENTITIES` is only the WASM-level guard, reached when you call the raw WASM `Engine::new` (`crates/gwen-core/src/ecs/error.rs:169`, `crates/gwen-core/src/ecs/chunk_store.rs:232-236`).

The engine allocates the slot table at that size when it is created and does not grow it (`crates/gwen-core/src/ecs/chunk_store.rs:228-240`). When every slot is taken, creating an entity fails with `CORE:ENTITY_LIMIT_REACHED` (`packages/core/src/engine/engine-errors.ts:143`).

### Sizing

Pick `maxEntities` as the most entities alive at once, plus a margin. Do not set it to the largest value "just in case": the slot table is allocated whole at creation.

Component data lives in chunks. A chunk holds `1024` rows (`CHUNK_ROWS`, `crates/gwen-core/src/ecs/chunk_store.rs:22`) for one archetype, and is allocated whole when its first row needs it (`crates/gwen-core/src/ecs/chunk_store.rs:1526-1541`). Its size is:

```text
chunk bytes = 1024 × (sum of the lane bytes of the archetype's components) + 8192
```

The `8192` is two `u32` columns of 1024 rows, the entity index and the entity generation. A lane is one, four or eight bytes wide (`crates/gwen-core/src/ecs/chunk_store.rs:176-182`). One component layout may not exceed `512` bytes (`MAX_ROW_BYTES`, `crates/gwen-core/src/ecs/chunk_store.rs:31`, `crates/gwen-core/src/ecs/chunk_store.rs:297`). The store creates at most `4096` archetypes (`MAX_ARCHETYPES`, `crates/gwen-core/src/ecs/chunk_store.rs:25`, `crates/gwen-core/src/ecs/chunk_store.rs:427-431`).

For each archetype that ever held a row, count up to `ceil(n / 1024) + 1` chunks, and at least `1`, where `n` is its live entities. When its last row leaves a chunk, the store keeps one empty chunk for that archetype and reuses it for the next row (`crates/gwen-core/src/ecs/chunk_store.rs:1612-1633`, `crates/gwen-core/src/ecs/chunk_store.rs:2041-2068`). The archetype and its chunks stay until one of its component types is released by `unuse` (`crates/gwen-core/src/ecs/chunk_store.rs:372`). Count every archetype ever reached, including the intermediate ones that successive `addComponent` calls pass through: adding `A`, then `B`, makes an `A` archetype and an `A+B` archetype. Entities that differ by one component are in different archetypes, so a game with many component combinations pays the 1024-row chunk once per combination.

### Generation wrap

An entity id carries a `u32` generation. The engine issues ids from its `EntityManager` (`crates/gwen-core/src/engine.rs:54`, `crates/gwen-core/src/engine/entity.rs:15`). That manager bumps the generation of a slot with `wrapping_add(1)` when it reuses the freed slot (`crates/gwen-core/src/ecs/entity.rs:68`). A stale id is refused when its generation differs from the slot's, before the store is reached (`crates/gwen-core/src/ecs/entity.rs:126`, `crates/gwen-core/src/engine/entity.rs:27`). Slots are not retired. After 2^32 reuses of the same slot, a stale id for that slot matches again. The chunk store keeps a mirror counter, bumped on delete (`crates/gwen-core/src/ecs/chunk_store.rs:584`).

## API Summary

| | |
|---|---|
| `defineConfig(options)` | Build-time framework configuration |
| `useEngine()` | Access raw engine (any engine context) |
| `engine.getStats()` | Live performance metrics |
| `engine.advance(delta)` | Manual frame tick (external loop mode only) |

## Next Steps

- **[Components](/essentials/components)** — Define the data structures your game will use.
- **[Systems](/essentials/systems)** — Write systems to move and update entities.
- **[Scenes](/essentials/scenes)** — Organize your game into distinct states.
- **[Actors](/essentials/actors)** — Create composable, instance-based game objects.
