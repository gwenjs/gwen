---
title: Actors
description: Composable, instance-based game objects with their own entity and lifecycle.
---

# Actors

An **actor** is a composable, instance-based game object. Each instance owns a single ECS entity and runs its own lifecycle hooks. Actors are defined with `defineActor()` and declared in scenes via `useActor()`.

::: info Auto-imports
In a GWEN project, composables are available without any `import` statement — the framework generates global type declarations at build time. You write `defineActor(...)`, `onStart(...)`, `useTransform()` directly, with no import.

Two groups require an explicit import:
```ts check
import { useHook, emit } from '@gwenjs/core'            // event system
import { onRelease, onReset } from '@gwenjs/core/actor' // pool hooks only
```
:::

## Setup vs Runtime

Like scenes, actors follow a **declare-then-use** pattern. The factory body is the *setup phase* — it runs once per spawn, synchronously. A factory or an `onStart` that throws leaves nothing behind: the entity is destroyed, `onDestroy` then `onCleanup` run for what the factory registered, the children it added are despawned (or released if pooled), and `spawn()` throws the original error. Inside an open chunk loop, the factory and its `onStart` run when the outermost loop closes, once the entity exists: `spawn()` returns the id first, and the new instance has no api until then. `get()` returns `undefined` when that instance is the first one. Every reader whose type promises the api throws [`CORE:ACTOR_SPAWN_PENDING`](/api/errors#core-actor-spawn-pending): the `api` of a `placeActor` or `useChildren().add` handle, a method called through `useActor`, `getAll()`, the iterator and `useActorQuery`. Read the api after the loop. While the outermost loop runs the deferred factories, `getAll()`, the iterator and `useActorQuery` skip an instance whose factory has not returned, as on the sync path: a factory or an `onStart` never lists its own instance or a later sibling of the same loop. A `place*` or `useChildren().add` position is applied once the entity exists. A factory or an `onStart` that throws there does not throw from `spawn()`, so a `try`/`catch` around `spawn()` does not catch it: the actor is despawned and the error is thrown from the `for...of` when the outermost loop closes. Several failures become one `AggregateError` with the message `Several deferred ops failed`. Frame callbacks (`onUpdate`, etc.) are the *runtime phase* — they run every frame while the actor is alive.

An actor can end while it starts: by `despawn` or `destroyEntity` on its id, called by itself, by a game event handler or by the `entity:spawn` handler of another entity. In the factory this is a request: `destroyEntity` returns `true`, the factory runs to its end with the entity alive, then the actor ends as by `despawn`, and no `onFactoryEnd`, `onStart` or frame callback runs. In `onFactoryEnd` or `onStart` the actor ends at once and the next callbacks do not run. `spawn()` then returns the id of a dead entity. A cleanup that throws there throws as the factory does.

```ts check
import { emit } from '@gwenjs/core'
import { defineActor, useTransform } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'enemy:hit': (damage: number) => void
  }
}

export const EnemyActor = defineActor(() => {

  // ── Setup phase (once per spawn) ──────────────────────────────────
  const transform = useTransform()           // capture transform handle
  let health = 50

  // ── Runtime phase (every frame) ───────────────────────────────────
  onUpdate((dt) => {
    if (health <= 0) emit('enemy:die')
  })
  return { takeDamage: (amount: number) => { health -= amount } }
})
```

Composable handles (`useComponent`, `useTransform`, etc.) must always be captured in the setup phase and used as closures in callbacks.

## The Basics

`defineActor(factory)` takes a factory that sets up lifecycle hooks. Each spawn gets its own entity:

```ts check
import { defineActor } from '@gwenjs/core/actor'

export const SparkActor = defineActor(() => ({ bright: true }))
```

`defineActor(prefab, factory)` also takes a prefab (component layout). A prefab helps when entities share a component layout, when queries must find them by component, or when its `init` writes the spawn props before the entity exists. `useComponent` needs it too:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onDestroy, onStart } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const EnemyActor = defineActor(EnemyPrefab, () => {
  onStart(() => {
    console.log('spawned')
  })

  onDestroy(() => {
    console.log('destroyed')
  })
})
```

## Declaring in a Scene

Declare the actor in a scene using `useActor()` — this registers it and returns a handle:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor } from '@gwenjs/core/actor'
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  console.log(props.hp)
})

export const GameScene = defineScene('game', () => {
  const enemy = useActor(EnemyActor)

  onEnter(() => { enemy.spawn({ hp: 100 }) })
  onExit(() => enemy.despawnAll()) // explicit — recommended
})
```

