---
title: Hooks
description: Communicate across actors and systems with typed events using useHook, emit, and defineHooks.
---

# Hooks

GWEN's hook system lets any part of your game listen to and fire typed events — without direct references between actors, systems, and plugins. It's the primary communication channel for decoupled game code.

::: info Imports
In a GWEN project, `defineHooks` is auto-imported. Only `useHook` and `emit` require an explicit import:
```ts check
import { useHook, emit } from '@gwenjs/core'
```
:::

## Defining Events First

`emit` and `useHook` only accept names declared on `GwenRuntimeHooks`. An undeclared name, including a typo, is a compile error. `defineHooks()` declares the contract. Place your hook declarations in `src/hooks.ts` or split them across files in `src/hooks/`:

**src/hooks/game.ts**
```ts check
import { defineHooks } from '@gwenjs/core'
import type { InferHooks } from '@gwenjs/core'

export const GameHooks = defineHooks({
  'enemy:die':  (): void => undefined,
  'enemy:hit':  (_damage: number): void => undefined,
  'score:add':  (_points: number): void => undefined,
  'player:die': (): void => undefined,
})

// Generated into .gwen/types/hooks.d.ts by gwenHooksPlugin. Shown here so the example compiles.
declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks extends InferHooks<typeof GameHooks> {}
}
```

::: info Auto-generated augmentation
`gwenHooksPlugin` (part of `@gwenjs/vite`) scans `src/hooks.ts` and `src/hooks/*.ts` and auto-generates the `declare module '@gwenjs/schema'` augmentation in `.gwen/types/hooks.d.ts`. You never write this block by hand. Only an exported const bound to `defineHooks` is typed: `export const X = defineHooks(...)`, or `const X = defineHooks(...)` followed by `export { X }`. A default export is not.
:::

`defineHooks` returns the same object. A key that is not `namespace:action`, or that uses a core-reserved namespace, throws `GwenHookNameError` (`CORE:HOOK_NAME_INVALID`) at runtime. The Vite plugin writes the map onto `GwenRuntimeHooks`. After that, a wrong name or a wrong argument type is a compile error in every actor, system, and plugin.

## Listening to Events

Use `useHook(name, fn)` inside a system, actor, or scene factory to subscribe to an event. The subscription is cleaned up automatically when the context ends.

```ts check
import { useHook } from '@gwenjs/core'
import { defineSystem } from '@gwenjs/core/system'

export const ScoreSystem = defineSystem(() => {
  let score = 0

  useHook('enemy:die', () => {
    score += 100
    console.log('Score:', score)
  })
})
```

`useHook` returns an unsubscribe function you can call early if needed:

```ts check
import { useHook } from '@gwenjs/core'
import { defineSystem } from '@gwenjs/core/system'

export const PlayerSystem = defineSystem(() => {
  const stop = useHook('player:die', () => {
    // handle the event
  })
  // Later:
  stop()
})
```

## Emitting Events

Use `emit(name, ...args)` to fire an event from any engine context. All registered handlers run synchronously before `emit` returns.

```ts check
import { defineComponent, emit, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const health = useComponent(Health)

  return {
    takeDamage: (n: number) => {
      health.current -= n
      emit('enemy:hit', n)
      if (health.current <= 0) emit('enemy:die')
    },
  }
})
```

Events emitted here — `enemy:hit` and `enemy:die` — must be declared in `defineHooks` first. An undeclared name is a compile error. `emit` also rejects a core-reserved namespace at compile time and at runtime.

## Auto-Cleanup

Cleanup is automatic and depends on context:

| Context | When handler is removed |
|---|---|
| Inside `defineSystem` | When the scene exits |
| Inside `defineActor` | When the actor is despawned |
| Inside `defineScene` | When the scene exits |
| Pool-dormant actor | Handler is silenced (not removed) until re-enabled |
| Plugin `setup()` | On `engine.unuse(name)` or `engine.stop()` |

## Naming Convention

