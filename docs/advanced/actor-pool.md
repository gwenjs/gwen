---
title: Actor Pool
description: Reuse actor instances instead of destroying them to reduce GC pressure and allocation costs.
---

# Actor Pool

In most games, some actors are created and destroyed very frequently: enemies, projectiles,
particles, hit effects. Allocating a new ECS entity for each spawn creates GC pressure and
unpredictable frame hitches. **Actor pooling** solves this by reusing a fixed set of entities
instead of destroying and recreating them.

## The Problem

Each `spawn()` call allocates an `ActorInstance` in memory, adds components to the ECS,
and executes the factory function. When `despawn()` is called, the entity is destroyed and
all state is freed. For high-frequency actors, this constant alloc/free cycle wastes CPU and
stresses the garbage collector.

```ts check
import { useActor, type ActorDefinition } from '@gwenjs/core/actor'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const BulletActor: ActorDefinition<{ speed: number }, void>
declare const shooting: boolean

// ❌ Every shot allocates a new entity — constant GC pressure
export const ShootingSystem = defineSystem('ShootingSystem', () => {
  const bullets = useActor(BulletActor)

  onUpdate(() => {
    if (shooting) {
      const id = bullets.spawn({ speed: 800 })
      // bullets.despawn(id) later — back to square one every frame
    }
  })
})
```

## The Solution: `defineActorPool`