A scene factory must not call `spawn()` or `spawnOnce()` of a `useActor()` handle: it throws `CORE:SCENE_SPAWN_IN_FACTORY`. Spawn from `onEnter`. The same rule refuses `acquire()` of a pool, `load()` of a layout and a `useLayout()` that loads at once: create actors and layouts from `onEnter`.

A handle also refuses to create once its scope is over. A timer or a promise that calls `spawn()` or `spawnOnce()` after the scene left throws [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/api/errors#core-actor-spawn-after-scope-end) with `reason` `"disposed"`, and nothing is created. While a `keepAlive` scene sleeps under another, the same call throws with `reason` `"asleep"`. `usePrefab().spawn()`, `useChildren().add()` and `load()` of a layout follow the rule. A new entry of the scene builds a new handle that works. Stop timers in `onExit`.

::: info Auto-cleanup on scene exit
A `useActor()` handle made in a scene factory registers a safety-net cleanup. In `onExit` its instances are alive, before and after an `await`: `onExit(() => save(hero.hp))` reads the hero. When a navigation leaves the scene, it despawns the instances that this handle spawned and are still alive, those spawned in `onExit` too, after the last `onExit` and before the systems of the scene are removed. At `engine.stop()` they end with the scene cleanups. A pool with no `scope` asked with `useActorPool()` follows the same order. Instances spawned by another handle, or spawned without a handle, are not touched. A handle made in a system or in a plugin setup releases its instances when its own scope is disposed, not at scene exit. You do not need an explicit `onExit` for correctness.

However, if instances are still alive after `onExit` when a navigation leaves the scene, GWEN emits a dev warning (requires `engine.debug: true` in `gwen.config.ts`):

```
[auto-cleanup] 2 instance(s) of "EnemyActor" were not despawned before scene exit
— cleaned up automatically. Add onExit(() => actor.despawnAll()) to silence this warning.
```

Add the explicit `onExit(() => actor.despawnAll())` call to silence the warning and make the cleanup intent visible in code.
:::

## ActorHandle API

`useActor()` returns an `ActorHandle` combined with the actor's public API:

| Method | Description |
|---|---|
| `spawn(props?, place?)` | Create an instance, returns entity ID (`bigint`). With no props: `spawn(place?)`, see [Spawn at a place](#spawn-at-a-place) |
| `spawnOnce(props?)` | Spawn only if no live instance exists yet |
| `despawn(id)` | Remove a specific instance |
| `despawnAll()` | Remove all live instances |
| `count()` | Number of awake instances |
| `get()` | Public API of the first awake instance (`undefined` if none) |
| `getAll()` | Public APIs of every awake instance |

A sleeping actor is skipped: `count()`, `get()`, `getAll()`, `for...of` and the public methods of the handle ignore it. An actor sleeps when its pool released it (from the end of the frame of `release()` until `acquire()`), or when its own scope was paused (`scope.pause()`, until `scope.resume()`). To resume an actor that you paused, keep the API its factory returned and call your resume method on it: the handle no longer finds the actor. A covered or sleeping scene does not put its actors to sleep in this sense: they are still found.

`engine.destroyEntity(id)` on the entity of an actor does what `despawn(id)` does, and returns `true`.

## Find the actor of an entity

A contact gives an entity ID. `useActorLookup` gives back its actor:

```ts check
import { defineActor, definePrefab, useActorLookup } from "@gwenjs/core/actor";
import { onContact } from "@gwenjs/physics2d";

const Enemy = defineActor(definePrefab([]), () => ({ hit: (damage: number) => damage }));
export const Bullet = defineActor(definePrefab([]), () => {
  const enemies = useActorLookup(Enemy);
  onContact((other) => enemies.get(other)?.hit(1));
});
```

`get(id)` is `undefined`, and `has(id)` is `false`, for a destroyed actor, a sleeping one (its pool released it, or its scope was paused), a pending one (its factory waits for a chunk loop), an actor of another definition and an entity that is not an actor. See [`useActorLookup`](/api/core#useactorlookup-def).

## Traits

A hero of one package hurts an enemy of another: it does not know the definition. A trait says what an actor can do. `defineTrait` declares it, `useTrait` gives it in a factory, and `useTraitOf` asks for it by entity ID:

```ts check
import { defineActor, definePrefab, defineTrait, useTrait, useTraitOf } from "@gwenjs/core/actor";
import { onContact } from "@gwenjs/physics2d";

// The only value the hero and the enemies share.
export const Damageable = defineTrait<{ hit(damage: number): void }>("damageable");

export const Slime = defineActor(definePrefab([]), () => {
  let hp = 3;
  useTrait(Damageable, { hit: (damage) => void (hp -= damage) });
});

export const Hero = defineActor(definePrefab([]), () => {
  const damageable = useTraitOf(Damageable);
  onContact((other) => damageable(other)?.hit(1));
});
```

`damageable(id)` is the object given to `useTrait`, or `undefined` for an actor without the trait, an entity that is not an actor, a destroyed actor, a sleeping one (its pool released it, or its scope was paused) and a pending one. Two traits of the same name are two traits. An actor can have several. Giving the same trait twice keeps the last one.

Use `useActorLookup` when you know the definition, and a trait when you do not.

A trait needs a contact first. When the collision groups of two packages do not meet, link them with `linkGroups`: see [Collision groups](/physics/physics2d-composables#collision-groups).

## Props

Pass typed data when spawning. The props of `spawn()` reach the `init` of the prefab first. An actor takes the props type of its prefab, and may extend it with `&`. See [Spawn data with `init`](/essentials/prefabs#spawn-data-with-init).

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useActor, useTransform } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'

const Health = defineComponent({ name: 'PropsHealth', schema: { current: Types.i32 } })
const order: string[] = []
const read: number[] = []

type EnemyProps = { hp: number }

const EnemyPrefab = definePrefab([Health], {
  init: (p: EnemyProps, set) => {
    order.push('init')
    set(Health, { current: p.hp })
  },
})

const EnemyActor = defineActor(EnemyPrefab, (props: EnemyProps & { speed: number }) => {
  order.push('factory')
  const health = useComponent(Health)
  const { x, y } = useTransform().world
  read.push(props.speed, health.current, x, y)

  onStart(() => {
    order.push('onStart')
  })
})

await engine.use(EnemyActor.plugin)

engine.run(() => {
  useActor(EnemyActor).spawn({ hp: 50, speed: 2 }, { at: [10, 20] })
})

assert.deepEqual(order, ['init', 'factory', 'onStart'])
assert.deepEqual(read, [2, 50, 10, 20])
```

`spawn()` runs in this order:

1. The scope guard: a scene factory, or a scope that is over or asleep, refuses the spawn.
2. The `init` of the prefab.
3. The entity is created.
4. The component rows are added.
5. The pose is written, if `set.at`, `set.at3d` or the place gives one.
6. The factory of the actor.
7. Its `onStart` callbacks.

A throw in the guard or in `init` creates nothing. In an open chunk loop, the factory and `onStart` run later: see [Setup vs Runtime](#setup-vs-runtime).

The factory reads the props as its argument, the values `init` wrote with `useComponent`, and the pose with `useTransform()`.

## Spawn at a place

`spawn()` takes an optional place, of type `SpawnPlace`. The place is written before the factory runs, so the factory and `onStart` read it with `useTransform()`. In a factory, `useTransform().world` is the world pose, also under a `parent`.

| The actor | Call |
|---|---|
| takes props | `spawn(props, place?)` |
| has no `init` and a factory with no parameter | `spawn(place?)` |
| has an `init` that declares no props | `spawn(undefined, place)` |
| has no `init` and a factory parameter that is optional or has a default value | `spawn(props?, place?)`, place alone `spawn(undefined, place)` |

| Field | Value |
|---|---|
| `at` | `[x, y]`, or `[x, y, z]` in 3D. `z` needs `set.at3d` in the prefab `init`, or an actor with no prefab on a 3D engine. Else it is ignored, and a dev build warns once |
| `rotation` | Angle in radians |
| `scale` | A number, or `[scaleX, scaleY]` |
| `parent` | An object with an `entityId`. `at` is then relative to the parent |

The place beats `set.at`, field by field. It beats `set.at3d` the same way.

An actor with no prefab needs no `set.at3d`. On a 3D engine, an `at` of three numbers gives it one 3D node and no 2D node. `rotation` is an angle about z. `scale` and `parent` apply too, and the parent needs a 3D transform. The handle of `placeActor` or `useChildren().add` moves it with `moveTo([x, y, z])`. A 2D game on a 3D engine gives two numbers.

```ts run
import assert from 'node:assert/strict'
import { defineActor, useActor, useTransform3D } from '@gwenjs/core/actor'

let height = 0
const RockActor = defineActor(() => {
  height = useTransform3D().world.z
})

await engine.use(RockActor.plugin)
engine.run(() => useActor(RockActor).spawn({ at: [1, 2, 3] }))

assert.equal(height, 3)
```

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor, useTransform } from '@gwenjs/core/actor'

const Hp = defineComponent({ name: 'PlaceHp', schema: { hp: Types.i32 } })
const read: number[][] = []
const readPlace = () => {
  const { x, y } = useTransform().world
  read.push([x, y])
}

const CrateActor = defineActor(definePrefab([Hp]), readPlace)

const DoorPrefab = definePrefab([Hp], { init: (_, set) => set(Hp, { hp: 5 }) })
const DoorActor = defineActor(DoorPrefab, readPlace)

const TurretPrefab = definePrefab([Hp], { init: (p: { hp: number }, set) => set(Hp, p) })
const TurretActor = defineActor(TurretPrefab, readPlace)

for (const actor of [CrateActor, DoorActor, TurretActor]) await engine.use(actor.plugin)

engine.run(() => {
  useActor(CrateActor).spawn({ at: [10, 20] })
  useActor(DoorActor).spawn(undefined, { at: [30, 40] })
  useActor(TurretActor).spawn({ hp: 20 }, { at: [50, 60] })
})

assert.deepEqual(read, [[10, 20], [30, 40], [50, 60]])
```

A lone argument is the place only when the prefab has no `init`, the factory has no parameter and the object holds `SpawnPlace` fields only. Else it is the props. Add props to an actor later, and `spawn({ at })` becomes a type error: write `spawn(props, { at })`. A parameter with a default value does not count: `factory.length` is 0. On `(p: { scale?: number } = {})`, `spawn({ scale: 2 })` compiles, but the object is read as the place: the factory gets `{}` and the entity is scaled by 2. `(p?: { scale?: number })` avoids it: the object is then the props.

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor, useTransform } from '@gwenjs/core/actor'

const Tag = defineComponent({ name: 'DefaultPropsTag', schema: { v: Types.f32 } })
const Plain = definePrefab([Tag])

let got: { scale?: number } | undefined
const DefaultActor = defineActor(Plain, (p: { scale?: number } = {}) => {
  got = p
})

let kept: { scale?: number } | undefined
const OptionalActor = defineActor(Plain, (p?: { scale?: number }) => {
  kept = p
})

let childX = () => 0
const ChildActor = defineActor(Plain, () => {
  const transform = useTransform()
  childX = () => transform.world.x
})

for (const actor of [DefaultActor, OptionalActor, ChildActor]) await engine.use(actor.plugin)

engine.run(() => {
  const entityId = useActor(DefaultActor).spawn({ scale: 2 })
  useActor(ChildActor).spawn({ at: [5, 0], parent: { entityId } })
  useActor(OptionalActor).spawn({ scale: 2 })
})
await engine.advance(1 / 60)

assert.deepEqual(got, {})
assert.equal(childX(), 10)
assert.deepEqual(kept, { scale: 2 })
```

Always wrap the call, as in `places.map((place) => handle.spawn(place))`. `map` also passes the index and the array. On a `spawn(place?)` handle, `places.map(handle.spawn)` compiles and ignores each place. On the other handles it is a type error.

`spawnOnce()` takes no place.

## Public API

Return an object from the factory to expose methods on the handle:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  let hp = props.hp

  return {
    takeDamage: (n: number) => { hp -= n },
    getHp: () => hp,
  }
})

// In a system or scene:
const enemy = useActor(EnemyActor)
enemy.get()?.takeDamage(10)     // first live instance
for (const e of enemy.getAll()) e.takeDamage(5)  // all instances
```

## Frame Hooks

Actors support the same frame phases as systems:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onAfterUpdate, onBeforeUpdate, onRender, onUpdate } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  onBeforeUpdate((dt) => { /* read input */ })
  onUpdate((dt)       => { /* apply movement */ })
  onAfterUpdate((dt)  => { /* post-process */ })
  onRender(()         => { /* draw */ })
})
```

## Reading Component Data

Use `useComponent(def)` to get a reactive proxy for a component's fields on this actor instance:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const Velocity = defineComponent({
  name: 'Velocity',
  schema: { x: Types.f32, y: Types.f32 },
})
const PlayerPrefab = definePrefab([
  { def: Health, defaults: { current: 100, max: 100 } },
  { def: Velocity, defaults: { x: 0, y: 0 } },
])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health)
  const velocity = useComponent(Velocity)

  onUpdate((dt) => {
    if (health.current <= 0) {
      // handle death
    }

    // Single field write
    velocity.x += 1

    // Batch write — more efficient for multiple fields
    health.$set({ current: 80, max: 100 })
  })
})
```