Prefix event names with a namespace:

```ts check
'enemy:hit'       // ✅ namespaced
'score:add'       // ✅ namespaced
'hit'             // ❌ too generic — may collide
```

The namespaces `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, and `service` are reserved. `useHook` may listen to them. `emit`, and a plugin's `engine.hooks.callHook`, `callHookParallel`, and `callHookWith`, cannot fire them. `viewport`, `camera`, `physics`, and `physics3d` belong to framework packages: declare those hooks in the package, not with `defineHooks`.

## Built-in Events

| Event | Args | When |
|---|---|---|
| `engine:init` | — | Once, after all plugins set up |
| `engine:start` | — | Once, when frame loop begins |
| `engine:stop` | — | Once, on engine teardown |
| `engine:state-change` | `{ from, to, reason }` | Once per real lifecycle transition |
| `engine:tick` | `dt: number` | Every frame start. `dt` is in seconds |
| `engine:afterTick` | `dt: number` | After each simulation step |
| `engine:before-update` | `dt: number` | Before physics |
| `engine:update` | `dt: number` | Main update phase |
| `engine:after-update` | `dt: number` | After update phase |
| `engine:render` | `alpha: number` | Once per display frame |
| `engine:memory-grow` | `{ epoch, byteLength, frame }` | Linear memory grew, before the next phase |
| `entity:spawn` | `id` | `createEntity` or `bulkSpawnWithTransforms` created that id |
| `entity:destroy` | `id: EntityId` | `destroyEntity` or `layout.dispose()` destroyed that id |
| `scene:enter` | `name, params?` | Scene activated |
| `scene:beforeLeave` | `name` | Before scene deactivation |
| `scene:leave` | `name` | Scene deactivated |
| `scene:transition:leave` | `{ from, to }` | Before leave animation |
| `scene:transition:enter` | `{ from, to }` | After enter animation |
| `scene:preload` | `{ from, to, kind, progress }` | While the next scene preloads. Handlers run in parallel. `kind`: `modal` or `passthrough` for an overlay that opens, `scene` for any other load |
| `scene:preload:progress` | `{ from, to, progress }` | `0` first, then the aggregate; `1` only after every handler resolves |
| `actor:enable` | `entityId` | Pooled actor acquired again |
| `actor:disable` | `entityId` | Pooled actor released |
| `engine:error` | `EngineErrorPayload` | Unhandled frame error |

`scene:enter`, `scene:leave`, `scene:stack` and `scene:error` notify: the runtime calls each listener and does not wait for it. A listener that throws or rejects goes to the error bus (`CORE:PLUGIN_RUNTIME_ERROR`, `context.hook` is the hook name) and the move goes on. The gates are awaited: `scene:preload`, `scene:beforeLeave`, `scene:transition:leave` and `scene:transition:enter`. `engine:stop` fires after every scene's `onExit`. It is awaited, and no listener can skip an `onExit`.

On the entity of an actor, `destroyEntity` runs the actor's full `despawn`, so `entity:destroy` fires after `onDestroy`.

```ts run
import assert from "node:assert/strict";

const id = engine.createEntity();
let seen = -1n;
engine.hooks.hook("entity:destroy", (destroyed) => {
  seen = destroyed;
});
engine.destroyEntity(id);
assert.equal(seen, id);
```

## API Summary

| | |
|---|---|
| `defineHooks(map)` | Declare a typed event contract |
| `InferHooks<T>` | Map `defineHooks` result to `GwenRuntimeHooks` shape |
| `useHook(name, fn)` | Subscribe to an event; returns unsubscribe fn |
| `emit(name, ...args)` | Fire an event synchronously |

## Next Steps

- **[Systems](/essentials/systems)** — Use `useHook` in a system context.
- **[Actors](/essentials/actors)** — Use `useHook` and `emit` inside actors.
- **[Advanced Hooks](/advanced/hooks)** — Deep dive: hook internals, priorities, async hooks.
