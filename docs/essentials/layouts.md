---
title: Layouts
description: Persistent UI layers that survive scene transitions — perfect for HUDs, menu bars, and global UI.
---

# Layouts

A **layout** is a persistent layer that lives above all scenes. Unlike scenes (which load and unload), a layout persists across scene transitions. Use layouts for HUDs, menu bars, pause dialogs, and any UI that should survive when you change scenes.

::: info Auto-imports
In a GWEN project, `defineLayout`, `useLayout`, `placeActor`, `placeGroup`, and `placePrefab` are auto-imported — no `import` statement needed.
:::

## Defining a Layout

Use `defineLayout()` to declare a persistent layer. Inside the factory, place actors with `placeActor()`, passing their initial position and props:

```ts check
import { defineActor, definePrefab, defineLayout, placeActor } from '@gwenjs/core/actor'

const HUDActor = defineActor(definePrefab([]), () => ({ setScore: (_n: number) => {} }))
const MinimapActor = defineActor(definePrefab([]), () => {})

export const GameLayout = defineLayout(() => {
  const hud     = placeActor(HUDActor,     { at: [0, 0] })
  const minimap = placeActor(MinimapActor, { at: [700, 16] })
  return { hud, minimap }
})
```

The object returned by the factory becomes `layout.refs` — a typed record of `PlaceHandle` values, one per placed actor.

## PlaceHandle

`placeActor()` returns a `PlaceHandle` with direct access to the placed entity:

| Property / Method | Description |
|---|---|
| `handle.api` | The actor's public API (return value of the actor factory). Inside an open chunk loop, read before the factory ran, it throws [`CORE:ACTOR_SPAWN_PENDING`](/api/errors#core-actor-spawn-pending): read it after the loop |
| `handle.entityId` | The entity's `bigint` ID |
| `handle.moveTo([x, y])` | Set the entity's local position. On a `set.at3d` actor, `moveTo([x, y, z])`: `z` is 0 when you leave it out |
| `handle.despawn()` | Despawn this entity immediately |

```ts run
import assert from 'node:assert/strict'
import { defineActor, definePrefab, defineLayout, placeActor, useLayout } from '@gwenjs/core/actor'

let score = 0
const HUDActor = defineActor(definePrefab([]), () => ({
  setScore: (n: number) => {
    score = n
  },
}))
const MinimapActor = defineActor(definePrefab([]), () => {})

const GameLayout = defineLayout(() => {
  const hud = placeActor(HUDActor, { at: [0, 0] })
  const minimap = placeActor(MinimapActor, { at: [700, 16] })
  return { hud, minimap }
})

await engine.use(HUDActor.plugin)
await engine.use(MinimapActor.plugin)
const layout = await engine.run(() => useLayout(GameLayout, { lazy: true }))
await layout.load()

// Call a method on the HUD actor
layout.refs.hud.api.setScore(100)
assert.equal(score, 100)

// Move the minimap
layout.refs.minimap.moveTo([680, 16])

await layout.dispose()
```

## Placement Options

All `place*` composables accept a second argument with placement options:

| Option | Type | Description |
|---|---|---|
| `at` | `[x, y]` or `[x, y, z]` | Local position, in world units. Default: the `set.at` position, else `[0, 0]`. On a `set.at3d` actor, the default is the `set.at3d` position, and `z` is 0 when you give `[x, y]` |
| `rotation` | `number` | Local rotation in radians. Default: the `set.at` rotation, else `0` |
| `scale` | `number \| [sx, sy]` | Uniform or per-axis scale. Default `1` |
| `parent` | `PlaceHandle` | Parent handle — position is relative to parent |
| `props` | `object` | Props forwarded to the actor, or to the prefab's `init`, at spawn time |