`$set(values)` writes all specified fields in a single operation — more efficient than writing fields one by one when updating multiple values.

## Transform

Use `useTransform()` to read and write the actor's spatial transform:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useTransform } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => {
  const transform = useTransform()
  let vx = 0
  let vy = 0

  onStart(() => {
    transform.setPosition(props.x, props.y)
  })

  onUpdate((dt) => {
    transform.translate(vx * dt, vy * dt)
    console.log(transform.world.x, transform.world.y)
  })
})
```

**Write methods** — update local transform immediately:

| Method | Description |
|---|---|
| `translate(dx, dy)` | Move by delta |
| `setPosition(x, y)` | Set local position |
| `rotateTo(angle)` | Set local rotation (radians) |
| `rotate(delta)` | Add delta to local rotation |
| `scaleTo(sx, sy?)` | Set local scale (`sy` defaults to `sx`) |
| `teleport(x, y)` | Set the local position and snap the next rendered sample |

**Read properties** — world position. During `onRender`, `x`, `y`, `rotation`, and the scale can be a blend. See the note below.

| Property | Description |
|---|---|
| `world.x`, `world.y` | World position. Interpolated during `onRender` when a history pair is installed |
| `world.rotation` | World rotation (radians). Same rule as `world.x` |
| `world.scaleX`, `world.scaleY` | World scale, `1` without a 2D transform. Same rule as `world.x`. Under a parent a mirror is a negative `scaleY`: read it with `world.rotation`, because a parent at `scaleTo(-1, 1)` gives a half turn and `scaleY` `-1`, the same picture. The skew from a rotated, non-uniform parent is not in it |
| `worldRaw.x`, `worldRaw.y`, `worldRaw.rotation`, `worldRaw.scaleX`, `worldRaw.scaleY` | Raw world cache. Never interpolated |
| `hasParent` | `true` if attached to a parent |

**Hierarchy:**

| Method | Description |
|---|---|
| `setParent(handleOrId, keepWorldPos?)` | Attach to a parent entity |
| `detach(keepWorldPos?)` | Detach from parent. `detach(true)` keeps the world position and rotation, not the scale of the parent, so a mirror of the parent goes away |

::: info World reads during render
Outside `onRender`, `world` matches `worldRaw`. A write in `onUpdate` is published on the next step, because the history commit runs before `engine:update`.
During `onRender`, when `physicsHz > 0`, `world.x`, `world.y`, `world.rotation`, `world.scaleX`, and `world.scaleY` follow `engine:render(alpha)`. `worldRaw` stays the raw cache.
A change of sign of a scale, as `scaleTo(-1, 1)` to turn round, is a cut for the actor and all it holds: that step does not glide, the place included. A tween of the scale through 0 is cut on the step that crosses 0. 0 has no sign, so growing from 0 and shrinking to 0 still blend.
`destroyEntity` does not clear that history slot. Drop the entity on `entity:destroy`.
:::

## Child actors

Use `useChildren()` to make an actor own one or more child actors. Owned children are
automatically despawned (or released if pooled) when the parent is despawned or released.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useChildren } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
const WeaponActor = defineActor(PlayerPrefab, (props: { damage: number }) => {
  console.log(props.damage)
})

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const children = useChildren()

  onStart(() => {
    // Spawn a child and own it — despawned with the parent automatically
    const weapon = children.add(WeaponActor, { props: { damage: 10 } })

    // Detach without destroying — the child survives the parent
    children.detach(weapon)
  })
})
```