A pool keeps a fixed number of entities alive. When you "despawn" one, it becomes **dormant**
instead of being destroyed. The next `acquire()` call reuses a dormant slot. After warm-up,
that reuse keeps the entity. What a reuse allocates per actor depends on your code: see [Spawn data without garbage](#spawn-data-without-garbage). A reused actor never renders from its previous pose: the reuse snaps the history of its own transform node to the pose `onReset` sets. `onReset` reads the new pose: the `set.at` pose, under the place of this `acquire()`. The 2D local scale is back to 1, or to the scale of the place, so a scale set in the factory must be set again in `onReset`. `useQuery` skips dormant pooled entities.
`useActor()` sees only the actors in use: its `count()`, `get()`, `getAll()`, `for...of` and public methods skip a dormant one.
`isEntityDormant(engine, id)` from `@gwenjs/core` tells whether an entity is dormant. It turns
`true` at the end of the frame of the `release()`. A pooled actor needs at least one component
for the pool to mark it dormant. A dev build logs
[`CORE:ACTOR_POOL_NO_COMPONENT`](/api/errors#core-actor-pool-no-component) once per pool, when
that pool releases an actor with no component.

```ts check
// pools/BulletPool.ts
import { defineActorPool, type ActorDefinition } from '@gwenjs/core/actor'

declare const BulletActor: ActorDefinition<{ speed: number }, void> // actors/BulletActor.ts

export const BulletPool = defineActorPool(BulletActor, { size: 200 })
```

## Scene Integration

Call `useActorPool()` inside a `defineScene` factory. It installs the pool into the scene,
registers cleanup on exit, and **returns the pool** so you can pass it to the systems and
systems that need it. An actor asks for its own.

```ts check
import type { GwenPlugin } from '@gwenjs/core'
import { defineScene, onEnter, useSystem } from '@gwenjs/core/scene'
import { useActor, useActorPool, type ActorDefinition, type ActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'

type BulletProps = { speed: number }
declare const BulletPool: ActorPoolDefinition<BulletProps, void> // pools/BulletPool.ts
declare const ShootingSystem: (pool: ActorPool<BulletProps, void>) => GwenPlugin
declare const PlayerActor: ActorDefinition<void, void> // actors/PlayerActor.ts

export const GameScene = defineScene('game', () => {
  const player = useActor(PlayerActor)
  const bulletPool = useActorPool(BulletPool)

  useSystem(ShootingSystem(bulletPool))

  onEnter(() => {
    player.spawnOnce()
    // bulletPool.acquire() is ready here — all plugins are installed
  })
  // bulletPool.destroyAll() is called automatically when the scene exits,
  // unless the pool is defined with scope: 'global'
})
```

::: tip The definition is not the pool
`defineActorPool()` returns a definition with a `plugin` and an `actorName`. It has no
`acquire()`. `useActorPool()` is the only way to get the handle that acquires and releases —
pass that handle to systems. An actor asks for its own.

Inside a scene factory, `useActorPool()` also installs the pool. With no `scope`, the actors of the pool end with the level you leave, also when the next level asks for the same pool. With `scope: 'global'` or a `CustomScope` they survive scene changes. See [Owners](#owners-and-acquire-after-the-scope-ended).
In any other engine context (`engine.run()`, a plugin `setup()`, a system) it only returns the
handle and registers nothing. Outside an engine it throws `CORE:OUTSIDE_ENGINE_CONTEXT`.

Each engine that installs the definition gets its own pool runtime: its own slots, counters and
hooks. A release in one engine never touches another, and `useActorPool()` returns the handle of
the current engine. Calling `acquire()` on the definition with no current engine works only while
one engine has installed it. With two engines it throws `CORE:OUTSIDE_ENGINE_CONTEXT`, and with
none it throws `CORE:ACTOR_PLUGIN_NOT_READY`: use the handle that `useActorPool()` returned.
:::

## Passing the Pool to Systems

Systems that need to spawn or release pooled actors receive the pool via dependency injection —
the standard `defineSystem` parameter pattern:

```ts check
// systems/ShootingSystem.ts
import { defineSystem, onUpdate } from '@gwenjs/core/system'
import type { ActorPool } from '@gwenjs/core/actor'

type BulletProps = { speed: number }
declare const triggerPressed: boolean
declare const player: { x: number; y: number }

export const ShootingSystem = defineSystem(
  'ShootingSystem',
  (bulletPool: ActorPool<BulletProps, void>) => {
    onUpdate(() => {
      if (triggerPressed) {
        try {
          bulletPool.acquire({ speed: 800 }, { at: [player.x, player.y] })
        } catch {
          // Pool exhausted — skip this shot
        }
      }
    })
  },
)
```

```ts check
// GameScene.ts
import type { GwenPlugin } from '@gwenjs/core'
import { useActorPool, type ActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'
import { defineScene, useSystem } from '@gwenjs/core/scene'

type BulletProps = { speed: number }
declare const BulletPool: ActorPoolDefinition<BulletProps, void>
declare const ShootingSystem: (pool: ActorPool<BulletProps, void>) => GwenPlugin

export const GameScene = defineScene('game', () => {
  const bulletPool = useActorPool(BulletPool)
  useSystem(ShootingSystem(bulletPool))  // pool injected as argument
})
```

## Acquiring from an Actor

An actor that acquires calls `useActorPool(BulletPool)` in its factory. Keep the call in the scene too: it installs the pool, and the one in the actor installs nothing. The scene and the actor then own the pool together, so the bullets stay when the actor ends.

```ts check
import { useHook } from '@gwenjs/core'
import { defineActor, definePrefab, useActor, useActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'
import { defineScene, onEnter } from '@gwenjs/core/scene'

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'player:shoot': (x: number, y: number) => void
  }
}

type BulletProps = { speed: number }
declare const BulletPool: ActorPoolDefinition<BulletProps, void> // pools/BulletPool.ts

export const ShooterActor = defineActor(definePrefab([]), () => {
  const bullets = useActorPool(BulletPool)
  useHook('player:shoot', (x, y) => {
    try {
      bullets.acquire({ speed: 800 }, { at: [x, y] })
    } catch {
      // Pool exhausted — shot skipped
    }
  })
})

export const GameScene = defineScene('game', () => {
  useActorPool(BulletPool) // installs the pool
  const shooter = useActor(ShooterActor)

  onEnter(() => void shooter.spawnOnce())
})
```

## Actor Lifecycle with a Pool

Add `onRelease` and `onReset` alongside your existing lifecycle hooks:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onDestroy, onRelease, onReset, onStart, useEntityId } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

const Velocity = defineComponent({ name: 'BulletVelocity', schema: { vx: Types.f32, vy: Types.f32 } })
declare const sounds: { stop(id: bigint): void }

// `init` runs on each acquire: it writes the data of this shot. The place gives the pose.
const BulletPrefab = definePrefab([{ def: Velocity, defaults: { vx: 0, vy: 0 } }], {
  init: (p: { speed: number; direction: number }, set) => {
    set(Velocity, { vx: p.speed * Math.cos(p.direction), vy: p.speed * Math.sin(p.direction) })
  },
})

export const BulletActor = defineActor(BulletPrefab, () => {
  const id = useEntityId()
  let age = 0

  onStart(() => {
    // Called once on first spawn
  })

  onUpdate((dt) => {
    age += dt
  })

  onRelease(() => {
    // Called when returned to the pool — clean up external state
    sounds.stop(id)
  })

  onReset(() => {
    // Called on every reuse, after the rows and the pose are written.
    // The factory does not run again: reset its own variables here.
    age = 0
  })

  onDestroy(() => {
    // Called only when the pool itself is destroyed (destroyAll)
  })
})
```

| Hook | When called |
|---|---|
| `onStart` | First spawn only |
| `onRelease` | Every release: `pool.release(id)` or `useSelf().release()` |
| `onReset` | Every `pool.acquire(props)` on a reused slot |
| `onDestroy` | `pool.destroyAll()`, engine shutdown, `destroyEntity(id)` or `despawn(id)` |

`onEnable` runs on each reuse and `onDisable` on each release. `scope.pause()` and `scope.resume()` call neither: see [Pool Lifecycle Hooks](/essentials/actors#pool-lifecycle-hooks). One made in the `enter` of a `useStates()` state ends with that state.

A reuse follows four rules. The rows, the pose and the 2D scale are then those of a fresh spawn with the same props and place:

1. `init` runs again.
2. The prefab rows the slot still holds are reset: component defaults, prefab defaults, then `init`.
3. `onReset` sees the new pose: the `set.at` pose, under the place.
4. The 2D local scale is 1, or the scale of the place.

Two exceptions:

- A field with no default, on a component `init` does not write, keeps its last value.
- A prefab component removed during the previous life stays absent.

With no `set.at`, no `set.at3d` and no `at` or `rotation` in the place, the 2D and 3D nodes of the slot go back to the origin, unrotated. The 3D scale stays. A pose the factory set itself does not come back: use `set.at` or `onReset`. The 3D node also goes back with an `at` or a `rotation`, unless `set.at3d`, or an `at` of three numbers on an actor with no prefab, places it.

An actor with no prefab is the exception for the 3D scale. Once its slot had an `at` of three numbers, a later life with two numbers, or none, puts its 3D node back at 0,0,0, unrotated, at scale 1.

The pose comes from the place, the other data from `init`. Keep `onReset` for what neither does.

If `init` writes a removed component, `acquire()` throws [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/api/errors#core-prefab-set-unknown-component) before it writes anything: no callback runs, `stats()` does not change and the slot stays available. The slot is kept, so the next `acquire()` whose `init` writes that component throws again. In a pool, do not remove prefab components from a pooled actor, or write this component in `onReset` after adding it back.

If an `onReset` or `onEnable` callback throws during `acquire()`, `onDisable` then `onRelease` run to undo what the acquire started, the slot goes back to the pool dormant and available, and `acquire()` rethrows the original error. `stats()` does not change and `pool:acquire` does not fire.

If an `onDisable` or `onRelease` callback throws during a release flushed at the end of the frame, the other callbacks still run, the slot still goes back to the pool dormant and available, and `pool:release` still fires. The error is emitted on the engine error bus (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<name>`) and the pool keeps releasing on the next frame.

If a child throws while its parent is released, the other children are still released or despawned, the parent slot still goes back to the pool dormant and available, and the error follows the same rule as a callback error.

If a release or a despawn throws during `destroyAll()`, every other slot is still despawned, the pool counters are reset, and `destroyAll()` rethrows the first error. When the pool calls `destroyAll()` itself (`engine:stop`, scene exit), the error is emitted on the engine error bus instead.

An active pooled actor destroyed elsewhere (`destroyEntity`, a `despawn`, a disposed scope) runs `onDestroy` and frees its slot: `stats().active` drops and no release callback runs. When a pool callback ends its own actor, the callbacks that follow do not run. From `onReset` or `onEnable`, `acquire()` then returns the dead id, counts nothing and fires no `pool:acquire`. A new actor that ends while it starts does the same: `acquire()` returns the dead id, as from `onReset`.

## Spawn data without garbage

Give a pooled actor its spawn data with the `init` of its prefab. `init` runs on each `acquire()`, for a new or a reused actor. With [`set.row`](/essentials/prefabs#write-a-row-in-place-with-set-row), `init` writes the row in place and builds no patch object. Give its pose with a [place](#acquire-at-a-place). Keep one props object and one place object, and change their fields before each `acquire()`. Read the data from the components, not from `props`: the object changes at the next shot.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, defineActorPool, definePrefab, type ActorPool } from '@gwenjs/core/actor'

const Shot = defineComponent({ name: 'PoolShotData', schema: { speed: Types.f32, damage: Types.f32 } })

type ShotProps = { speed: number; damage: number }

const ShotPrefab = definePrefab([Shot], {
  init: (p: ShotProps, set) => {
    const row = set.row(Shot)
    row.speed = p.speed
    row.damage = p.damage
  },
})

export const ShotPool = defineActorPool(defineActor(ShotPrefab, () => {}), { size: 200 })

// One props object and one place object, reused for every shot.
const shot = { speed: 800, damage: 1 }
const at: [number, number] = [0, 0]
const place = { at }

export function fire(pool: ActorPool<ShotProps, void>, x: number, y: number, damage: number) {
  shot.damage = damage
  place.at[0] = x
  place.at[1] = y
  return pool.acquire(shot, place)
}
```

The alloc gate measures an actor with no callbacks, numeric fields and a reused props object. With `set.row`, a reused actor adds no bytes. A patch literal in `init` (`set(Position, { x: p.x })`) allocates for each actor. The engine frame itself still allocates a small fixed amount, with or without a pool. The gate measures `set.row` and the place apart. The gate measures the two `init` rows, `set.row` and the patch, on a production build. A dev build allocates for each `init`.

## Releasing from Within the Actor

`useSelf()` gives an actor its own handle. `self.release()` gives the actor back to its pool, for example when it moves off screen: it needs no pool in its props.

The release counts at the end of the frame, asked from the factory, `onStart`, `onReset`, `onEnable`, `onUpdate` or a chunk loop. Until then the actor stays active. With no pool, `release()` ends the actor now, as `destroyEntity(self.id)`: its children go and `onDestroy` runs once. A paused actor can release itself too, and its next life is not paused.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, defineActorPool, definePrefab, useActorPool, useSelf, useTransform } from '@gwenjs/core/actor'
import { defineScene, onEnter } from '@gwenjs/core/scene'
import { onUpdate } from '@gwenjs/core/system'

// A component, so that the pool can mark a released bullet dormant.
const Bullet = defineComponent({ name: 'PoolSelfRelease', schema: { damage: Types.f32 } })

export const BulletActor = defineActor(definePrefab([Bullet]), () => {
  const self = useSelf()
  const transform = useTransform()

  onUpdate(() => {
    if (transform.world.y < 0) self.release()
  })
})

export const BulletPool = defineActorPool(BulletActor, { size: 200 })

export const GameScene = defineScene('game', () => {
  const pool = useActorPool(BulletPool)

  onEnter(() => {
    pool.acquire({ at: [0, 100] })
  })
})
```

A second call in the same life changes nothing. A call once the life is over does nothing, and a dev build warns. A pooled child that releases itself leaves its parent: its next owner is not released with that parent.

The factory runs once per slot, so the handle is the same in every life. A call that old code (a `setTimeout`) makes once the slot is awake again cannot be told from a call of the new life: use `useTimer`, which the release cancels. A timer made in the factory runs in the first life only.

## Acquire at a place

`acquire()` takes the arguments of `spawn()`: `acquire(props, place?)`, or `acquire(place?)` with no `init` and no factory parameter. See [Spawn at a place](/essentials/actors#spawn-at-a-place). Keep one place object, and change `place.at[0]` before each `acquire()`:

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, defineActorPool, definePrefab, useActor, useActorPool, useTransform } from '@gwenjs/core/actor'

const Damage = defineComponent({ name: 'PoolPlaceDamage', schema: { value: Types.f32 } })
const BulletActor = defineActor(definePrefab([Damage]), (_props: { speed: number }) => {
  const transform = useTransform()
  return { x: () => transform.world.x }
})
const BulletPool = defineActorPool(BulletActor, { size: 8 })

await engine.use(BulletActor.plugin)
await engine.use(BulletPool.plugin)
const pool = engine.run(() => useActorPool(BulletPool))

const shot = { speed: 800 }
const at: [number, number] = [0, 0]
const place = { at }

for (const x of [10, 20, 30]) {
  place.at[0] = x
  pool.acquire(shot, place)
}

const xs = engine.run(() => useActor(BulletActor).getAll().map((bullet) => bullet.x()))
assert.deepEqual(xs, [10, 20, 30])
```

The place is read during the call, so you can change the object after it.

The `scale` and the `parent` of a place last one life. The next reuse puts the scale back to 1 and detaches that parent, unless its own place gives one.

On the first `acquire()` of a slot, a `setParent` in the factory beats `place.parent`. On a reuse, `place.parent` replaces it. After a life with a place parent, a reuse without one makes a root: the factory does not run again. Use one or the other.

Wrap the call, as in `places.map((place) => pool.acquire(place))`. On an `acquire(place?)` pool, `places.map(pool.acquire)` compiles and ignores each place. On the other pools, it is a type error.

The alloc gate measures a place object that is reused and holds only `at`, with whole numbers, in 2D, on a prefab with no `init` and an actor with no callbacks. There, a reused actor adds no bytes.

## Physics Integration

A body made by a physics composable (`useDynamicBody`, `useKinematicBody`, `useStaticBody`)
follows the pool on its own. A release takes the body out of the simulation. An acquire puts it
back after `onReset`, at the pose of the actor's transform. Write no physics code. The 2D
`useDynamicBody`, `useKinematicBody` or `useStaticBody` body is not removed at a release: it stays frozen until the next acquire.
A 3D acquire keeps that body: its joints, its character controller and the colliders added through the service (as the collider composables do) stay. A 2D acquire builds a new body: what the service added to the old one is gone.

A body starts at the place of the `acquire()`, at rest. Three exceptions:

- `initialPosition` of the body replaces the position and the rotation of the place.
- `initialRotation` of the body replaces the rotation of the place.
- A 3D dynamic body starts with its initial velocity options, when it has some.

```ts check
import { defineActor, defineActorPool, definePrefab, type ActorPool } from '@gwenjs/core/actor'
import { useBoxCollider, useDynamicBody } from '@gwenjs/physics2d'

const EnemyActor = defineActor(definePrefab([]), () => {
  useDynamicBody()
  useBoxCollider({ w: 50, h: 50 })
})

export const EnemyPool = defineActorPool(EnemyActor, { size: 50 })

export function spawnEnemy(pool: ActorPool<void, void>, x: number, y: number) {
  return pool.acquire({ at: [x, y] }) // the body starts here, at rest
}
```

## Pool Stats and Monitoring

```ts check
import type { ActorPool } from '@gwenjs/core/actor'

declare const bulletPool: ActorPool<{ speed: number }, void>

bulletPool.stats()
// {
//   size: 200,        — maximum capacity
//   active: 47,       — currently acquired
//   available: 153,   — dormant slots ready for reuse
//   peakActive: 91,   — historical peak (useful for sizing)
//   acquireCount: 842 — completed acquires since pool creation
// }
```

`peakActive` is the most useful metric for calibrating `size`: run your game for a full
session, then set `size` to `peakActive + 20%` as a safety margin.

## Typing a Pool Parameter

Two levels of precision depending on what you need:

```ts check
import type { ActorPool } from '@gwenjs/core/actor'

type BulletProps = { speed: number }

// Any pool — when the concrete props don't matter
function logStats(pool: Pick<ActorPool<unknown, unknown>, 'stats'>) {
  console.log(pool.stats())
}

// Typed pool — when you call acquire() with specific props
function spawnBullet(pool: ActorPool<BulletProps, void>) {
  pool.acquire({ speed: 800 }, { at: [0, 0] })
}
```

`BulletPool` is a definition, not a pool: `typeof BulletPool` has no `acquire()`. Type a pool
parameter with `ActorPool<Props, PublicAPI>`, and pass it the value of `useActorPool(BulletPool)`.

## Observable Hooks

React to pool events from outside:

```ts check
import type { ActorPool } from '@gwenjs/core/actor'

declare const bulletPool: ActorPool<{ speed: number }, void>
declare const spawnRateController: { reduce(): void }
declare const analytics: { track(event: string): void }

bulletPool.hooks.hook('pool:warn',     ({ ratio }) => console.warn('pool pressure', ratio))
bulletPool.hooks.hook('pool:critical', ({ active, size }) => spawnRateController.reduce())
bulletPool.hooks.hook('pool:acquire',  ({ id }) => analytics.track('bullet-spawn'))
bulletPool.hooks.hook('pool:release',  ({ id }) => analytics.track('bullet-release'))
```

| Hook | Fires when |
|---|---|
| `pool:acquire` | Just before a slot is returned to the caller. A first acquire inside an open chunk loop fires it when the loop ends, after the factory ran, and never for an actor whose factory throws, nor for a reuse whose `onReset` or `onEnable` throws |
| `pool:release` | After a slot is marked dormant |
| `pool:warn` | Active slots cross `warnThreshold` (default 80%) |
| `pool:critical` | Active slots cross `criticalThreshold` (default 95%) |
| `pool:exhausted` | All slots are active — immediately before the throw |

`stats().acquireCount` counts completed acquires and is reverted for a failed deferred one, while `peakActive` and the pressure hooks (`pool:warn`, `pool:critical`) count the reserved slot.

## Pool Exhaustion

When `acquire()` is called and all slots are active, it throws a `PoolExhaustedError`.
The engine logger also emits an `error`-level message. Wrap in a `try/catch` to handle
gracefully:

```ts check
import { PoolExhaustedError, type ActorPool } from '@gwenjs/core/actor'

declare const bulletPool: ActorPool<{ speed: number }, void>
declare const player: { x: number; y: number }

try {
  bulletPool.acquire({ speed: 800 }, { at: [player.x, player.y] })
} catch (e) {
  if (e instanceof PoolExhaustedError) {
    // Pool is full — skip this spawn or queue it
  }
}
```

::: tip Sizing the pool
If exhaustion happens regularly, increase `size`. If `peakActive` in `stats()` is much
lower than `size`, shrink it. Frequent `pool:warn` events that don't resolve suggest a
`release()` call is missing somewhere.
:::

## Lazy Allocation

Entities are allocated on demand — the first `size` calls to `acquire()` each create a new
entity. Subsequent calls reuse dormant slots. This means:

- First N spawns have full allocation cost (factory + ECS entity creation).

If your game spawns a large burst of actors at the very start of a level, consider a manual
warm-up via a quick loop in `onEnter`:

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { useActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'
import { defineScene, onEnter } from '@gwenjs/core/scene'

declare const engine: GwenEngine
declare const BulletPool: ActorPoolDefinition<{ speed: number }, void>

export const GameScene = defineScene('game', () => {
  const bulletPool = useActorPool(BulletPool)

  onEnter(async () => {
    // Pre-fill the pool before gameplay starts to avoid hitches
    const ids = Array.from({ length: 50 }, () => bulletPool.acquire({ speed: 800 }))
    for (const id of ids) bulletPool.release(id)
    await engine.advance(1 / 60) // flush the releases
  })
})
```

## Scope

| Scope | Behaviour |
|---|---|
| `useActorPool(definition)` in a scene, no `scope` | The scene owns the pool. `destroyAll()` when an owner goes and no owner is left to keep it |
| `scope: 'global'` | Survives scene changes. `destroyAll()` on `engine:stop` |
| `scope: CustomScope` | `onMount` on install, `onUnmount` on engine stop. Survives scene changes |
| None (default), asked in a system, an actor or a plugin setup | The asking scope owns the pool. `destroyAll()` when an owner is disposed and no owner is left to keep it |
| None (default), asked with no scope | Manual `destroyAll()` management. Never refused |

### Owners and `acquire()` after the scope ended

A pool with no `scope` is owned by every scope that asked for it with `useActorPool()`: a scene, a zone, a system or an actor. A kept scene and a pushed scene that share a pool both own it, so the pushed scene leaving does not destroy the actors of the kept one. An actor of the pool is never an owner of it.

An owner keeps the pool alive only while its scene is in play. A scene that is built and not entered yet, or that ends, keeps nothing alive, and neither does what it owns: its systems, zones and actors. A plugin, a kept scene asleep and an actor created after an `await` have no ending scene: they keep the pool alive. So the actors of a level end when you leave it, also when the next level asks for the same pool.

An actor can outlive its level, for example from a `scope: 'global'` pool. It still owns the pools it asked for. When another owner of this kind ends, the pool is left alone. When you leave a level that asked for the pool, its actors end all the same.

You choose with `scope`:

- No `scope`: the actors end with the level you leave.
- `scope: 'global'`: they survive scene changes. To end them for one given change, call `destroyAll()` in `onExit`.
- A `CustomScope`: your `onMount` and `onUnmount` decide.

Acquire in `onEnter`, not in `onPreload`. During `onPreload` the previous level still plays: an actor acquired then, from a pool with no `scope`, ends with that level.

A kept scene that shares the pool keeps it alive, so the actors of a level pushed over it stay after that level. Use one pool per level, or `release()` the actors of the level in its `onExit`.

`acquire()` throws [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/api/errors#core-actor-spawn-after-scope-end) only when no owner is live. `reason` is `"disposed"` once every owner was disposed (the message names the last one), and `"asleep"` while every owner is a kept scene under another scene. One awake owner is enough to acquire. Nothing is created when it throws. A pool with `scope: 'global'`, a custom scope, or never asked under a scope is never refused.

In dev, a save that defines a pool again replaces it and destroys the actors of the old one, also with `scope: 'global'`; a scene you left gets the new pool at its next visit. A pool that code you did not save still uses stays.

## API Reference

| Export | From |
|---|---|
| `defineActorPool(actor, options)` | `@gwenjs/core/actor` |
| `useActorPool(definition)` → `ActorPool` | `@gwenjs/core/actor` |
| `onRelease(fn)` | `@gwenjs/core/actor` |
| `onReset(fn)` | `@gwenjs/core/actor` |
| `PoolExhaustedError` | `@gwenjs/core/actor` |
| `ActorPool<Props, PublicAPI>` | `@gwenjs/core/actor` |
| `ActorPoolDefinition<Props, PublicAPI>` | `@gwenjs/core/actor` |
| `PoolOptions` | `@gwenjs/core/actor` |
| `PoolStats` | `@gwenjs/core/actor` |
| `PoolHooks` | `@gwenjs/core/actor` |

## Manual Plugin Registration

::: info Automatic with Gwen
In a standard Gwen project, plugin installation is handled automatically — `useActorPool()`
registers the plugins in `ctx.systems` and the Vite bootstrap calls `engine.use()` on each
one. You don't write any of this yourself.
:::

If you're using the engine directly (custom setup, tests, or outside of a standard Gwen
project), register the pool plugin manually **after** the actor plugin:

```ts run
import { defineActor, defineActorPool, definePrefab, useActorPool } from '@gwenjs/core/actor'

const BulletActor = defineActor(definePrefab([]), () => {})
const BulletPool = defineActorPool(BulletActor, { size: 200 })

// main.ts — only needed outside a standard Gwen project
await engine.use(BulletActor.plugin)  // actor first
await engine.use(BulletPool.plugin)   // then the pool
const bulletPool = engine.run(() => useActorPool(BulletPool))
```

`BulletPool.plugin` requires the actor plugin. Installing it first is mandatory: without it,
`engine.use()` rejects `CORE:PLUGIN_DEPENDENCY_MISSING`. Calling `acquire()` or `release()`
before `engine.use(BulletPool.plugin)` throws `CORE:ACTOR_PLUGIN_NOT_READY`.
While the pool plugin is installed, `engine.unuse(BulletActor.plugin.name)` rejects
`CORE:PLUGIN_IN_USE`. Uninstall the pool first.

## Next Steps

- **[Actor Leak Detection](/advanced/actor-leak-detection)** — Detect actors that are never despawned or released.
- **[Actors](/essentials/actors)** — Actor lifecycle: spawn, despawn, and public API.
- **[Hooks & Events](/advanced/hooks)** — The engine hook system used by pool events.
