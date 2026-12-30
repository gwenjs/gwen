---
title: Systems
description: Systems are where all game logic lives in GWEN. Learn to define them, query entities, and use all system-context composables.
---

# Systems

A **system** is a function that runs every frame and reads/writes component data. Systems are the game logic layer of GWEN's ECS.

::: info Auto-imports
In a GWEN project, composables are available without any `import` statement — the framework generates global type declarations at build time. You write `defineSystem(...)`, `useQuery(...)`, `onUpdate(...)` directly, with no import.

One exception requires an explicit import:
```ts check
import { useHook, emit } from '@gwenjs/core'  // event system
```
:::

## Setup vs Runtime

The `defineSystem` factory body runs **once** when the system is installed — this is the *setup phase*. Frame callbacks (`onUpdate`, etc.) run every frame — this is the *runtime phase*.

A factory that throws leaves nothing behind: its `onCleanup` callbacks run, and none of its hooks or timers stays.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

const Velocity = defineComponent({
  name: "Velocity",
  schema: { x: Types.f32, y: Types.f32 },
});

export const MovementSystem = defineSystem(() => {
  const query = useQuery([Position, Velocity]);

  onUpdate((dt) => {
    for (const chunk of query) {
      const pos = chunk.get(Position);
      const vel = chunk.get(Velocity);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + (vel.x[row] ?? 0) * dt;
      }
    }
  });
});
```

`defineSystem()` returns a **factory function** — call it to produce a plugin, then pass that to `useSystem()` inside a scene:

```ts check
import { defineScene, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

const MovementSystem = defineSystem("MovementSystem", () => {});

export default defineScene("Level", () => {
  // In a scene:
  useSystem(MovementSystem());
});
```

## Querying Entities

`useQuery()` returns a `Query` of the entities that have every listed component. The rows change as entities gain or lose those components.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

const Velocity = defineComponent({
  name: "Velocity",
  schema: { x: Types.f32, y: Types.f32 },
});

export const MovementSystem = defineSystem(() => {
  const query = useQuery([Position, Velocity]);

  onUpdate((dt) => {
    for (const chunk of query) {
      const pos = chunk.get(Position);
      const vel = chunk.get(Velocity);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + (vel.x[row] ?? 0) * dt;
        pos.y[row] = (pos.y[row] ?? 0) + (vel.y[row] ?? 0) * dt;
      }
    }
  });
});
```

`chunk.entityId(row)` is the `bigint` id of that row. `query.each()` and `entity.get(Def)` are the per-entity path. `entity.get` returns a snapshot.

A write in one system's chunk loop is visible to a later system in the same frame:

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsStorageSystemsPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const id = engine.createEntity();
engine.addComponent(id, Position, { x: 1, y: 0 });

await engine.use(
  defineSystem("docs-storage-writer", () => {
    const query = useQuery([Position]);
    onUpdate(() => {
      for (const chunk of query) {
        const pos = chunk.get(Position);
        for (let row = 0; row < chunk.count; row += 1) pos.x[row] = 7;
      }
    });
  })(),
);

let readBack = 0;
await engine.use(
  defineSystem("docs-storage-reader", () => {
    const query = useQuery([Position]);
    onUpdate(() => {
      for (const chunk of query) {
        const pos = chunk.get(Position);
        readBack = pos.x[0] ?? 0;
      }
    });
  })(),
);

await engine.startExternal();
await engine.advance(0.016);
assert.equal(readBack, 7);
```

## Find one entity

`query.first()` returns the id of one entity. `query.find(test)` returns the id of the first entity whose row passes `test(chunk, row)`. Both return `undefined` when none does. `query.some(test)` returns `true` or `false`. Each call stops at the first match. A query has no order. Sleeping entities (released by an actor pool) are skipped. A structural change made in `test` applies after the search, or when the outermost loop on a query closes. Do not keep `chunk` after `test` returns.

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
const Health = defineComponent({ name: "DocsFindHealth", schema: { hp: Types.f32 } });
const down = engine.createEntity();
engine.addComponent(down, Health, { hp: 0 });
let seen: unknown[] = [];
await engine.use(
  defineSystem("docs-find-one", () => {
    const enemies = useQuery([Health]);
    onUpdate(() => {
      const out = enemies.find((chunk, row) => (chunk.get(Health).hp[row] ?? 0) <= 0);
      const up = enemies.some((chunk, row) => (chunk.get(Health).hp[row] ?? 0) > 0);
      seen = [enemies.first(), out, up];
    });
  })(),
);
await engine.startExternal();
await engine.advance(0.016);
assert.deepEqual(seen, [down, down, false]);
```

## Following another entity with useComponentLookup

A `Types.entity` field holds a reference to another entity: `{ index, generation }`. `useComponentLookup(def)` turns that reference into a row of `def`, with no allocation. Call it in the system factory, next to `useQuery`. Each frame, read `refs.index[row]` and `refs.generation[row]` from the chunk, pass them to `lookup.locate(index, generation)`, then read `lookup.columns`.

`locate` returns the row of the entity inside its chunk, or `-1`. It returns `-1` for a destroyed entity, an old generation on a recycled index, an entity without the component, a dormant entity, an index past `engine.maxEntities` and the NULL reference of an entity field (both lanes 4294967295). `lookup.columns` holds the column views of the chunk of the last `locate` that found a row. It is a cursor, so the rule is:

- Read `lookup.columns` right after the `locate` that returned a row. Do not keep it across the next `locate`: the next entity may sit in another chunk.
- A `locate` that returns `-1` leaves `columns` as it was. Before any hit, `columns` is empty.
- In a dev build, reading `lookup.columns` throws `CORE:COMPONENT_LOOKUP_STALE` when the entity storage changed since the last `locate` that found a row: a component was gained or lost (this includes spawning with components and destroying an entity that has some), or an entity was put to sleep or woken. The check is global: a component of any type counts, not only the one you look up. Call `locate` again. While a chunk loop is open, a queued change does not count; once the loop closes it is applied, and `columns` is stale until the next `locate`. A wasm memory growth with no such change is not detected: call `locate` again after anything that can grow memory. Prod builds do not check. See [CORE:COMPONENT_LOOKUP_STALE](/api/errors#core-component-lookup-stale).

One index per engine and component serves every lookup of that component. It rebuilds when the entity storage changes (any entity gains or loses a component of any type, is destroyed with components, goes dormant or wakes) and when wasm memory grows. Between rebuilds `locate` and `columns` allocate nothing. A `locate` that rebuilds the index can grow wasm memory and detach the views you took before it, and the first `locate` of the index rebuilds, and so does any `locate` after a storage change or a memory growth. Take `chunk.get(Def)` again after it: the example below reads `refs` and `pos` inside the row loop for that reason, and `chunk.get` allocates nothing while the views are cached. `useComponentLookup` is exported by `@gwenjs/core/system` and never logs `CORE:QUERY_PER_ENTITY_PATH`.

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useComponentLookup, useQuery } from "@gwenjs/core/system";
import { unpackEntityId } from "@gwenjs/schema";

const NULL_LANE = 4294967295;

const Position = defineComponent({
  name: "DocsLookupPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Follower = defineComponent({
  name: "DocsLookupFollower",
  schema: { target: Types.entity },
});

const target = engine.createEntity();
engine.addComponent(target, Position, { x: 40, y: 2 });
const follower = engine.createEntity();
engine.addComponent(follower, Position, { x: 0, y: 0 });
engine.addComponent(follower, Follower, { target: unpackEntityId(target) });

await engine.use(
  defineSystem("docs-lookup-follow", () => {
    const followers = useQuery([Follower, Position]);
    const lookup = useComponentLookup(Position);
    onUpdate(() => {
      for (const chunk of followers) {
        for (let row = 0; row < chunk.count; row += 1) {
          const refs = chunk.get(Follower).target;
          const at = lookup.locate(refs.index[row] ?? NULL_LANE, refs.generation[row] ?? NULL_LANE);
          if (at < 0) continue;
          const pos = chunk.get(Position);
          pos.x[row] = lookup.columns.x[at] ?? 0;
          pos.y[row] = lookup.columns.y[at] ?? 0;
        }
      }
    });
  })(),
);

await engine.startExternal();
await engine.advance(0.016);
assert.equal(engine.getComponent(follower, Position)?.x, 40);
assert.equal(engine.getComponent(follower, Position)?.y, 2);
```

## Reading one entity

The chunk loop is the default. `query.each()` reads one entity. From a system or from a plugin's own update hook it logs code `CORE:QUERY_PER_ENTITY_PATH`. `useComponent` reads one entity. Either form logs the same code when it is called from a system or from a plugin's own update hook in an update phase. A handler that a plugin update hook calls synchronously runs inside that hook, so it logs too. Deprecated: `createLiveQuery` logs it too, when its result is iterated from a system or from a plugin's own update hook.

## Frame Phases

Register callbacks in the correct phase for your use case:

| Composable | Phase | Typical use |
|---|---|---|
| `onBeforeUpdate(fn)` | Before physics/WASM | Input sampling, pre-simulation |
| `onUpdate(fn)` | Main update | Game logic, AI, movement |
| `onAfterUpdate(fn)` | Post-update | State sync, scoring |
| `onRender(fn)` | Render | Draw calls. Receives the interpolation factor `alpha`, not a delta time |

```ts check
import {
  defineSystem,
  onAfterUpdate,
  onBeforeUpdate,
  onRender,
  onUpdate,
} from "@gwenjs/core/system";

export const InputSystem = defineSystem(() => {
  onBeforeUpdate((dt) => { /* read input */ })
  onUpdate((dt)       => { /* apply movement */ })
  onAfterUpdate((dt)  => { /* update debug HUD */ })
  onRender(()         => { /* draw debug overlay */ })
})
```

## Dependency Injection

Systems declare typed dependencies as parameters. The scene wires them at setup time, keeping the system decoupled from concrete implementations.

```ts check
import { defineSystem, onUpdate } from "@gwenjs/core/system";

export const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => {
  onUpdate(() => target.takeDamage(5))
})
```

In the scene, pass the concrete value:

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<void, { takeDamage(n: number): void }>;
const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => {
  onUpdate(() => target.takeDamage(5))
})

export default defineScene("Level", () => {
  const player = useActor(PlayerActor)
  useSystem(CombatSystem(player))  // player satisfies the interface
});
```