To adopt an actor that is already alive (e.g. a weapon picked up from the ground):

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useChildren } from '@gwenjs/core/actor'
import type { PlaceHandle } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
declare const droppedWeaponHandle: PlaceHandle<unknown>

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const children = useChildren()

  onStart(() => {
    children.adopt(droppedWeaponHandle)
  })
})
```

**Cascade rules:**

| Parent event | Child is pooled | Child is not pooled |
|---|---|---|
| `despawn()` | `release()` | `despawn()` |
| `release()` (pool) | `release()` | `despawn()` |
| `detach(child)` | nothing | nothing |

Cascade is recursive: if a child also calls `useChildren()`, its own children are cascaded too.

If a child throws while its parent is despawned, the other children are still despawned (or
released if pooled), the parent still runs `onDestroy`, disposes its scope and is destroyed, and
the first error is rethrown. Later errors are logged. When the scene exit despawns the instances
of `useActor()`, the first error is emitted on the engine error bus instead.

::: info Ownership vs transform parent
`useChildren()` and `useTransform().setParent()` are independent. Ownership governs
lifecycle (who gets despawned with whom). Transform parenting governs spatial position
(whose world coordinates are relative to whose). You can use both together or independently.
:::

## Entity ID

Use `useEntityId()` during the factory to read this actor's `bigint` id. That id is not a column index. Read the actor's own fields with `useComponent`.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "Health",
  schema: { current: Types.i32 },
  defaults: { current: 40 },
});

const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 40 } }]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health);

  return {
    hurt(amount: number) {
      health.current -= amount;
    },
  };
});
```

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsStorageActorHealth",
  schema: { current: Types.i32 },
  defaults: { current: 0 },
});

