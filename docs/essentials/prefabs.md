---
title: Prefabs
description: Prefabs define the component layout for an entity. They are the data blueprint that actors build on.
---

# Prefabs

A **prefab** defines the component layout for an entity — which components it has and their initial values. The typical use is as the first argument to `defineActor`: the prefab declares the data shape, the actor adds lifecycle hooks and a public API.

::: info Auto-imports
In a GWEN project, `definePrefab` and `usePrefab` are auto-imported — no `import` statement needed.
:::

## Defining a Prefab

Use `definePrefab()` to declare a reusable entity template:

**src/prefabs.ts**
```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { definePrefab } from '@gwenjs/core/actor'

export const Position = defineComponent({ name: 'Position', schema: { x: Types.f32, y: Types.f32 } })
export const Velocity = defineComponent({ name: 'Velocity', schema: { vx: Types.f32, vy: Types.f32 } })
export const Health = defineComponent({ name: 'Health', schema: { current: Types.f32, max: Types.f32 } })

export const EnemyPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Velocity, defaults: { vx: 0, vy: 0 } },
  { def: Health,   defaults: { current: 50, max: 50 } },
])
```

## Using a Prefab in an Actor

Pass the prefab as the first argument to `defineActor`. The actor gets lifecycle hooks, a public API, and full spawn/despawn control — this is the standard way to bring a prefab to life:

**src/enemy.ts**
```ts check
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'
import { EnemyPrefab, Health } from './prefabs'

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const health = useComponent(Health)

  onUpdate(() => {
    // movement, AI, etc.
  })

  return {
    takeDamage: (n: number) => { health.current -= n },
    getHp: () => health.current,
  }
})
```

Then in a scene, spawn instances through the actor handle. This actor takes no props, so `spawn()` takes only a place:

**src/game-scene.ts**
```ts check
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'
import { useActor } from '@gwenjs/core/actor'
import { EnemyActor } from './enemy'

export const GameScene = defineScene('game', () => {
  const enemy = useActor(EnemyActor)

  onEnter(() => {
    enemy.spawn({ at: [400, 300] })
    enemy.spawn({ at: [600, 200] })
  })

  onExit(() => enemy.despawnAll())
})
```

The place is written to the transform before the factory runs. A component you name `Position` is your own data: `set.at` and a place write the transform, not this component.

See [Actors](/essentials/actors) for the full actor API.

## Composing Prefabs

A prefab entry can be a component, a `{ def, defaults }` slot, or another prefab. Entries expand in order. One slot per component, at its first place. Later defaults win. Each prefab expands once, so a base listed again does not undo an override of a derived prefab:

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { definePrefab } from '@gwenjs/core/actor'

const Hp = defineComponent({ name: 'ComposeHp', schema: { hp: Types.f32 } })

const Base = definePrefab([{ def: Hp, defaults: { hp: 10 } }])
const Boss = definePrefab([Base, { def: Hp, defaults: { hp: 500 } }])

// One slot for `Hp`, with `hp: 500`: `Base` expanded once, inside `Boss`.
export const BossPrefab = definePrefab([Boss, Base])
```

## Spawn data with `init`

A prefab can take **props** at spawn time. Give `definePrefab` a second argument with an `init(props, set)` function. It runs on every spawn of an actor of this prefab, before the entity exists. `set(Component, patch)` writes the fields you give. The other fields keep their defaults. The factory of the actor reads the values `init` wrote:

**src/spawned-enemy.ts**
```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'
import { Health, Position, Velocity } from './prefabs'

export type EnemyProps = { x: number; y: number; hp?: number }

export const SpawnedEnemyPrefab = definePrefab(
  [Position, Velocity, { def: Health, defaults: { current: 50, max: 50 } }],
  {
    init: (props: EnemyProps, set) => {
      set(Position, { x: props.x, y: props.y })
      if (props.hp !== undefined) set(Health, { current: props.hp, max: props.hp })
    },
  },
)

export const SpawnedEnemyActor = defineActor(SpawnedEnemyPrefab, (props) => {
  const health = useComponent(Health)
  return { getHp: () => health.current, startX: props.x }
})
```

Annotate the props of `init`: `init: (p: { x: number }, set) => …`. The annotation is the type that `spawn()` takes. `set` only takes the components of the prefab. Any other component is a type error. `init` is synchronous and writes only through `set`.

When a prefab is built on other prefabs, the `init` of each base prefab runs first, in list order, and a base reached twice runs once. The own `init` runs last. The props of the prefab must include the props of its bases. If they do not, `definePrefab` is a type error that reads `init(props): props must include the base prefab props`:

**src/scout.ts**
```ts check
import { definePrefab } from '@gwenjs/core/actor'
import { Position, Velocity } from './prefabs'

const BasePrefab = definePrefab([Position], {
  init: (p: { x: number }, set) => set(Position, { x: p.x }),
})

export const ScoutPrefab = definePrefab([BasePrefab, Velocity], {
  init: (p: { x: number; vx: number }, set) => set(Velocity, { vx: p.vx }),
})