## Accessing Services

Use `useService(key)` to access a value provided by a plugin. Resolved once at setup time, used as a closure in callbacks.

```ts check
import { defineSystem, onUpdate, useService } from "@gwenjs/core/system";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    audio: { play(name: string): void };
  }
}

export const AudioSystem = defineSystem(() => {
  const audio = useService('audio')  // provided by an audio plugin

  onUpdate(() => {
    // use audio service
  })
})
```

## Listening to Events

Use `useHook()` to subscribe to an engine or game event. The subscription is automatically removed when the scene exits.

```ts check
import { useHook } from '@gwenjs/core'
import { defineSystem } from '@gwenjs/core/system'

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'player:scored': (points: number) => void
  }
}

export const ScoreSystem = defineSystem(() => {
  let score = 0

  useHook('enemy:die', () => {
    score += 100
  })

  useHook('player:scored', (points: number) => {
    score += points
  })
})
```

::: info Explicit import required
`useHook` and `emit` are not auto-imported — always import them from `@gwenjs/core`.
:::

## Using Actors in a System

Use `useActor(def)` inside a system body to get a handle for spawning and despawning actor instances. GWEN auto-discovers and installs the actor plugin — no separate scene declaration needed.

```ts check
import { type ActorDefinition, useActor } from '@gwenjs/core/actor'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const AsteroidActor: ActorDefinition<{ x: number; y: number }, void>
declare const shouldSpawn: boolean
declare function randomX(): number

export const SpawnSystem = defineSystem(() => {
  const asteroid = useActor(AsteroidActor)

  onUpdate((dt) => {
    if (shouldSpawn) {
      asteroid.spawn({ x: randomX(), y: -10 })
    }
  })
})
```