const Prefab = definePrefab([{ def: Health, defaults: { current: 40 } }]);
let seen = 0;
const Actor = defineActor(Prefab, () => {
  const health = useComponent(Health);
  seen = health.current;
});

await engine.use(Actor.plugin);
engine.run(() => {
  useActor(Actor).spawn();
});
assert.equal(seen, 40);
```

::: info Setup-time only
`useEntityId()` must be called during the synchronous factory body, not inside a callback.
:::

## Listening to Events

Use `useHook(name, fn)` to subscribe to engine or game events. The subscription is automatically removed when the actor is despawned. If the actor is pool-dormant, the handler is silenced (not removed).

```ts check
import { defineComponent, Types, useHook } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const HUDPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
declare function updateScoreDisplay(points: number): void

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'score:add': (points: number) => void
  }
}

export const HUDActor = defineActor(HUDPrefab, () => {
  useHook('enemy:die', () => {
    console.log('enemy killed')
  })

  useHook('score:add', (points: number) => {
    updateScoreDisplay(points)
  })
})
```

## Emitting Events

Use `emit(name, ...args)` to fire events from an actor. All registered handlers run synchronously before `emit` returns.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'enemy:hit': (damage: number) => void
  }
}

import { emit } from '@gwenjs/core'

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

::: tip Declare events before emitting
`enemy:hit` and `enemy:die` must be declared with `defineHooks` before `emit` is type-safe. An undeclared name is a compile error. See [Hooks](/essentials/hooks).
:::

## Accessing Services

Use `useService(key)` to access a value provided by a plugin:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart } from '@gwenjs/core/actor'
import { useService } from '@gwenjs/core/system'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    audio: { play(name: string): void }
  }
}

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const AudioPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const AudioActor = defineActor(AudioPrefab, () => {
  const audio = useService('audio')

  onStart(() => {
    audio.play('spawn')
  })
})
```