// `BasePrefab` is reached twice (alone, and inside `ScoutPrefab`): its `init` runs once.
export const PairPrefab = definePrefab([ScoutPrefab, BasePrefab])
```

An actor may take more props than its prefab. Extend the props of the prefab with `&`. The factory gets the prefab props plus your fields, and `spawn()` takes the same type:

**src/boss.ts**
```ts check
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'
import { Health } from './prefabs'
import { SpawnedEnemyPrefab, type EnemyProps } from './spawned-enemy'

export const BossActor = defineActor(
  SpawnedEnemyPrefab,
  (props: EnemyProps & { onDeath: () => void }) => {
    const health = useComponent(Health)

    onUpdate(() => {
      if (health.current <= 0) props.onDeath()
    })

    return {}
  },
)
```

## Write a row in place with `set.row`

`set.row(Component)` returns the row of that component. The row is pre-filled with the defaults. Write its fields in place. A field with no default holds no useful value: write it. `set.row` mixes with `set`: both write the same row. `set(Component, patch)` stays the usual form. Use `set.row` for many spawns per frame.

**src/bolt.ts**
```ts check
import { definePrefab } from '@gwenjs/core/actor'
import { Position, Velocity } from './prefabs'

export const BoltPrefab = definePrefab(
  [
    { def: Position, defaults: { x: 0, y: 0 } },
    { def: Velocity, defaults: { vx: 0, vy: 0 } },
  ],
  {
    init: (p: { x: number; y: number; vx: number }, set) => {
      const position = set.row(Position)
      position.x = p.x
      position.y = p.y
      // `set` still works next to `set.row`.
      set(Velocity, { vx: p.vx })
    },
  },
)
```

Never keep `set` or a row after `init` returns. In a dev build the check is complete: once `init` has returned, a kept `set` always throws [`CORE:PREFAB_INIT_ASYNC`](/api/errors#core-prefab-init-async), also in the `init` of a later spawn. In production, it may still write with no error in the `init` of a spawn two or more later. A row written late is not detected.

## Start position with `set.at`

`set.at(x, y, rotation)` gives an actor its start position. The third number of `set.at` is an angle in radians, not z. It is `0` when you leave it out. For 3D, use [`set.at3d`](#start-position-in-3d-with-set-at3d). The 2D transform is written before the factory runs, so the factory and `onStart` read it with `useTransform()`:

**src/turret.ts**
```ts check
import { defineActor, definePrefab, useTransform } from '@gwenjs/core/actor'
import { Health } from './prefabs'

export const TurretPrefab = definePrefab([Health], {
  init: (p: { x: number; y: number; angle?: number }, set) => set.at(p.x, p.y, p.angle),
})

export const TurretActor = defineActor(TurretPrefab, () => {
  const transform = useTransform()
  return { startX: transform.world.x }
})
```

The last `set.at` wins, so the one of your prefab replaces the one of its base prefabs. With no `set.at`, the actor has no transform until it calls `useTransform()`.

An explicit place wins over `set.at`.

`placeActor` and `children.add` write the pose before the actor factory. `placePrefab` runs `init` with `props` and writes the pose after the rows. For all three, an explicit `at` or `rotation` wins over `set.at`, field by field. Without them, `set.at` stands.

A place is an object with `at`, `rotation`, `scale` and `parent`. `spawn()` and the pool `acquire()` take one as their last argument, and follow the same rule. An actor `spawn` writes the pose before the actor factory, and `usePrefab().spawn` after the rows. On a reuse, `acquire` writes it before `onReset`. An actor pool applies `set.at` when it creates an instance and when it reuses one.

### Start position in 3D with `set.at3d`

`set.at3d(x, y, z, rotation?)` gives an actor its start pose on a 3D engine. `rotation` is a unit quaternion `{ x, y, z, w }`. It is the identity when you leave it out. The 3D transform is written before the factory runs, so the factory reads it with `useTransform3D()`:

**src/crate.ts**
```ts check
import { defineActor, definePrefab, useTransform3D } from '@gwenjs/core/actor'
import { Health } from './prefabs'

type Turn = { x: number; y: number; z: number; w: number }

export const CratePrefab = definePrefab([Health], {
  init: (p: { x: number; y: number; z: number; turn?: Turn }, set) =>
    set.at3d(p.x, p.y, p.z, p.turn),
})