Positions are world units: in 2D one world unit is one CSS pixel at camera zoom 1. See [Units](/essentials/engine#units).

The pose is written before the actor factory. An explicit `at` or `rotation` wins over `set.at`, field by field. Without them, `set.at` stands. `placePrefab` runs the prefab's `init` with `props`. It has no factory: it writes the pose after the rows. See [Start position with `set.at`](/essentials/prefabs#start-position-with-set-at).

The factory reads that pose. Here `at` wins over `set.at`, and the `set.at` rotation stands:

```ts run
import assert from 'node:assert/strict'
import { defineActor, defineLayout, definePrefab, placeActor, useLayout, useTransform } from '@gwenjs/core/actor'

let seen: number[] = []

const SignPrefab = definePrefab([], {
  init: (_, set) => set.at(10, 20, 0.5),
})
const SignActor = defineActor(SignPrefab, () => {
  const { x, y, rotation } = useTransform().world
  seen = [x, y, rotation]
})
const SignLayout = defineLayout(() => ({ sign: placeActor(SignActor, { at: [30, 40] }) }))

await engine.use(SignActor.plugin)
const layout = await engine.run(() => useLayout(SignLayout, { lazy: true }))
await layout.load()

// `at` wins over `set.at`. The `set.at` rotation stands.
assert.deepEqual(seen, [30, 40, 0.5])

await layout.dispose()
```

```ts check
import {
  defineActor,
  definePrefab,
  defineLayout,
  placeActor,
  placeGroup,
} from '@gwenjs/core/actor'

const HUDActor = defineActor(definePrefab([]), (props: { initialScore: number }) => props)
const TimerActor = defineActor(definePrefab([]), () => {})

export const GameLayout = defineLayout(() => {
  const hud = placeActor(HUDActor, {
    at: [0, 0],
    props: { initialScore: 0 },
  })

  // Anchor group — children inherit its transform
  const topBar = placeGroup({ at: [0, 0] })
  const timer  = placeActor(TimerActor, { at: [400, 8], parent: topBar })

  return { hud, topBar, timer }
})
```

## Progressive spawn with `chunkSize`

By default `load()` spawns every placed entity in one pass. A layout with many entities can make that frame slow. Pass `chunkSize` to spread the spawn over several frames:

```ts run
import assert from "node:assert/strict";
import { defineLayout, placeGroup, useLayout } from "@gwenjs/core/actor";

const Tiles = defineLayout(() => ({
  a: placeGroup({ at: [0, 0] }),
  b: placeGroup({ at: [1, 0] }),
  c: placeGroup({ at: [2, 0] }),
  d: placeGroup({ at: [3, 0] }),
  e: placeGroup({ at: [4, 0] }),
}));

const alive = () => engine.getStats().entityCount;
const base = alive();
const layout = await engine.run(() => useLayout(Tiles, { lazy: true, chunkSize: 2 }));

let loaded = false;
const loading = layout.load().then(() => {
  loaded = true;
});
assert.equal(alive() - base, 0);
assert.deepEqual(layout.refs, {});

await engine.advance(1 / 60);
assert.equal(alive() - base, 2);
await engine.advance(1 / 60);
assert.equal(alive() - base, 4);
await Promise.resolve();
assert.equal(loaded, false);

await engine.advance(1 / 60);
assert.equal(alive() - base, 5);
await loading;
assert.equal(loaded, true);
assert.deepEqual(Object.keys(layout.refs), ["a", "b", "c", "d", "e"]);

await layout.dispose();
```

Five entities with `chunkSize: 2` take three frames: two, then two, then one. In general a layout of `m` entities loads in `ceil(m / chunkSize)` frames.

How it works:

- `chunkSize` must be a positive integer. Otherwise `useLayout()` throws a `GwenError` with code `CORE:INVALID_CHUNK_SIZE`, and the message names the value.
- The factory runs once, when you call `load()`. Each `placeActor`, `placePrefab` and `placeGroup` call only records its spawn.
- The recorded spawns run in call order, at most `chunkSize` per frame, in the `engine:before-update` phase. The engine must advance for the load to finish.
- With `chunkSize`, the pose is written when the entity spawns, before its factory.
- `load()` resolves when the last entity is alive. Until then `layout.refs` is `{}` and `layout.active` is `false`.
- A second `load()` while loading returns the same promise. It does not spawn twice.
- Without `chunkSize`, nothing changes: one pass, same entity order.

### Handles inside the factory

While the factory runs, no entity exists yet. Reading `entityId`, `api`, `moveTo` or `despawn` on a handle there throws a `GwenError` with code `CORE:LAYOUT_HANDLE_NOT_SPAWNED`.

You can still pass a handle as `parent`. The parent is read when the child spawns, and spawns run in call order. Place the parent first:

```ts check
import { defineLayout, placeGroup } from '@gwenjs/core/actor'

const GridLayout = defineLayout(() => {
  const grid = placeGroup({ at: [0, 0] })
  const tile = placeGroup({ at: [8, 8], parent: grid }) // grid spawns first
  return { grid, tile }
})
```

If a `parent` is placed after its child, the child's spawn throws the same error and `load()` rejects. See [When a spawn fails](#when-a-spawn-fails).

### Disposing or stopping while loading

`engine.stop()` during a progressive load does the same as `dispose()`, so `load()` never hangs and `engine.stop()` never rejects because of the layout. `dispose()` during a progressive load stops the remaining spawns and destroys the entities that already exist. This holds wherever `dispose()` is called from: between frames, from another `engine:before-update` hook in the same frame, or from inside a spawn (for example an actor setup). In that last case the entity being built is destroyed too. The pending `load()` promise resolves, `layout.refs` stays `{}` and `layout.active` stays `false`.

### When a spawn fails

If a `place*` call or the factory throws, the load stops, every entity the layout created is destroyed (including the one that was half built when the error was thrown), and `load()` rejects with that error. A placed actor is despawned, not only destroyed: its `onDestroy` and `onCleanup` run. `dispose()` despawns the placed actors the same way. If a cleanup throws, the other actors are still despawned, and `dispose()` rejects with the first error once every entity is handled. This holds with and without `chunkSize`. If destroying also fails, `load()` still rejects with the original error. After a failed load `layout.active` is `false`, `layout.refs` is `{}`, and a later `load()` runs the factory again.

With `lazy: false`, nothing awaits `load()`. A failure, chunked or not, is emitted on the engine error bus (`engine.errors`) with level `error`, code `CORE:LAYOUT_LOAD_FAILED`, and the original error in `error`. Use `lazy: true` and await `load()` if you want to handle it yourself.

When nobody can receive the error of a cleanup, it goes to the error bus too, with code `CORE:LAYOUT_DISPOSE_FAILED`. This happens when the cleanup runs in a frame hook (a `dispose()` from inside a spawn) or in `engine.stop()`. `engine.stop()` never rejects because of a layout.

## Layouts and Scene Lifecycle

The `defineScene` factory runs each time the scene is entered. `useLayout` called in the factory body creates the handle and captures it in a closure, but does not load the layout yet. `onEnter` and `onExit` are where you load and dispose:

```ts check
import { defineLayout, useLayout } from '@gwenjs/core/actor'
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'

const GameLayout = defineLayout(() => ({}))

export const GameScene = defineScene('game', () => {
  // Factory runs at each entry — handle is captured, layout not loaded yet
  const layout = useLayout(GameLayout, { lazy: true })

  // Runs each time the scene activates
  onEnter(async () => await layout.load())

  // Runs each time the scene deactivates
  onExit(async () => await layout.dispose())
})
```

For the order of the factory, `onEnter`, `onExit` and the scene hooks when navigating from scene A to scene B, see [Lifecycle Order](/essentials/scenes#lifecycle-order).

::: warning Always use `lazy: true` in scene factories
Without `{ lazy: true }`, `useLayout` in a scene factory throws [`CORE:SCENE_SPAWN_IN_FACTORY`](/api/errors#core-scene-spawn-in-factory): the load would create actors before the scene is installed. Use `lazy: true` and call `load()` from `onEnter`. The layout then loads and unloads with the scene lifecycle.
:::

`load()` after the scene that made the handle was disposed rejects with [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/api/errors#core-actor-spawn-after-scope-end) (`reason` `"disposed"`). While a `keepAlive` scene sleeps under another, it rejects with `reason` `"asleep"`. Nothing is created and `active` stays `false`.

`LayoutHandle` API:

| | |
|---|---|
| `layout.load()` | Activate — spawns all placed actors. Returns `Promise<void>`, resolved when every entity is alive |
| `layout.dispose()` | Deactivate — despawns all placed actors and destroys the non-actor entities. Fires `entity:destroy` for each, which frees their physics bodies. Returns `Promise<void>` |
| `layout.active` | `true` if the layout is currently loaded |
| `layout.refs` | Typed record of `PlaceHandle` values. `{}` until `load()` resolves |

## Full Example — Game HUD

A HUD actor that updates score and health, placed in a layout that persists across scenes:

```ts check
// src/actors/hud.ts
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'

declare function renderHUD(state: { score: number; health: number }): void

const HUDData = defineComponent({
  name: 'HUDData',
  schema: { score: Types.i32, health: Types.i32 },
  defaults: { score: 0, health: 100 },
})
const HUDPrefab = definePrefab([{ def: HUDData, defaults: { score: 0, health: 100 } }])

export const HUDActor = defineActor(HUDPrefab, () => {
  const data = useComponent(HUDData)

  onUpdate(() => {
    renderHUD({ score: data.score, health: data.health })
  })

  return {
    setScore:  (n: number) => { data.score  = n },
    setHealth: (n: number) => { data.health = n },
  }
})

// src/layouts/game-layout.ts
import { defineLayout, placeActor, useLayout } from '@gwenjs/core/actor'

export const GameLayout = defineLayout(() => {
  const hud = placeActor(HUDActor, { at: [0, 0] })
  return { hud }
})

// src/scenes/game-scene.ts
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'

export const GameScene = defineScene('game', () => {
  const layout = useLayout(GameLayout, { lazy: true })

  onEnter(async () => {
    await layout.load()

    // Updating the HUD once the layout is loaded — call via refs.api
    const newScore = 10
    layout.refs.hud.api.setScore(newScore)
  })
  onExit(async ()  => await layout.dispose())
})
```

## Layout vs Scene

| | Layout | Scene |
|---|---|---|
| **Persistence** | Survives scene transitions | Loads/unloads per scene |
| **Systems** | — | Run while the scene is active |
| **Actors** | Placed via `placeActor` | Registered via `useActor` |
| **Use case** | HUD, menu bars, global UI | Game states, level logic |

## API Summary

| | |
|---|---|
| `defineLayout(factory)` | Declare a persistent UI layer |
| `placeActor(def, options?)` | Place an actor — returns `PlaceHandle<API>` |
| `placeGroup(options?)` | Create a transform-only anchor entity — returns `PlaceHandle<void>` |
| `placePrefab(def, options?)` | Place a prefab entity — returns `PlaceHandle<void>` |
| `useLayout(def, options?)` | Get layout control handle (`{ lazy }` to defer load, `{ chunkSize }` to spawn progressively) |
| `layout.load()` | Activate the layout (`Promise<void>`) |
| `layout.dispose()` | Deactivate the layout (`Promise<void>`) |
| `layout.active` | `true` if layout is loaded |
| `layout.refs` | Typed record of placed handles |
| `handle.api` | Actor's public API. Throws [`CORE:ACTOR_SPAWN_PENDING`](/api/errors#core-actor-spawn-pending) when read in an open chunk loop before the factory ran |
| `handle.moveTo([x, y])` | Set the entity's local position (`[x, y, z]` in 3D) |
| `handle.despawn()` | Despawn this entity |

## Next Steps

- **[Scenes](/essentials/scenes)** — How scenes work alongside layouts.
- **[Actors](/essentials/actors)** — Build the UI actors placed in your layout.
- **[Prefabs](/essentials/prefabs)** — Define the component layout for your actors.