## Navigating Between Scenes

Use `useScenes()` to get the scene navigator from a system. Call `scenes.replace(name)` to move to another scene. See [Scene Navigation](/essentials/scene-navigation).

```ts check
import { useScenes } from '@gwenjs/core/scene'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const noLivesRemaining: boolean

export const GameOverSystem = defineSystem(() => {
  const scenes = useScenes()

  onUpdate(() => {
    if (noLivesRemaining) {
      scenes.replace('GameOver')
    }
  })
})
```

## System Naming

The engine uses a name for deduplication and debugging. With `gwen()` or `gwenVitePlugin()`, the name is **injected automatically** from the exported variable name. Without the Vite plugin (tests, Node.js), pass it explicitly:

```ts check
import { defineSystem } from '@gwenjs/core/system'

// ✅ With Vite plugin — name inferred from export const
export const MovementSystem = defineSystem(() => {})

// ✅ Without Vite plugin — explicit name
export const NamedMovementSystem = defineSystem('MovementSystem', () => {})
```

## SystemHandle — Lifecycle Control

`useSystem()` returns a `SystemHandle`:

```ts check
import { type ActorDefinition, useActor } from '@gwenjs/core/actor'
import { defineScene, useSystem } from '@gwenjs/core/scene'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const PlayerActor: ActorDefinition<void, { takeDamage(n: number): void }>
const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => {
  onUpdate(() => target.takeDamage(5))
})

export default defineScene('Level', () => {
  const player = useActor(PlayerActor)
  const combat = useSystem(CombatSystem(player))

  combat.pause()            // stop frame callbacks, preserve state
  combat.resume()           // restart callbacks
  combat.destroy()          // end it: its onCleanup runs, it never comes back
  combat.active             // boolean — true if running
})
```