export const CrateActor = defineActor(CratePrefab, () => {
  const transform = useTransform3D()
  return { startZ: transform.world.z }
})
```

The third number of `set.at` is an angle, never z. If `init` calls both `set.at` and `set.at3d`, the last call wins.

A place (`placeActor`, `placePrefab`, `useChildren().add`, `spawn`, `acquire`) sets the 3D transform of a `set.at3d` prefab. `at` takes `[x, y, z]`; with `[x, y]`, `z` is 0, not the one of `set.at3d`. `rotation` is an angle about z. `scale` and `parent` apply too. Each option you give wins over `set.at3d`, field by field. The parent must have a 3D transform: `set.at` and `placeGroup` give only a 2D one, so such a parent throws [`CORE:INVALID_PARENT`](/api/errors#core-invalid-parent).

An actor pool applies `set.at3d` when it creates an instance and when it reuses one. On reuse, the scale is the `scale` of the place, else 1.

An actor with no prefab needs no `set.at3d`: an `at` of three numbers places it in 3D, see [Spawn at a place](/essentials/actors#spawn-at-a-place). A `definePrefab([])` is a prefab: give it `set.at3d`. A 2D game on a 3D engine gives two numbers.

On a physics2d engine, `set.at3d` throws [`CORE:SPAWN_POSE_3D_UNAVAILABLE`](/api/errors#core-spawn-pose-3d-unavailable) and nothing is created.

## Spawn Overrides

`usePrefab(...).spawn()` takes no field overrides. `spawn(props, place?)` gives the props to the `init` of the prefab, as an actor spawn does, and `init` decides which fields they set. A prefab with no `init` takes only the place: `spawn(place?)`. An `init` that declares no props takes `spawn(undefined, place)`:

**src/spawn.ts**
```ts check
import { usePrefab } from '@gwenjs/core/actor'
import { EnemyPrefab } from './prefabs'
import { SpawnedEnemyPrefab } from './spawned-enemy'

export function spawnEnemies() {
  const enemy = usePrefab(SpawnedEnemyPrefab)

  // Position from the props, Health stays at its defaults
  enemy.spawn({ x: 200, y: 300 })

  // Give this enemy more health
  enemy.spawn({ x: 100, y: 100, hp: 100 })

  // No `init`: every prefab default, at a place
  usePrefab(EnemyPrefab).spawn({ at: [400, 80] })
}
```

::: tip Component defaults vs prefab defaults
`defineComponent` accepts a `defaults` field for component-level fallbacks. Prefab `defaults` override those, and what `init` writes overrides both. The priority chain is: `init` → prefab defaults → component defaults.
:::

## Direct Spawning with `usePrefab`

For entities that are pure data — no lifecycle, no public API, queried only by systems — you can use `usePrefab()` directly to get a low-level spawn handle:

**src/obstacle.ts**
```ts check
import { definePrefab, usePrefab } from '@gwenjs/core/actor'
import { Position } from './prefabs'

const ObstaclePrefab = definePrefab([Position], {
  init: (p: { x: number; y: number }, set) => set(Position, { x: p.x, y: p.y }),
})

export function placeObstacle() {
  // Inside an actor or system factory:
  const obstacle = usePrefab(ObstaclePrefab)
  const id = obstacle.spawn({ x: 100, y: 200 })
  obstacle.despawn(id)
}
```

The scope that made the handle owns what it spawns: the entities are destroyed when the scene, system or actor ends. In a scene, spawn from `onEnter`: a spawn in the scene factory throws [`CORE:SCENE_SPAWN_IN_FACTORY`](/api/errors#core-scene-spawn-in-factory). A handle made outside any scope owns nothing.

This is an escape hatch for cases like static map geometry or data seeds. **For anything with rendering, movement, or lifecycle, wrap it in an actor.**

## Errors you may meet

| Error | Cause | Fix |
|---|---|---|
| [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/api/errors#core-prefab-set-unknown-component) | `set(Component, patch)` or `set.row(Component)` inside a prefab `init` got a component the prefab does not hold. In a pool reuse, `init` wrote a component the slot no longer has, because a previous life removed it. | Add the component to the prefab list, or write it in the actor factory. In a pool, do not remove prefab components from a pooled actor, or write this component in `onReset` after adding it back. |
| [`CORE:PREFAB_INIT_ASYNC`](/api/errors#core-prefab-init-async) | A prefab `init` returned a promise, or its `set` was called after `init` returned. | Move the asynchronous work to `onStart`, and write the result through `useComponent`. |
| [`CORE:SPAWN_POSE_3D_UNAVAILABLE`](/api/errors#core-spawn-pose-3d-unavailable) | A prefab `init` called `set.at3d(x, y, z)` on a `physics2d` engine, which has no 3D transform. | Use `set.at(x, y, rotation)` on a 2D engine. |

## API Summary

| Function | Description |
|---|---|
| `definePrefab(components)` | Declare a component layout |
| `definePrefab(components, { init })` | The same, with spawn props: `init` writes component fields before the entity exists |
| `defineActor(prefab, factory)` | Wrap a prefab with lifecycle and public API — primary use |
| `usePrefab(PrefabDef)` | Low-level spawn handle (no lifecycle) |
| `handle.spawn(props, place?)` | Create an entity with the props of `init`, at a place, returns entity ID |
| `handle.spawn(place?)` | The same, for a prefab with no `init` |
| `handle.despawn(id)` | Remove a spawned entity |

## Next Steps

- **[Actors](/essentials/actors)** — Add lifecycle, update logic, and a public API to your prefab.
- **[Scenes](/essentials/scenes)** — Register and control actors from a scene.
- **[Systems](/essentials/systems)** — Write batch logic over all entities matching a prefab's components.