## Release or end itself

`useSelf()` gives an actor its `id` and `release()`. A pooled actor goes back to its pool at the end of the frame. An actor with no pool ends now, as `destroyEntity(self.id)`: its children go and `onDestroy` runs once. In the factory and in `onStart`, `spawn()` then returns the id of a dead entity. See [Releasing from Within the Actor](/advanced/actor-pool#releasing-from-within-the-actor).

```ts check
import { defineActor, definePrefab, useSelf } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

export const SparkActor = defineActor(definePrefab([]), () => {
  const { release } = useSelf()
  let age = 0
  onUpdate((dt) => {
    age += dt
    if (age > 1) release()
  })
})
```

## Several behaviours

`useStates(first, states)` gives one actor several behaviours, one at a time. Each state may have `enter`, `update(dt)` and `exit`. `go(name)` changes the state, and `current` names it. This enemy patrols for two seconds, then chases:

```ts check
import { defineActor, definePrefab, useStates } from '@gwenjs/core/actor'
import { useTimer } from '@gwenjs/core/system'
import { useSequence } from '@gwenjs/core/tween'

export const EnemyActor = defineActor(definePrefab([]), () => {
  let distance = 0
  const siren = useSequence([{ wait: 0.5 }, () => console.log('siren')], { repeat: true })

  const enemy = useStates('patrol', {
    patrol: {
      // This timer stops when the enemy leaves `patrol`.
      enter: () => {
        useTimer(2, () => enemy.go('chase'))
      },
      update: (dt) => {
        distance += dt
      },
    },
    chase: {
      // The siren sounds while the enemy chases.
      enter: () => siren.play(),
      update: (dt) => {
        distance += 3 * dt
      },
      exit: () => siren.reset(),
    },
  })
})
```

- Only the current state updates.
- What `enter` makes (a `useTimer`, for example) ends at `exit`.
- An `onEnable` or `onDisable` made in `enter` ends with its state. A release still calls the `onDisable` of the live state.
- An `onReset`, `onStart` or `onDestroy` made in `enter` does not end with the state: make it in the factory.
- An `onContact` or `onContactEnd` made in `enter` ends with the state. A contact that begins in one state and ends in the next does not call the `onContactEnd` of the first: to hear it, make it in the factory.
- Make a physics body and its colliders in the factory, not in `enter` or `exit` (gwen#2343): there, the call throws `PHYSICS:MADE_IN_STATE`. In the state, use `enable()` and `disable()` of the body handle, or `enabled` of the collider handle (of each of its `colliders` for a compound collider). A character controller has neither: call `move()` only in the states that need it.
- A joint may be made in `enter`: `dispose()` it in `exit`. If you do not, each entry adds one more joint, and in 3D the joint stays after a release.
- A `useSequence` is different: make it in the factory, `play()` it in `enter`, `reset()` it in `exit`.
- A `go` made in `enter` or `exit` waits for the next update.
- A `go` to the current state does nothing.
- `exit` also runs at the pool release and when the actor ends.
- Each pool life starts in the first state, or in the one that `onReset` picks with `go`.

## Pool Lifecycle Hooks

Destroying a pooled actor (`destroyEntity` or `despawn`) runs `onDestroy`, not `onRelease`, and frees its slot. `pool.release(id)`, or `useSelf().release()` from the actor itself, is the way to recycle it.

When using `defineActorPool`, actors are recycled instead of destroyed. Two extra hooks manage dormancy: `onEnable` (re-acquired from pool) and `onDisable` (released to pool). Use `onReset(props)` to re-initialise component data on re-acquisition, and `onRelease` to clean up external state (physics bodies, audio, tweens).

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import {
  defineActor,
  definePrefab,
  onDestroy,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  onStart,
} from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const BulletPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const BulletActor = defineActor(BulletPrefab, () => {
  onStart(()       => { /* first spawn only */ })
  onReset((props)  => { /* re-acquired — reset data here */ })
  onEnable(()      => { /* actor is now active */ })
  onDisable(()     => { /* actor goes dormant */ })
  onRelease(()     => { /* clean up physics, audio, tweens */ })
  onDestroy(()     => { /* pool destroyed entirely */ })
})
```

A pause is not a release: `scope.pause()` and `scope.resume()` call neither `onEnable` nor `onDisable`. Use `onEnable` and `onDisable` for what follows the pool, and the `onStateChange` of the actor scope for what must also stop during a pause. What the `enter` of a `useStates()` state makes hears the pause as what the factory makes does.

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { getCurrentScope } from '@gwenjs/kit'

export const DroneActor = defineActor(definePrefab([]), () => {
  getCurrentScope()?.onStateChange((state) => {
    console.log(state === 'active' ? 'start the hum' : 'stop the hum')
  })
})
```

`onStateChange` also hears a release, an acquire, and a covered or sleeping scene. Releasing a paused actor tells it nothing: its state does not change.

See [Actor Pools](/advanced/actor-pool) for the full guide.

## Async Composables

For any async `onStart` callback, wrap it with `withAsyncContext`. Without it, the engine context and scope are lost after the first `await` — composables, hooks, and cleanup registered after that point will silently fail.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useTransform } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
declare function loadPlayerSprite(): Promise<void>

import { withAsyncContext } from '@gwenjs/core'

const PlayerActor = defineActor(PlayerPrefab, () => {
  onStart(withAsyncContext(async () => {
    await loadPlayerSprite()
    useTransform().setPosition(400, 300)  // ✅ context preserved
  }))
})
```

::: info `onEnter` / `onExit` / `onPreload` are handled automatically
The Vite plugin instruments `await` inside `onEnter`, `onExit`, and `onPreload` callbacks automatically — no `withAsyncContext` needed there. Use `withAsyncContext` for `onStart` and any other custom async callbacks.
:::

::: warning Not valid in actors
- ❌ `useScenes` — actors don't navigate. Use `emit` to signal intent; handle navigation in a system.
- ❌ `useWasmModule` — plugin-level API, not for game code.
:::

## Actors vs Systems

| | Actor | System |
|---|---|---|
| **Scope** | Per-instance | Global |
| **Entity** | Owns one entity | Queries many entities |
| **Use case** | Named game objects (player, boss, HUD) | Batch logic (movement, AI, collision) |
| **State** | Local to instance | Global or per-query |

## API Summary

| | |
|---|---|
| `defineActor(factory)` | Declare an actor type |
| `defineActor(prefab, factory)` | Declare an actor type |
| `useActor(def)` | Get typed handle (in scene, system, or actor setup) |
| `handle.spawn(props?, place?)` | Spawn an instance, at a place |
| `handle.spawnOnce(props?)` | Spawn singleton (noop if already live) |
| `handle.despawn(id)` | Despawn a specific instance |
| `handle.despawnAll()` | Despawn all live instances |
| `handle.count()` | Number of awake instances |
| `handle.get()` | Public API of first awake instance |
| `handle.getAll()` | Public APIs of all awake instances |
| `useActorLookup(def)` | Find the actor of an entity ID |
| `defineTrait(name)` | Declare what an actor can do |
| `useTrait(trait, impl)` | Say what this actor can do (setup-time) |
| `useTraitOf(trait)` | Ask the actor of an entity ID for a trait |
| `useEntityId()` | Stable `bigint` ID for this instance (setup-time) |
| `useSelf()` | `id` and `release()`: give the actor back to its pool, or end it (setup-time) |
| `useStates(first, states)` | Several behaviours, one at a time: `current` and `go()` (setup-time) |
| `useComponent(def)` | Reactive component proxy — read/write fields, `$set` for batch |
| `useTransform()` | Spatial transform handle |
| `useChildren()` | Own child actors — auto-despawned/released with parent |
| `useService(key)` | Access a plugin-provided service |
| `useHook(name, fn)` | Subscribe to an event — `import { useHook } from '@gwenjs/core'` |
| `emit(name, ...args)` | Fire an event — `import { emit } from '@gwenjs/core'` |
| `withAsyncContext(fn)` | Wrap async callback to restore context after `await` — `import { withAsyncContext } from '@gwenjs/core'` |
| `onStart(fn)` | Runs once at first spawn |
| `onDestroy(fn)` | Runs at despawn |
| `onEnable(fn)` | Pool: after re-acquiring — auto-imported |
| `onDisable(fn)` | Pool: before releasing — auto-imported |
| `onReset(fn)` | Pool: called with new props — `import { onReset } from '@gwenjs/core/actor'` |
| `onRelease(fn)` | Pool: clean up external state — `import { onRelease } from '@gwenjs/core/actor'` |

## Next Steps

- **[Prefabs](/essentials/prefabs)** — Define the component layout for actors.
- **[Scenes](/essentials/scenes)** — Declare and control actors from a scene.
- **[Hooks](/essentials/hooks)** — Define custom typed events.
- **[Systems](/essentials/systems)** — Implement batch logic that runs across many entities.