::: warning Manual pause vs scene overlay
If a scene overlay (e.g. a pause menu) freezes the underlying scene, systems are automatically scene-paused by the engine. A system you paused yourself **will not** be reactivated when the overlay closes — only the engine's scene-pause is cleared. Call `combat.resume()` explicitly when your cutscene ends.
:::

## API Summary

| | |
|---|---|
| `defineSystem(factory)` | Declare a system |
| `useQuery([...defs])` | Chunk query for entities that have every component |
| `chunk.get(Def).field[row]` | Live column for one row |
| `chunk.entityId(row)` | Entity id (`bigint`) at that row |
| `query.first()` | Id of one matching entity, or `undefined` |
| `query.find(test)` | Id of the first entity that passes `test(chunk, row)`, or `undefined` |
| `query.some(test)` | `true` when one entity passes `test(chunk, row)` |
| `useComponentLookup(def)` | Resolve a `Types.entity` reference to a row of `def`: `locate(index, generation)` then `columns` |
| `entity.get(def)` | Per-entity snapshot from `query.each()` |
| `onBeforeUpdate(fn)` | Before-update frame callback |
| `onUpdate(fn)` | Main update frame callback |
| `onAfterUpdate(fn)` | After-update frame callback |
| `onRender(fn)` | Render frame callback |
| `useService(key)` | Access a service provided by a plugin |
| `useHook(name, fn)` | Subscribe to an event — `import { useHook } from '@gwenjs/core'` |
| `useActor(def)` | Spawn/despawn actor instances |
| `useScenes()` | Get the scene navigator |
| `SystemHandle.pause()` | Pause frame callbacks |
| `SystemHandle.resume()` | Resume frame callbacks |
| `SystemHandle.destroy()` | End the system: its `onCleanup` runs, it never comes back |
| `SystemHandle.active` | `true` if system is running |

## Next Steps

- **[Actors](/essentials/actors)** — Per-instance game objects with their own lifecycle.
- **[Scenes](/essentials/scenes)** — Register systems and control them at runtime.
- **[Hooks](/essentials/hooks)** — Define and use typed custom events.
