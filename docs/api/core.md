---
title: "@gwenjs/core"
description: "API reference for @gwenjs/core."
---

# @gwenjs/core API Reference

`pnpm add @gwenjs/core`

## `@gwenjs/core` — Engine

The flat import. Engine bootstrap, shared types, WASM utilities.

**Key exports:** `createEngine`, `useEngine`, `GwenContextError`, `GwenPlugin` (type), `GwenEngine` (type), `GwenProvides` (type), `GwenRuntimeHooks` (type), `createLogger`, `setupGwen`, `watchPause`.

**Usage:**
```ts check
import { createEngine, useEngine, createLogger } from '@gwenjs/core'
```

### Engine

### setupGwen(options)

**Signature:**
```ts check
import { setupGwen, type GwenEngine, type GwenEngineOptions } from "@gwenjs/core";

const check: (options?: GwenEngineOptions) => Promise<GwenEngine> = setupGwen;
```

**Description.** Loads the WASM core and creates the engine. This is the entry point for an application. In the browser, `createEngine()` loads the light WASM bridge from the page origin when no `_bridge` is given. In Node, import from `@gwenjs/core/node`. `engine.start()` returns a promise. It throws `CORE:WASM_NOT_INITIALIZED` when that bridge is not active.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| options | `GwenEngineOptions` | Engine configuration (`variant`, `maxEntities`, `debug`, `logger`, `introspection`). |

`introspection.maxPageSize` is the largest `limit` that the dev-only introspection service accepts for an `entities` page (see [Introspection contract](/api/schema#introspection-contract)). It is an integer from `1` to `2_000_000`. The default is `1000`. Set it on `createEngine` or `setupGwen`. Development and production builds both check it, and a value outside that range throws `CORE:INVALID_CONFIG`. It is not a `gwen.config.ts` field.

`logger.providers` receives every engine message. The default is the console provider. `[]` delivers nothing. `logger.minLevel`, when set, wins over `debug`. When `minLevel` is omitted, `debug: true` lowers the minimum level to `debug`; otherwise it is `warn`.

**Returns:** `Promise<GwenEngine>` — the engine, with WASM loaded.

**Example:**
```ts check
import { setupGwen } from "@gwenjs/core";

const engine = await setupGwen({
  maxEntities: 10_000,
  variant: "physics2d",
  debug: true,
});
await engine.start();
```

### useEngine()

**Signature:**
```ts check
import { useEngine, type GwenEngine } from "@gwenjs/core";

const check: () => GwenEngine = useEngine;
```

**Description.** Returns the current engine instance inside a system setup or composable. Must be called during system initialization.

**Returns:** `GwenEngine` — the active engine.

**Example:**
```ts check
import { useEngine } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";

export const MySystem = defineSystem("MySystem", () => {
  const engine = useEngine();
  console.log(engine.deltaTime);
});
```

### engine.getCapacity()

**Signature:**
```ts check
import type { EngineCapacity, GwenEngine } from "@gwenjs/core";

export function check(engine: GwenEngine): EngineCapacity {
  return engine.getCapacity();
}
```

**Description.** Counts component types and entities on this engine. `componentTypes.max` is `128`. `componentTypes.used` drops when `unuse` releases types that plugin first registered synchronously in `setup`. Types with live rows or live queries are kept. `entities.alive` is the live entity count. `entities.max` is `maxEntities`.

**Returns:** `EngineCapacity` — `{ componentTypes: { used, max }, entities: { alive, max } }`.

**Example:**
```ts run
import assert from "node:assert/strict";

const { componentTypes, entities } = engine.getCapacity();
assert.equal(componentTypes.max, 128);
assert.equal(entities.alive, 0);
```

### isEntityDormant(engine, id)

**Signature:**
```ts check
import { isEntityDormant, type EntityId, type GwenEngine } from "@gwenjs/core";

const check: (engine: GwenEngine, id: EntityId) => boolean = isEntityDormant;
```

**Description.** Returns `true` when `id` is a live entity that its actor pool released. The pool marks it dormant when the `release()` is flushed, at the end of the frame, so it reads `false` in the frame of the `release()`. It wakes when an `acquire()` reuses its slot. A dead entity, a stale generation, an index never allocated, an index past the capacity and the empty reference (index and generation 4294967295) read `false`. A pooled actor needs at least one component for the pool to mark it dormant: one with no component row always reads `false`. Throws `CORE:INVALID_ENTITY_ID` when `id` is not a bigint, and `CORE:ENGINE_DISPOSED` once the engine has stopped.

**Returns:** `boolean` — `true` only for a live, dormant entity.

**Example:**
```ts run
import assert from "node:assert/strict";
import { defineComponent, isEntityDormant, Types } from "@gwenjs/core";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "@gwenjs/core/actor";

const Body = defineComponent({ name: "DocsApiDormantBody", schema: { x: Types.f32 } });
const BodyActor = defineActor(definePrefab([{ def: Body, defaults: { x: 0 } }]), () => ({}));
const BodyPool = defineActorPool(BodyActor, { size: 4 });

await engine.use(BodyActor.plugin);
await engine.use(BodyPool.plugin);
const pool = engine.run(() => useActorPool(BodyPool));
const id = engine.run(() => pool.acquire());

pool.release(id);
assert.equal(isEntityDormant(engine, id), false); // the release is flushed at the end of the frame
await engine.advance(1 / 60);
assert.equal(isEntityDormant(engine, id), true);
```

### getComponentAfterPendingOps(engine, id, def)

**Signature:**
```ts check
import {
  getComponentAfterPendingOps,
  type ComponentDefinition,
  type ComponentSchema,
  type EntityId,
  type GwenEngine,
  type InferComponent,
} from "@gwenjs/core";

const check: <D extends ComponentDefinition<ComponentSchema>>(
  engine: GwenEngine,
  id: EntityId,
  def: D,
) => Readonly<InferComponent<D>> | undefined = getComponentAfterPendingOps;
```

**Description.** For a plugin that must know, inside an open chunk loop, what an entity will hold. The loop holds back `destroyEntity`, `removeComponent` and the `addComponent` of a component the entity does not have, or whose removal is waiting: `getComponent` and `hasComponent` do not see them yet. An add of a component the entity already has applies at once. This function answers what `getComponent` will answer once the ops waiting now are applied: the values of a waiting add with its defaults, and `undefined` for a row that is or will be gone. When nothing waits on the row, it answers as `getComponent`. The result is a snapshot: writing in it changes nothing, and a later write asks for a new read. What the factory of a waiting actor will do is not counted. Throws `CORE:INVALID_ENTITY_ID` when `id` is not a bigint, also for a component the engine never registered (`getComponent` answers `undefined` for that one), and `CORE:ENGINE_DISPOSED` once the engine has stopped.

**Returns:** `Readonly<InferComponent<D>> | undefined` — the row, or `undefined` when the entity is or will be without it.

**Example:**
```ts run
import assert from "node:assert/strict";
import { defineComponent, getComponentAfterPendingOps, Types } from "@gwenjs/core";
import { useQuery } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsApiPendingHealth",
  schema: { current: Types.f32, max: Types.f32 },
  defaults: { current: 100, max: 100 },
});
const first = engine.createEntity();
engine.addComponent(first, Health, {});

for (const _chunk of engine.run(() => useQuery([Health]))) {
  const id = engine.createEntity();
  engine.addComponent(id, Health, { current: 5 });
  assert.equal(engine.getComponent(id, Health), undefined); // the add waits
  assert.deepEqual(getComponentAfterPendingOps(engine, id, Health), { current: 5, max: 100 });

  engine.removeComponent(first, Health);
  assert.equal(engine.hasComponent(first, Health), true); // the removal waits
  assert.equal(getComponentAfterPendingOps(engine, first, Health), undefined);
}
```

### isAliveAfterPendingOps(engine, id)

**Signature:**
```ts check
import { isAliveAfterPendingOps, type EntityId, type GwenEngine } from "@gwenjs/core";

const check: (engine: GwenEngine, id: EntityId) => boolean = isAliveAfterPendingOps;
```

**Description.** Tells a destroyed entity from a live one that has lost a component: `getComponentAfterPendingOps` answers `undefined` for both. While a chunk loop is open, the engine holds back `createEntity` and `destroyEntity`: `engine.isAlive` answers `false` for an entity made there and `true` for one destroyed there. This function counts both. When nothing waits, it answers as `engine.isAlive`. A destroyed entity and an id whose slot was reused read `false`. Throws `CORE:INVALID_ENTITY_ID` when `id` is not a bigint, and `CORE:ENGINE_DISPOSED` once the engine has stopped, as `getComponentAfterPendingOps` does (`engine.isAlive` still answers then).

**Returns:** `boolean` — `true` only for an entity that is or will be alive.

**Example:**
```ts run
import assert from "node:assert/strict";
import {
  defineComponent,
  getComponentAfterPendingOps,
  isAliveAfterPendingOps,
  Types,
} from "@gwenjs/core";
import { useQuery } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsApiAliveHealth",
  schema: { current: Types.f32 },
  defaults: { current: 100 },
});
const removed = engine.createEntity();
const destroyed = engine.createEntity();
engine.addComponent(removed, Health, {});
engine.addComponent(destroyed, Health, {});

for (const _chunk of engine.run(() => useQuery([Health]))) {
  engine.removeComponent(removed, Health);
  engine.destroyEntity(destroyed);

  // Both are without the component.
  assert.equal(getComponentAfterPendingOps(engine, removed, Health), undefined);
  assert.equal(getComponentAfterPendingOps(engine, destroyed, Health), undefined);
  // Removed: still alive. Destroyed: not alive.
  assert.equal(isAliveAfterPendingOps(engine, removed), true);
  assert.equal(isAliveAfterPendingOps(engine, destroyed), false);
  assert.equal(engine.isAlive(destroyed), true); // the destroy waits
}
```

### engine.timeScale

**Type:** `number` — mutable, default `1`.

Global time multiplier applied to every frame's delta time before it reaches systems and actors.

| Value | Effect |
|---|---|
| `1` | Normal speed (default) |
| `0` | The step `dt` is `0`. The state does not change. |
| `0.5` | Half speed (slow motion) |
| `2` | Double speed |

Clamped to `[0, 100]` at runtime. Applied after the `maxDeltaSeconds` safety cap — time dilation never causes physics instability.

```ts run
import assert from "node:assert/strict";

// The step dt becomes 0. The state does not change.
engine.timeScale = 0

// Bullet time
engine.timeScale = 0.2

// SimCity fast-forward
engine.timeScale = 4

// Normal speed
engine.timeScale = 1
assert.equal(engine.timeScale, 1);
```

::: tip Step dt
`engine.timeScale` scales the step `dt` only. There is no `pause()` and no `paused` state. `timeScale` of `0` makes the step `dt` `0`. The state does not change.
:::

### defineComponent(options)

**Signature:**
```ts check
import {
  defineComponent,
  type ComponentBody,
  type ComponentDefinition,
  type ComponentSchema,
} from "@gwenjs/core";

interface DefineComponentSignature {
  // Object form (recommended)
  <const N extends string, S extends ComponentSchema>(config: {
    name: N;
    schema: S;
  }): ComponentDefinition<S, N>;
  // Factory form (dynamic schema)
  <const N extends string, S extends ComponentSchema>(
    name: N,
    factory: () => ComponentBody<S>,
  ): ComponentDefinition<S, N>;
}

const check: DefineComponentSignature = defineComponent;
```

**Description.** Defines an SoA (Structure-of-Arrays) component type. The data lives in typed WASM buffers — components have no lifecycle hooks.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| `options.name` | `string` | Unique component name |
| `options.schema` | `S` | WASM fields and types (`Types.f32`, `Types.i32`, etc.) |

**Returns:** `ComponentDefinition<S, N>` — a definition to reference in prefabs and queries.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";

export const Health = defineComponent({
  name: "Health",
  schema: {
    hp: Types.f32,
    maxHp: Types.f32,
  },
});
```

### Types

**Signature:**
```ts check
import { Types } from "@gwenjs/core";

type Listed =
  | "f32"
  | "f64"
  | "i32"
  | "i64"
  | "u32"
  | "u64"
  | "bool"
  | "string"
  | "persistentString"
  | "vec2"
  | "vec3"
  | "vec4"
  | "quat"
  | "color"
  | "entity";

// `true` only when `Types` holds exactly these keys: an extra or a missing key fails to compile.
type SameKeys = [Exclude<keyof typeof Types, Listed>, Exclude<Listed, keyof typeof Types>] extends [
  never,
  never,
]
  ? true
  : false;
const sameKeys: SameKeys = true;
```

**Description.** Type constants for defining component schemas. Keys: `f32`, `f64`, `i32`, `i64`, `u32`, `u64`, `bool`, `string`, `persistentString`, `vec2`, `vec3`, `vec4`, `quat`, `color`, `entity`.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";

export const Spawner = defineComponent({
  name: "Spawner",
  schema: {
    position: Types.f32,
    count: Types.i32,
  },
});
```

### createLogger(tag, options?)

**Signature:**
```ts check
import { createLogger, type CreateLoggerOptions, type IGwenLogger } from "@gwenjs/core";

const check: (tag: string, options?: CreateLoggerOptions) => IGwenLogger = createLogger;
```

**Description.** Creates a standalone logger for `tag`. The default minimum level is `warn`: `debug` and `info` are not delivered. The default provider writes to the console.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| tag | `string` | Logger label |
| options.minLevel | `'debug' \| 'info' \| 'warn' \| 'error'` | Minimum level delivered. Default: `'warn'` |
| options.providers | `readonly IGwenLogProvider[]` | Destinations. Default: one console provider. `[]` delivers nothing |
| options.getFrame | `() => number` | When present, every entry includes `frame`. `0` is kept |

**Returns:** `IGwenLogger` — with the methods `.info()`, `.warn()`, `.error()`, `.debug()`

**Example:**
```ts check
import { createLogger } from "@gwenjs/core";

const log = createLogger("Player");
log.warn("Player spawned");
```

### CoreErrorCodes

**Signature:**
```ts check
import { CoreErrorCodes } from "@gwenjs/core";

// Each key maps to its code, prefixed with `CORE:`.
const outside: "CORE:OUTSIDE_ENGINE_CONTEXT" = CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT;
const hookName: "CORE:HOOK_NAME_INVALID" = CoreErrorCodes.HOOK_NAME_INVALID;
```

**Description.** Object of the error codes thrown by the core engine. Each value is its key prefixed with `CORE:`.

### watchPause(scope, fn)

**Signature:**
```ts check
import { watchPause } from "@gwenjs/core";
import type { IGwenScope } from "@gwenjs/schema";

const check: (scope: IGwenScope, fn: (paused: boolean) => void) => () => void = watchPause;
```

**Description.** For plugin authors. Calls `fn` with whether `scope` is paused, at once, then at each change, never with the same answer twice in a row. A `scope.state` that reads `covered` or `asleep` says nothing of a pause, and this function does. What counts: a `pause()` of the game, the pool of an actor, the pause of an actor for a state of its `useStates()`, and a scene that pauses its systems while it enters. A modal scene and a sleeping scene do not count: read `scope.state` for them. Once the scope has ended, `fn` is not called. A `fn` that throws at once is not kept, and the caller gets the error. A later throw goes to the error bus as `CORE:PLUGIN_RUNTIME_ERROR`, and the other watchers still run. A scope that GWEN did not make gets `scope.state === "dormant"` at once, then follows its `onStateChange` on `active` and `dormant` only. Its end is not checked, even at the first call, and a later throw goes to whoever calls its listeners, not to the error bus.

**Returns:** `() => void` — stops the calls.

**Example:**
```ts run
import assert from "node:assert/strict";
import { watchPause } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";
import { getCurrentScope } from "@gwenjs/kit";

const heard: boolean[] = [];
let pause = () => {};
let resume = () => {};
const Watcher = defineSystem("DocsApiWatchPause", () => {
  const scope = getCurrentScope();
  assert.ok(scope);
  scope.onCleanup(watchPause(scope, (paused) => heard.push(paused)));
  pause = () => scope.pause();
  resume = () => scope.resume();
});
await engine.use(Watcher());

pause();
pause();
resume();
assert.deepEqual(heard, [false, true, false]);
```

## `@gwenjs/core/system`

System definition and frame-loop composables.

**Exports:** `defineSystem`, `onUpdate`, `onBeforeUpdate`, `onAfterUpdate`, `onRender`, `useQuery`, `useService`, `useWasmModule`, `useComponentLookup`, `useComponent`

**Usage:**
```ts check
import { defineSystem, onUpdate, onBeforeUpdate, onAfterUpdate, onRender } from '@gwenjs/core/system'
import { useQuery, useService, useWasmModule, useComponentLookup, useComponent } from '@gwenjs/core/system'
```

### Systems

#### defineSystem(setup)

**Signature:**
```ts check
import { defineSystem, type DiscoverablePlugin } from "@gwenjs/core/system";

const check: {
  <Args extends unknown[]>(setup: (...args: Args) => void): (...args: Args) => DiscoverablePlugin;
  <Args extends unknown[]>(
    name: string,
    setup: (...args: Args) => void,
  ): (...args: Args) => DiscoverablePlugin;
} = defineSystem;
```

**Description.** Defines a system that runs once during initialization. Use lifecycle hooks and queries inside setup.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| name | `string` | System name (optional; the Vite plugin injects it when it is omitted) |
| setup | `function` | Setup function called once at initialization |

**Returns:** a factory `(...args) => DiscoverablePlugin`. Call it to get the plugin to register in a scene.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiMovePos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Velocity = defineComponent({
  name: "DocsApiMoveVel",
  schema: { x: Types.f32, y: Types.f32 },
});

export const moveSystem = defineSystem(() => {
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

#### useQuery(components)

**Signature:**
```ts check
import { useQuery, type ComponentDef, type Query } from "@gwenjs/core/system";

const check: <const C extends readonly ComponentDef[]>(components: C) => Query<C> = useQuery;
```

**Description.** Creates a query that iterates chunks of entities with the specified components. A structural change made inside an open chunk loop (create, destroy, add, remove, or a dormancy toggle) applies when the outermost loop closes. An actor factory and its `onStart` wait for it too. So do the transform of a `place*` call or of `useChildren().add` (`at`, `rotation`, `scale`, `parent`) and a `moveTo` on an entity that does not exist yet; until then reading the `api` of a `placeActor` or `useChildren().add` handle throws [`CORE:ACTOR_SPAWN_PENDING`](/api/errors#core-actor-spawn-pending). Field writes, and an in-place add of a component the entity already has, apply at once. `each()` stays immediate and iterates one accessor per matching entity.

Iteration skips dormant pooled entities (released by an actor pool and not yet acquired again). Their components stay attached.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| components | `ComponentDef[]` | Components to query for |

**Returns:** `Query` — an iterable of chunks. `first()`, `find(test)` and `some(test)` stop at the first matching entity (see [Find one entity](/essentials/systems#find-one-entity)). `each()` returns the matching entities.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiEnemyPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const EnemyTag = defineComponent({
  name: "DocsApiEnemyTag",
  schema: { tag: Types.u32 },
});

export const NudgeEnemies = defineSystem(() => {
  const enemies = useQuery([Position, EnemyTag]);

  onUpdate(() => {
    for (const chunk of enemies) {
      const pos = chunk.get(Position);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + 1;
      }
    }
  });
});
```

#### useService(key)

**Signature:**
```ts check
import type { GwenProvides } from "@gwenjs/core";
import { useService } from "@gwenjs/core/system";

const check: <K extends keyof GwenProvides>(key: K) => GwenProvides[K] = useService;
```

**Description.** Returns a service registered by a plugin.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| key | `K extends keyof GwenProvides` | Service name |

**Returns:** `GwenProvides[K]` — the service instance.

**Example:**
```ts check
import { defineSystem, useService } from "@gwenjs/core/system";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics: { gravity: number };
  }
}

export const Gravity = defineSystem(() => {
  const physics = useService("physics");
  const gravity: number = physics.gravity;
});
```

#### useWasmModule(name)

**Signature:**
```ts check
import type { GwenWasmModules, WasmModuleHandle } from "@gwenjs/core";
import { useWasmModule } from "@gwenjs/core/system";

const check: <K extends keyof GwenWasmModules>(
  name: K,
) => WasmModuleHandle<GwenWasmModules[K]> = useWasmModule;
```

**Description.** Returns a WASM module loaded by a plugin.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| name | `K extends keyof GwenWasmModules` | WASM module name |

**Returns:** `WasmModuleHandle<GwenWasmModules[K]>` — the WASM module handle.

#### useComponentLookup(def)

**Signature:**
```ts check
import {
  useComponentLookup,
  type ChunkColumns,
  type ComponentDef,
  type ComponentLookup,
} from "@gwenjs/core/system";

const check: <D extends ComponentDef>(def: D) => ComponentLookup<D> = useComponentLookup;

type Shape<D extends ComponentDef> = {
  locate(index: number, generation: number): number;
  readonly columns: ChunkColumns<D>;
};
const same = <D extends ComponentDef>(lookup: ComponentLookup<D>): Shape<D> => lookup;
```

**Description.** Resolves an entity reference (a `Types.entity` field) to a row of `def`, with no allocation. `locate(index, generation)` returns the row of the awake entity inside its chunk, or `-1` for a destroyed entity, an old generation, an entity without the component, a dormant entity, an index past `engine.maxEntities` and the NULL reference. `columns` holds the column views of the chunk of the last `locate` that found a row: read it right after `locate` and do not keep it across the next `locate`. A `locate` that returns `-1` leaves `columns` as it was. In a dev build, reading `columns` throws `CORE:COMPONENT_LOOKUP_STALE` after a structural change since the last `locate` that found a row (see [CORE:COMPONENT_LOOKUP_STALE](/api/errors#core-component-lookup-stale) for what counts). A `locate` that rebuilds the index can detach views taken before it: take `chunk.get(Def)` again after it, as the example does. One index per engine and component serves every lookup of that component. See the [systems guide](/essentials/systems#following-another-entity-with-usecomponentlookup).

**Parameters:**
| Param | Type | Description |
|---|---|---|
| def | `ComponentDef` | The component to look entities up in |

**Returns:** `ComponentLookup<D>` — a cursor over the chunks of `def`.

**Throws:** `CORE:OUTSIDE_ENGINE_CONTEXT` if called outside an engine context. `lookup.columns` throws `CORE:COMPONENT_LOOKUP_STALE` in dev.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useComponentLookup, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiLookupPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Follower = defineComponent({
  name: "DocsApiLookupFollower",
  schema: { target: Types.entity },
});

export const FollowSystem = defineSystem(() => {
  const followers = useQuery([Follower, Position]);
  const lookup = useComponentLookup(Position);
  onUpdate(() => {
    for (const chunk of followers) {
      for (let row = 0; row < chunk.count; row++) {
        const refs = chunk.get(Follower).target;
        const at = lookup.locate(refs.index[row] ?? 4294967295, refs.generation[row] ?? 4294967295);
        if (at < 0) continue;
        const pos = chunk.get(Position);
        pos.x[row] = lookup.columns.x[at] ?? 0;
      }
    }
  });
});
```

#### useComponent(def) / useComponent(entityId, def)

**Signature:**
```ts check
import type { EntityId, GwenEngine, InferComponent } from "@gwenjs/core";
import { useComponent, type ComponentDef, type ComponentHandle } from "@gwenjs/core/system";

interface UseComponentSignature {
  <D extends ComponentDef>(def: D): ComponentHandle<D>;
  <D extends ComponentDef>(entityId: EntityId, def: D, engine?: GwenEngine): ComponentHandle<D>;
}
const check: UseComponentSignature = useComponent;

type Handle<D extends ComponentDef> = InferComponent<D> & {
  $set(patch: Partial<InferComponent<D>>): void;
};
const same = <D extends ComponentDef>(handle: ComponentHandle<D>): Handle<D> => handle;
```

**Description.** Returns a live handle over one component. `useComponent(def)` targets the current actor's entity and must be called during the actor factory (setup phase); outside a `defineActor()` factory it throws `CORE:OUTSIDE_ACTOR_CONTEXT`. `useComponent(entityId, def)` targets any entity and works in systems and actors. Both forms return the same `ComponentHandle` type. Field reads and writes are forwarded directly to the ECS.

`useComponent` is the per-entity path. Either form logs `CORE:QUERY_PER_ENTITY_PATH` once per engine when it is called during `onBeforeUpdate`, `onUpdate`, or `onAfterUpdate`. That includes `useComponent(def)` in an actor factory that runs from a system update hook, and a call from a plugin's own update hook. Prefer a chunk loop in hot code.

**Returns:** `ComponentHandle<D>` — handle exposing component fields directly (e.g. `health.hp`, not `health.value.hp`).

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart } from "@gwenjs/core/actor";
import { defineSystem, onUpdate, useComponent, useQuery } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsApiUseComponentHealth",
  schema: { hp: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Health, defaults: { hp: 100 } }]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health);
  onStart(() => {
    console.log("hp:", health.hp);
  });
});

export const HealthSystem = defineSystem(() => {
  const query = useQuery([Health]);
  onUpdate(() => {
    for (const chunk of query) {
      for (let row = 0; row < chunk.count; row++) {
        const id = chunk.entityId(row);
        console.log("hp:", useComponent(id, Health).hp);
      }
    }
  });
});
```

## `@gwenjs/core/actor`

Actor definition, instance lifecycle, and all actor composables.

**Exports:** `defineActor`, `onStart`, `onDestroy`, `onRelease`, `onReset`, `onEnable`, `onDisable`, `onFactoryEnd` (plugin authors), `definePrefab`, `useActor`, `usePrefab`, `useEntityId`, `tryUseEntityId`, `useSelf`, `useStates`, `useTransform`, `useTransform3D`, `useChildren`, `defineLayout`, `useLayout`, `placeActor`, `placeGroup`, `placePrefab`, `defineActorPool`, `useActorPool`, `useActorQuery`, `useActorLookup`, `defineTrait`, `useTrait`, `useTraitOf`, `watchActorLeaks`

The frame phases `onUpdate`, `onBeforeUpdate`, `onAfterUpdate` and `onRender` are exported by `@gwenjs/core/system` only. They are valid in actors, systems and scene factories.

**Usage:**
```ts check
import { defineActor, onStart, onDestroy } from '@gwenjs/core/actor'
import { onUpdate, onBeforeUpdate, onAfterUpdate, onRender } from '@gwenjs/core/system'
import { definePrefab, useActor, usePrefab } from '@gwenjs/core/actor'
import { useTransform, defineLayout, useLayout, placeActor, placeGroup, placePrefab } from '@gwenjs/core/actor'
```

### Actors

#### defineActor(prefab, factory)

**Signature:**
```ts check
import { defineActor, type ActorDefinition, type PrefabDefinition } from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

type FactoryProps<F extends () => unknown> = Parameters<F> extends [] ? void : Parameters<F>[0];
// `OneArg`, `BarePrefab` and `BareOnly` keep `<Props, PublicAPI>` calls off the `<PublicAPI>` overloads.
const oneArg: unique symbol = Symbol();
interface OneArg {
  readonly [oneArg]: true;
}
type BarePrefab<G> = [keyof G] extends [typeof oneArg]
  ? PrefabDefinition<readonly ComponentDef[]>
  : never;
type BareOnly<G> = [keyof G] extends [typeof oneArg] ? unknown : never;
// The arguments with no prefab. The type of `options` is written inline.
type ActorArgs<F, Props, PublicAPI> =
  | [factory: F, options?: { deps?: ActorDefinition<unknown, unknown>[] }]
  | [name: string, factory: F, options?: { deps?: ActorDefinition<unknown, unknown>[] }];

// The type of the `options` parameter is not exported, so it is left out of this check.
interface DefineActorSignature {
  <
    PublicAPI,
    _G extends OneArg = OneArg,
    F extends () => unknown = () => PublicAPI,
  >(
    ...args: ActorArgs<F & (() => PublicAPI) & BareOnly<_G>, FactoryProps<F>, PublicAPI>
  ): ActorDefinition<FactoryProps<F>, PublicAPI>;
  <Props, PublicAPI>(
    ...args: ActorArgs<(props: Props) => PublicAPI, Props, PublicAPI>
  ): ActorDefinition<Props, PublicAPI>;
  <E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
    prefab: PrefabDefinition<E, P>,
    factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  ): ActorDefinition<P2, PublicAPI>;
  <E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
    name: string,
    prefab: PrefabDefinition<E, P>,
    factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  ): ActorDefinition<P2, PublicAPI>;
  <
    PublicAPI,
    _G extends OneArg = OneArg,
    F extends () => unknown = () => PublicAPI,
  >(
    prefab: BarePrefab<_G>,
    factory: F & (() => PublicAPI),
  ): ActorDefinition<FactoryProps<F>, PublicAPI>;
  <Props, PublicAPI>(
    prefab: PrefabDefinition<readonly ComponentDef[]>,
    factory: (props: Props) => PublicAPI,
  ): ActorDefinition<Props, PublicAPI>;
  <E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
    prefab: PrefabDefinition<E, P>,
    factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  ): ActorDefinition<P2, PublicAPI>;
  <
    PublicAPI,
    _G extends OneArg = OneArg,
    F extends () => unknown = () => PublicAPI,
  >(
    name: string,
    prefab: BarePrefab<_G>,
    factory: F & (() => PublicAPI),
  ): ActorDefinition<FactoryProps<F>, PublicAPI>;
  <Props, PublicAPI>(
    name: string,
    prefab: PrefabDefinition<readonly ComponentDef[]>,
    factory: (props: Props) => PublicAPI,
  ): ActorDefinition<Props, PublicAPI>;
}

const check: DefineActorSignature = defineActor;
```

**Description.** Defines an actor — an entity template with lifecycle hooks and a public API. The `factory` runs once per spawned instance; register lifecycle hooks (`onStart`, `onUpdate`, `onDestroy`) inside it. The returned object becomes the actor's public API.

`defineActor([name,] factory, options?)` needs no prefab. Its entity holds one hidden component, shared by every such actor, so that a pool release or a sleeping `keepAlive` scene can put it to sleep. It takes one of the 128 component type ids, at the first spawn. The introspection service does not list it. A prefab helps when entities share a component layout, when queries must find them by component, or when its `init` writes the spawn props before the entity exists. The nameless form with `init` is listed twice: TypeScript reports a refused call against the last signature that takes as many arguments.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| `name` | `string` | Optional first argument. Debug name of the actor |
| `prefab` | `PrefabDefinition` | Optional. Component set and defaults, defined with `definePrefab()` |
| `factory` | `() => PublicAPI` or `(props: Props) => PublicAPI` | Runs once per spawn — register lifecycle hooks here, return public API. Take `props` to type the first argument of `spawn(props, place?)`. With a prefab that has an `init`, `props` is the type `init` takes: no annotation needed. An annotated `props` may add fields to it (a callback, say): `spawn()` takes the annotated type |
| `options` | `DefineActorOptions<Props, PublicAPI>` | Optional. `{ deps: [...] }` declares child actor dependencies |

**Returns:** `ActorDefinition<Props, PublicAPI>` — `Props` is the props of the prefab `init`, `{} | null | undefined` when `init` declares none. With no prefab or no `init`, it is the type of the factory parameter, or `void` when there is none: `spawn(place?)` then takes only the place. Use its `plugin` to install the actor, and `useActor(definition).spawn(props, place?)` / `.despawn()` to spawn and despawn instances.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onDestroy, onStart, useActor } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";
import { defineSystem } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiActorPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Health = defineComponent({
  name: "DocsApiActorHealth",
  schema: { hp: Types.f32 },
});

const EnemyPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Health, defaults: { hp: 100 } },
]);

export const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  const health = useComponent(Health);
  onStart(() => {
    health.hp = props.hp;
  });
  onDestroy(() => {
    console.log("Enemy destroyed");
  });
  return {
    takeDamage: (n: number) => {
      health.hp -= n;
    },
  };
});

export const SpawnSystem = defineSystem(() => {
  const enemies = useActor(EnemyActor);
  const id = enemies.spawn({ hp: 50 });
  enemies.despawn(id);
});
```

Register the actor with `engine.use(EnemyActor.plugin)` before the scene runs. `spawn()` inside a `defineScene()` factory throws `CORE:ACTOR_PLUGIN_NOT_READY`. The system above is the call that type-checks.

#### useActor(ActorDef)

**Signature:**
```ts check
import { useActor, type ActorDefinition, type ActorHandle } from "@gwenjs/core/actor";

const check: <Props, PublicAPI>(
  def: ActorDefinition<Props, PublicAPI>,
) => ActorHandle<Props, PublicAPI> & (PublicAPI extends void ? unknown : PublicAPI) = useActor;
```

**Description.** Returns a typed handle for spawning, despawning, and accessing instances of an actor. Must be called during the setup phase of a system or actor (not inside lifecycle callbacks). `spawn(props, place?)`, or `spawn(place?)` with no `init` and no factory parameter, writes the place before the factory runs. `spawnOnce()` takes no place. See [Spawn at a place](/essentials/actors#spawn-at-a-place).

**The place.** `SpawnPlace` is a type exported by `@gwenjs/core` and `@gwenjs/core/actor`. It holds `at`, `rotation`, `scale` and `parent`, all optional.

**Returns:** `ActorHandle` — object with `spawn`, `despawn`, `despawnAll`, `count`, `get`, `getAll`, `spawnOnce`. Implements `Iterable<PublicAPI>` — supports `for...of` directly. It also carries the methods of the public API, so `useActor(def).takeDamage(10)` calls the public API of the first live instance. `count`, `get`, `getAll` and the iterator skip an actor that its pool released or whose scope was paused.

**Throws:** `GwenActorError` [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/api/errors#core-actor-spawn-after-scope-end) from `spawn()` and `spawnOnce()` once the scope that made the handle was disposed (`reason` `"disposed"`) or while its kept scene sleeps (`reason` `"asleep"`). The message names the scope. Nothing is created. A handle made with no scope is never refused. `spawn()` also throws [`CORE:INVALID_PARENT`](/api/errors#core-invalid-parent) when the parent of the place cannot take the entity.

#### useActorQuery(def, query)

**Signature:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { useActorQuery, type ActorDefinition } from "@gwenjs/core/actor";

const check: <P, A>(
  def: ActorDefinition<P, A>,
  query: Iterable<{ readonly id: EntityId }>,
) => Iterable<A> = useActorQuery;
```

**Description.** Returns a lazy iterable over the public APIs of actor instances whose underlying entity is present in `query`. Re-evaluated on every `for...of` — reflects the live ECS state at iteration time. No intermediate array is allocated.

Pair with `useQuery` from `@gwenjs/core/system` to filter by component:

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActorQuery } from "@gwenjs/core/actor";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const InRangeTag = defineComponent({
  name: "DocsApiQueryInRange",
  schema: { tag: Types.u32 },
});
const EnemyPrefab = definePrefab([{ def: InRangeTag, defaults: { tag: 1 } }]);
const EnemyActor = defineActor(EnemyPrefab, () => ({
  takeDamage: (n: number) => n,
}));

export const RangeSystem = defineSystem(() => {
  const inRange = useQuery([InRangeTag]);
  const nearby = useActorQuery(EnemyActor, inRange.each());

  onUpdate(() => {
    for (const enemy of nearby) {
      enemy.takeDamage(10);
    }
  });
});
```

**Parameters:**
| Param | Type | Description |
|---|---|---|
| `def` | `ActorDefinition<P, A>` | Actor definition produced by `defineActor` |
| `query` | `Iterable<{ readonly id: EntityId }>` | Any iterable exposing entity IDs — typically `query.each()` from `useQuery` |

**Returns:** `Iterable<A>` — lazy. Entities in `query` with no live actor instance are silently skipped.

**Throws:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, naming `useActorQuery`, when no engine context is active. `GwenActorError` [`CORE:ACTOR_SPAWN_PENDING`](/api/errors#core-actor-spawn-pending) during the walk, for an instance whose factory waits while a chunk loop is open in your code. While the outermost loop runs the deferred factories, that instance is skipped instead.

::: tip Why does it accept a query instead of component definitions?
`useActorQuery` lives in `@gwenjs/core/actor` and does not depend on the system layer. Accepting `query.each()` keeps the two layers decoupled and makes the function composable with any iterable that exposes an `id`.
:::

#### useActorLookup(def)

**Signature:**
```ts check
import { useActorLookup, type ActorDefinition, type ActorLookup } from "@gwenjs/core/actor";

const check: <P, A>(def: ActorDefinition<P, A>) => ActorLookup<A> = useActorLookup;
```

**Description.** Finds the actor of an entity ID, such as the one a contact gives. Pass one definition, or a list: `get` is then typed as the union of their APIs. `get(id)` is the object the factory returned. It is `undefined`, and `has(id)` is `false`, for a destroyed, sleeping (its pool released it, or its scope was paused) or pending actor, an actor of another definition and an entity that is not an actor. For a factory that returns nothing, `has` is `true` and `get` is `undefined`. The lookup keeps the engine it was made on and installs no actor. See [Find the actor of an entity](/essentials/actors#find-the-actor-of-an-entity). **Throws:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, naming `useActorLookup`, when no engine context is active.

#### defineTrait(name)

**Signature:**
```ts check
import { defineTrait, type Trait } from "@gwenjs/core/actor";

const check: <T extends object>(name: string) => Trait<T> = defineTrait;
```

**Description.** Declares a trait: one thing an actor can do. Export it from a module that the actors and their readers both import. Two calls with the same name give two traits: the name is for messages only. A trait that nobody uses leaves the bundle. See [Traits](/essentials/actors#traits).

#### useTrait(trait, impl)

**Signature:**
```ts check
import { useTrait, type Trait } from "@gwenjs/core/actor";

const check: <T extends object>(trait: Trait<T>, impl: NoInfer<T>) => void = useTrait;
```

**Description.** Says that the actor whose factory is running has `trait`. `impl` has the type of the trait. A second call with the same trait replaces the first one. **Throws:** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT`, naming `useTrait`, outside an actor factory, in the `enter` and `exit` of a `useStates()` state too.

#### useTraitOf(trait)

**Signature:**
```ts check
import { useTraitOf, type Trait } from "@gwenjs/core/actor";
import type { EntityId } from "@gwenjs/schema";

const check: <T extends object>(trait: Trait<T>) => (entity: EntityId) => T | undefined =
  useTraitOf;
```

**Description.** Returns a reader: it gives the object the actor of an entity ID passed to `useTrait`. It is `undefined` for an actor without the trait, an entity that is not an actor, and a destroyed, sleeping (its pool released it, or its scope was paused) or pending actor. While its `onDestroy` and `onCleanup` run, the actor still answers. The reader keeps the engine it was made on, and a read allocates nothing. **Throws:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, naming `useTraitOf`, when no engine context is active.

#### usePrefab(PrefabDef)

**Signature:**
```ts check
import {
  usePrefab,
  type PrefabDefinition,
  type PrefabHandle,
} from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

const check: <E extends readonly ComponentDef[], P>(
  prefabDef: PrefabDefinition<E, P>,
) => PrefabHandle<E, P> = usePrefab;
```

**Description.** Returns a handle that spawns and despawns the entities of a prefab, without any actor behaviour. `spawn(props, place?)` creates an entity as an actor spawn does: the `init` of the prefab gets the props, each component keeps the defaults `init` did not write, `set.at` sets the spawn pose, the place beats it field by field, and the `EntityId` is returned. A prefab with no `init` takes only the place: `spawn(place?)`. An `init` that declares no props takes `spawn(undefined, place)`. The scope that made the handle owns the entities and destroys them when it ends; a handle made outside any scope owns nothing. `despawn(id)` destroys an entity. Call it during setup, inside an engine context.

**Returns:** `PrefabHandle` — object with `spawn(props, place?)` and `despawn(id)`.

**Throws:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, naming `usePrefab`, when no engine context is active. `GwenActorError` [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/api/errors#core-actor-spawn-after-scope-end) from `spawn()` once the scope that made the handle was disposed or sleeps. `useChildren().add()` throws the same code once the parent actor was despawned. `spawn()` also throws [`CORE:SCENE_SPAWN_IN_FACTORY`](/api/errors#core-scene-spawn-in-factory) in a scene factory (spawn from `onEnter`), [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/api/errors#core-prefab-set-unknown-component) when `init` writes a component the prefab does not hold, [`CORE:PREFAB_INIT_ASYNC`](/api/errors#core-prefab-init-async) when `init` is not synchronous, and [`CORE:INVALID_PARENT`](/api/errors#core-invalid-parent) when the parent of the place cannot take the entity.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { definePrefab, usePrefab } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiPrefabPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const BulletPrefab = definePrefab([Position], {
  init: (p: { x: number }, set) => set(Position, { x: p.x }),
});

export const FireSystem = defineSystem(() => {
  const bullets = usePrefab(BulletPrefab);
  const bullet = bullets.spawn({ x: 10 }, { at: [10, 0] });
  bullets.despawn(bullet);
});
```

#### placeActor(actorDef, options?)

**Signature:**
```ts check
import { placeActor, type ActorDefinition, type PlaceHandle } from "@gwenjs/core/actor";

// Not exported: the shape of PlaceOptions, as the engine defines it.
interface PlaceOptions<Props> {
  at?: [number, number] | [number, number, number];
  rotation?: number;
  scale?: number | [number, number];
  parent?: PlaceHandle<unknown>;
  props?: Props;
}

const check: <Props, API>(
  actorDef: ActorDefinition<Props, API>,
  options?: PlaceOptions<Props>,
) => PlaceHandle<API> = placeActor;
```

**Description.** Spawns an actor from inside a `defineLayout()` factory and returns a handle to it. With `useLayout({ chunkSize })` the spawn is recorded and runs later; read the handle after `load()` resolves. The pose is written before the actor factory. An explicit `at` or `rotation` wins over `set.at`, field by field. Without them, `set.at` stands. `useChildren().add(ActorDef, options)` follows the same rule.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| actorDef | `ActorDefinition<Props, API>` | Actor definition produced by `defineActor` |
| options | `PlaceOptions<Props>` | `at`, `rotation`, `scale`, `parent`, and `props` forwarded to the actor |

**Returns:** `PlaceHandle<API>` — `entityId`, `api` (the actor's public API), `moveTo(pos)` and `despawn()`.

**Throws:** `GwenContextError` `CORE:OUTSIDE_LAYOUT_CONTEXT` when called outside a `defineLayout()` factory.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, placeActor } from "@gwenjs/core/actor";

const Health = defineComponent({ name: "DocsApiPlaceHealth", schema: { hp: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Health, defaults: { hp: 100 } }]);
const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => ({ hp: props.hp }));

export const GameLayout = defineLayout(() => {
  const enemy = placeActor(EnemyActor, { at: [100, 50], props: { hp: 50 } });
  return { enemy };
});
```

#### placePrefab(prefabDef, options?)

**Signature:**
```ts check
import {
  placePrefab,
  type PlaceHandle,
  type PrefabDefinition,
} from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

// Not exported: the shape of PlaceOptions, as the engine defines it.
interface PlaceOptions<Props> {
  at?: [number, number] | [number, number, number];
  rotation?: number;
  scale?: number | [number, number];
  parent?: PlaceHandle<unknown>;
  props?: Props;
}

const check: <E extends readonly ComponentDef[], P>(
  prefabDef: PrefabDefinition<E, P>,
  options?: PlaceOptions<NoInfer<P>>,
) => PlaceHandle<void> = placePrefab;
```

**Description.** Spawns a prefab entity from inside a `defineLayout()` factory. It runs the prefab's `init` with `options.props` before the entity exists, so `props` has the type `init` takes. A prefab without `init` takes no `props` and gets its defaults. The pose is written after the rows. An explicit `at` or `rotation` wins over `set.at`, field by field. Without them, `set.at` stands. With neither, the entity is at `0, 0`. A spawn that fails leaves no entity.

**Returns:** `PlaceHandle<void>` — `api` is `void` for a prefab.

**Throws:** `GwenContextError` `CORE:OUTSIDE_LAYOUT_CONTEXT` when called outside a `defineLayout()` factory. From `init`: `GwenError` `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when it sets a component the prefab does not declare, `CORE:PREFAB_INIT_ASYNC` when it is async, `CORE:SPAWN_POSE_3D_UNAVAILABLE` when `set.at3d` runs on a physics2d engine.

#### placeGroup(options?)

**Signature:**
```ts check
import { placeGroup, type PlaceHandle } from "@gwenjs/core/actor";

// Not exported: the shape of PlaceOptions, as the engine defines it.
interface PlaceOptions<Props> {
  at?: [number, number] | [number, number, number];
  rotation?: number;
  scale?: number | [number, number];
  parent?: PlaceHandle<unknown>;
  props?: Props;
}

const check: (options?: Omit<PlaceOptions<unknown>, "props">) => PlaceHandle<void> = placeGroup;
```

**Description.** Spawns a transform-only group from inside a `defineLayout()` factory: a virtual anchor with no visual representation. The engine signature is `placeGroup(options?: Omit<PlaceOptions<unknown>, "props">): PlaceHandle<void>`.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| options | `Omit<PlaceOptions<unknown>, "props">` | Optional. `at`, `rotation`, `scale` and `parent`, as for `placeActor`. A group has no `props` |

**Returns:** `PlaceHandle<void>` — `entityId`, `api` (`void` for a group), `moveTo(pos)` and `despawn()`.

**Throws:** `GwenContextError` `CORE:OUTSIDE_LAYOUT_CONTEXT` when called outside a `defineLayout()` factory.

### Prefabs

#### definePrefab(components, options?)

**Signature:**
```ts check
import { definePrefab, type PrefabDefinition, type PrefabOptions } from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

// The engine signature is generic over the entries: this instantiates it with one component.
const check: (
  entries: readonly [ComponentDef],
  options?: PrefabOptions<void, ComponentDef>,
) => PrefabDefinition<readonly [ComponentDef], void> = definePrefab;
```

**Description.** Defines a reusable entity template (prefab) with predefined components and default values. Each entry is a bare component, a `{ def, defaults }` slot, or another prefab. With `options.init`, a spawn by an actor, by `usePrefab(P).spawn(props)` or by `placePrefab` runs `init(props, set)` before the entity exists: `set(Component, patch)` replaces fields of that component's row, a field it does not write keeps its default. `set.row(Component)` returns that row, filled with the defaults, to write in place. Do not keep the row after `init` returns. The factory and `onStart` read the values `init` wrote. `init` is synchronous. `set.at(x, y, rotation = 0)` gives that spawn its 2D start position, rotation in radians: the transform is written after the rows and before the factory. The last call wins, and with no call and no place nothing is written. `set.at3d(x, y, z, rotation?)` gives a 3D start pose instead, with a unit quaternion as rotation (identity by default), and of `set.at` and `set.at3d` the last call wins. A prefab built on other prefabs runs the `init` of each base first, in list order (a base reached twice runs once), then its own. Its props must include the props of its bases. An `init` that declares no props, own or of a base, types them `{} | null | undefined`: spawn with `spawn()` or `spawn(undefined, place)`. An option other than `name` and `init` is a type error. `placePrefab` runs `init` with `options.props`. `usePrefab` takes no field overrides; an actor spawn names the actor in the messages of `init`, `usePrefab` and `placePrefab` name the prefab.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| entries | `readonly unknown[]` | Bare components, `{ def, defaults }` slots, or prefabs, in order |
| options | `PrefabOptions<Props, D>` | Optional. `{ name, init(props, set) }`. `options.name` names the prefab in error messages (`anonymous` when absent). `init` writes the spawn props into the rows; `set` takes only components of the prefab |

**Returns:** `PrefabDefinition<E, Props>` — prefab definition. `Props` is the type `init` takes, `{} | null | undefined` when it declares no props, `void` without `init`.

**Throws:** `GwenError` `CORE:INVALID_COMPONENT_TYPE` when an entry is not a component, a `{ def, defaults }` slot, or a prefab. At spawn: `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when `set` gets a component the prefab does not hold; `CORE:PREFAB_INIT_ASYNC` when `init` returns a promise or `set` is called after `init` returned; `CORE:SPAWN_POSE_3D_UNAVAILABLE` when `set.at3d` runs on a physics2d engine.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

const Transform = defineComponent({
  name: "DocsApiPrefabTransform",
  schema: { x: Types.f32, y: Types.f32 },
});
const Velocity = defineComponent({
  name: "DocsApiPrefabVelocity",
  schema: { x: Types.f32, y: Types.f32 },
});

export const BulletPrefab = definePrefab([
  { def: Transform, defaults: { x: 0, y: 0 } },
  { def: Velocity, defaults: { x: 0, y: 0 } },
]);

// With `init`, `defineActor` infers `props`: the factory needs no annotation.
const BulletActor = defineActor(
  definePrefab([{ def: Transform, defaults: { x: 0, y: 0 } }], {
    init: (props: { x: number }, set) => {
      set(Transform, { x: props.x });
    },
  }),
  (props) => ({ startX: props.x }),
);
export const spawnBullet = () => useActor(BulletActor).spawn({ x: 30 });
```

### Lifecycle Hooks

#### onStart(cb)

**Signature:**
```ts check
import { onStart } from "@gwenjs/core/actor";

const check: (cb: () => void) => void = onStart;
```

**Description.** Registers a callback that runs once, after the actor factory. Inside an open chunk loop it runs when the outermost loop closes.

**Returns:** `void`

#### onDestroy(cb)

**Signature:**
```ts check
import { onDestroy } from "@gwenjs/core/actor";

const check: (cb: () => void) => void = onDestroy;
```

**Description.** Registers a callback that runs once when the actor ends: at `despawn` or `destroyEntity`, when the actor that owns it ends, when the scene that asked for it with `useActor()` is left, at `engine.unuse()` of its plugin, and at `engine.stop()`. A pooled actor that goes back to its pool does not end. A callback that throws is logged, and the next ones run.

`stop()` leaves the scenes first. Then it ends every live actor as `despawn` does, the pooled and the sleeping ones too, while every service still answers. Then `engine:stop` fires. `unuse()` of an actor plugin ends its actors and their children the same way. An actor made by one of the callbacks of a `stop()` ends too. At `unuse()`, only a new actor of the same plugin does: one of another definition stays. An endless chain is cut after 8 passes: the last actors get no callback, and `engine.errors` tells it. Such an actor runs no cleanup, those of the engine's composables included: what it spawned through a `useActor()` or `usePrefab()` handle stays after an `unuse()`. The cut does not cover a chain through a `useActor()` handle that a factory holds on its own actor: it recurses, as with `despawn`. An actor made on `engine:stop` or in a plugin `teardown` may get no callback.

**Returns:** `void`

#### onUpdate(cb)

Import from `@gwenjs/core/system`.

**Signature:**
```ts check
import { onUpdate } from "@gwenjs/core/system";

const check: (cb: (deltaTime: number) => void) => void = onUpdate;
```

**Description.** Registers a callback to run every frame during the update phase.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| cb | `function` | Callback receiving deltaTime in seconds |

**Returns:** `void`

**Example:**
```ts check
import { onUpdate } from "@gwenjs/core/system";

onUpdate((dt) => {
  console.log("Frame time:", dt);
});
```

#### onBeforeUpdate(cb)

Import from `@gwenjs/core/system`.

**Signature:**
```ts check
import { onBeforeUpdate } from "@gwenjs/core/system";

const check: (cb: (deltaTime: number) => void) => void = onBeforeUpdate;
```

**Description.** Registers a callback to run before the main update phase.

**Returns:** `void`

#### onAfterUpdate(cb)

Import from `@gwenjs/core/system`.

**Signature:**
```ts check
import { onAfterUpdate } from "@gwenjs/core/system";

const check: (cb: (deltaTime: number) => void) => void = onAfterUpdate;
```

**Description.** Registers a callback to run after the main update phase.

**Returns:** `void`

#### onRender(cb)

Import from `@gwenjs/core/system`.

**Signature:**
```ts check
import { onRender } from "@gwenjs/core/system";

const check: (cb: (alpha: number) => void) => void = onRender;
```

**Description.** Registers a callback to run once per display frame. `alpha` is `1` when `physicsHz` is `0`, and the leftover fraction of a fixed step otherwise.

**Returns:** `void`

### Events

#### defineHooks(map)

**Signature:**
```ts check
import { defineHooks, type HookHandlerMap } from "@gwenjs/core";
import type { HookMapKeyErrors } from "@gwenjs/schema";

const check: <const T extends HookHandlerMap>(
  map: string extends keyof T ? T : T & HookMapKeyErrors<T>,
) => { -readonly [K in keyof T]: T[K] } = defineHooks;
```

**Description.** Declares game hooks named `namespace:action`. Returns the same object. A malformed or core-reserved key throws `GwenHookNameError`. `viewport`, `camera`, `physics`, and `physics3d` are compile errors.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| map | `HookHandlerMap` | Hook name to handler |

**Returns:** the same map

**Example:**
```ts check
import { defineHooks } from "@gwenjs/core";

export const Hooks = defineHooks({
  "player:damage": (_amount: number): void => undefined,
});
```

#### emit(event, payload)

**Signature:**
```ts check
import { emit } from "@gwenjs/core";
import type { GwenRuntimeHooks, GwenUserHookName } from "@gwenjs/schema";

const check: <K extends GwenUserHookName>(
  name: K,
  ...args: Parameters<GwenRuntimeHooks[K]>
) => void = emit;
```

**Description.** Emits a declared game event to listeners registered with [`useHook()`](#usehookevent-handler). A core-reserved namespace (`engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`) is a compile error and throws `GwenHookNameError` at runtime.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| event | `GwenUserHookName` | Declared hook name |
| payload | handler args | Arguments of that hook |

**Returns:** `void`

**Example:**
```ts check
import { emit } from "@gwenjs/core";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "player:damage": (amount: number) => void;
  }
}

emit("player:damage", 10);
```

#### useHook(event, handler)

**Signature:**
```ts check
import { useHook } from "@gwenjs/core";
import type { GwenRuntimeHookName, GwenRuntimeHooks } from "@gwenjs/schema";

const check: <K extends GwenRuntimeHookName>(
  name: K,
  fn: GwenRuntimeHooks[K],
) => () => void = useHook;
```

**Description.** Subscribes to a declared hook, including a core-reserved name such as `engine:tick`. A name outside `namespace:action` throws `GwenHookNameError`. The subscription is removed when the current scope ends.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| event | `GwenRuntimeHookName` | Declared hook name |
| handler | `GwenRuntimeHooks[K]` | Listener |

**Returns:** `UnsubscribeFn`

**Example:**
```ts check
import { useHook } from "@gwenjs/core";

useHook("engine:tick", (dt) => {
  const _seconds: number = dt;
});
```

### UI & Layout

#### defineLayout(factory)

**Signature:**
```ts check
import { defineLayout, type LayoutDefinition, type PlaceHandle } from "@gwenjs/core/actor";

const check: <Refs extends Record<string, PlaceHandle<unknown>>>(
  factory: () => Refs,
) => LayoutDefinition<Refs> = defineLayout;
```

**Description.** Declares a layout: a factory that places entities with `placeActor`, `placePrefab` and `placeGroup` and returns named handles. The factory runs when `useLayout().load()` is called, not before.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| factory | `() => Refs` | Synchronous function that places entities and returns their handles |

**Returns:** `LayoutDefinition<Refs>`

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, placeActor } from "@gwenjs/core/actor";

const Score = defineComponent({ name: "DocsApiLayoutHud", schema: { value: Types.f32 } });
const HUDPrefab = definePrefab([{ def: Score, defaults: { value: 0 } }]);
const HUDActor = defineActor(HUDPrefab, () => ({}));

export const HUD = defineLayout(() => {
  const hud = placeActor(HUDActor, { at: [0, 0] });
  return { hud };
});
```

#### useLayout(layoutDef, options?)

**Signature:**
```ts check
import {
  useLayout,
  type LayoutDefinition,
  type LayoutHandle,
  type PlaceHandle,
  type UseLayoutOptions,
} from "@gwenjs/core/actor";

const check: <Refs extends Record<string, PlaceHandle<unknown>>>(
  layoutDef: LayoutDefinition<Refs>,
  options?: UseLayoutOptions,
) => LayoutHandle<Refs> = useLayout;
```

**Description.** Returns a handle that loads and disposes one instance of a layout. Call it inside an active engine context. Without `lazy: true` it starts loading at once.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| layoutDef | `LayoutDefinition<Refs>` | Layout produced by `defineLayout()` |
| options.lazy | `boolean` | Defer loading until `load()` is called. Default `false` |
| options.chunkSize | `number` | Spawn at most this many entities per frame. Positive integer. Default: spawn all in one pass |

**Returns:** `LayoutHandle<Refs>` with `load()`, `dispose()`, `refs` and `active`.

**Throws:** `GwenError` with code `CORE:INVALID_CHUNK_SIZE` if `chunkSize` is not a positive integer. The message names the value. `load()` rejects with [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/api/errors#core-actor-spawn-after-scope-end) once the scope that made the handle was disposed (`reason` `"disposed"`) or while it sleeps (`reason` `"asleep"`). Nothing is created and `active` stays `false`.

**Failures (with or without `chunkSize`).** If the factory or a `place*` call throws, the load stops, every entity the layout created (including a half-built one) is destroyed, and `load()` rejects with the original error, even if destroying also fails. `active` stays `false`, `refs` stays `{}`, and a later `load()` runs the factory again. With `lazy: false`, a failed load is emitted on `engine.errors` with code `CORE:LAYOUT_LOAD_FAILED` (level `error`, original error in `error`).

**`chunkSize` behaviour.** The factory runs once. Each `place*` call records its spawn. `load()` spawns the recorded entities in call order, at most `chunkSize` per frame, on `engine:before-update`. It resolves when the last one is alive, after `ceil(m / chunkSize)` frames for `m` entities. `refs` is `{}` until then. Reading `entityId`, `api`, `moveTo` or `despawn` on a handle inside the factory throws `CORE:LAYOUT_HANDLE_NOT_SPAWNED`. A handle passed as `parent` is read at spawn time, so place the parent first. A second `load()` while loading returns the same promise. `dispose()` or `engine.stop()` during the load stops the spawns, destroys what exists, and resolves the pending `load()` with `active` still `false`. `dispose()` also stops a load when called from another frame hook or from inside a spawn; the entity being built is destroyed too. `engine.stop()` never rejects because of a layout. If a cleanup fails where no caller can receive the error (a frame hook, `engine.stop()`), it is emitted on `engine.errors` with code `CORE:LAYOUT_DISPOSE_FAILED`. See [Layouts](/essentials/layouts#progressive-spawn-with-chunksize).

**Example:**
```ts check
import { defineComponent, Types, type GwenEngine } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, placeActor, useLayout } from "@gwenjs/core/actor";

const Mood = defineComponent({ name: "DocsApiLayoutMood", schema: { value: Types.f32 } });
const VillagerPrefab = definePrefab([{ def: Mood, defaults: { value: 0 } }]);
const Villager = defineActor(VillagerPrefab, () => ({}));

const TownLayout = defineLayout(() => ({
  a: placeActor(Villager),
  b: placeActor(Villager),
  c: placeActor(Villager),
}));

export async function loadTown(engine: GwenEngine): Promise<void> {
  const world = useLayout(TownLayout, { lazy: true, chunkSize: 2 });
  const loading = world.load();
  await engine.advance(1 / 60); // two entities alive
  await engine.advance(1 / 60); // ...
  await loading; // every entity alive
}
```

#### useEntityId(composable?)

**Signature:**
```ts check
import { useEntityId } from "@gwenjs/core/actor";

const check: (composable?: string) => bigint = useEntityId;
```

**Description.** Returns the ECS entity ID of the actor currently being set up. The value is a `bigint` that uniquely identifies this actor instance for its entire lifetime (from spawn to despawn).

Must be called during the **setup phase** of a `defineActor()` factory — i.e. at the top level of the factory function, not inside `onStart`, `onUpdate`, or other callbacks.

`composable` is the public name reported when the call is outside an actor. Omit it and the name is `useEntityId`. A composable passes its own name: `useEntityId("useBoxCollider")`.

**Returns:** `bigint` — the entity ID of the actor being spawned.

**Throws:** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT` outside an active `defineActor()` factory. The first line is `[<composable>()] Called outside defineActor().` A call after the factory has returned throws the same error, except in the `enter` and `exit` of a `useStates()` state.

#### useSelf()

**Signature:**
```ts check
import { useSelf, type ActorSelf } from "@gwenjs/core/actor";

const check: () => ActorSelf = useSelf;
```

**Description.** The current actor, to release or end itself. Call it in the factory, then call `release()` from any callback. The handle keeps the engine of its actor, and `release` may be destructured.

**Returns:** `ActorSelf`

- `id` is the entity id of the actor.
- `release(): void` gives a pooled actor back at the end of the frame. An actor with no pool ends now, as `destroyEntity(id)`.
- A second call in the same life changes nothing. Once the life is over, a call does nothing and a dev build warns. On a stopped engine, nothing.

See [Releasing from Within the Actor](/advanced/actor-pool#releasing-from-within-the-actor) for the limit of a call made by old code.

**Throws:** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT` outside an active `defineActor()` factory.

#### useStates()

**Signature:**
```ts check
import { useStates, type State, type States } from "@gwenjs/core/actor";

const check: <S extends string>(
  first: NoInfer<S>,
  states: { readonly [K in S]: State },
) => States<S> = useStates;
```

**Description.** A state machine for the current actor. Call it in the factory. Each life starts in `first`.

**Parameters:**

- `first`: the name of the first state.
- `states`: the states by name. A `State` has an optional `enter()`, `update(dt)` and `exit()`.

**Returns:** `States<S>`

- `current` is the name of the state. It is read-only.
- `go(state)` leaves the current state and enters `state`. An unknown name is a type error.

An `onEnable` or `onDisable` made in `enter` ends with its state. An `onReset`, `onStart` or `onDestroy` made there does not.

See [Several behaviours](/essentials/actors#several-behaviours) for the rules and an example.

**Throws:** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT` outside an active `defineActor()` factory, so also in `enter` and `exit`.

#### tryUseEntityId()

**Signature:**
```ts check
import { tryUseEntityId } from "@gwenjs/core/actor";

const check: () => bigint | undefined = tryUseEntityId;
```

**Description.** Returns the entity id of the actor whose `defineActor()` factory is running. In a system, with no engine, or after the factory has returned, it returns `undefined` and does not throw. The `enter` and `exit` of a `useStates()` state still get the id. After a nested spawn the outer factory reads its own id again.

**Returns:** `bigint` inside an actor factory and in a state's `enter` and `exit`, otherwise `undefined`.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, tryUseEntityId } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsApiTryIdEnemy", schema: { value: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const id = tryUseEntityId();
  return { id };
});
```

**Example — singleton actor (static key preferred):**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsApiTryIdHud", schema: { value: Types.f32 } });
const HudPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export const HudActor = defineActor(HudPrefab, () => {
  // Only one HUD exists — a static key is clearest
  const key = "hud";
  return { key };
});
```

**Example — multiple instances (unique key per actor):**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsApiTryIdSlot", schema: { value: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const key = String(useEntityId()); // unique key per enemy
  return { key };
});
```

**Example — inside a composable:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsApiTryIdKey", schema: { value: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export function useKey(): string {
  return String(useEntityId());
}

export const EnemyActor = defineActor(EnemyPrefab, () => ({ key: useKey() }));
```

---

#### useTransform()

**Signature:**
```ts check
import { useTransform, type TransformHandle } from "@gwenjs/core/actor";

const check: () => TransformHandle = useTransform;
```

**Description.** Returns the transform component of the current entity. It keeps an existing 2D node: pose and parent stay as they are. A second call in one factory and a hot swap read the node as it is; a fresh entity stores `0,0`.

**Returns:** `TransformHandle` — `translate`, `setPosition`, `rotateTo`, `rotate`, `scaleTo`, and the read-only `world` and `worldRaw`.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart, useTransform } from "@gwenjs/core/actor";

const Tag = defineComponent({ name: "DocsApiMoverTag", schema: { value: Types.f32 } });
const MoverPrefab = definePrefab([{ def: Tag, defaults: { value: 0 } }]);

export const MoverActor = defineActor(MoverPrefab, () => {
  const transform = useTransform();
  onStart(() => {
    transform.translate(10, 0);
  });
  return {};
});
```

#### useTransform3D()

**Signature:**
```ts check
import { useTransform3D, type Transform3DHandle } from "@gwenjs/core/actor";

const check: () => Transform3DHandle = useTransform3D;
```

**Description.** Local 3D pose of the actor being spawned. Call it synchronously inside `defineActor()`. An existing 3D node is kept, so a physics body root survives. `setPosition`, `setRotation`, and `setScale` write the local pose. `teleport` sets the position and marks the next history sample, so the following render snaps. During `engine:render`, when `physicsHz > 0` and the slot has a node, `world` is the interpolated pose. Otherwise it is the raw world pose, or the identity when the slot has no node. One object is shared by every `useTransform3D()` handle of the engine. The next `world` read of any actor overwrites it. Copy the fields you keep. Outside an actor it throws `CORE:OUTSIDE_ACTOR_CONTEXT`.

**Returns:** `Transform3DHandle`.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useTransform3D } from "@gwenjs/core/actor";

const Tag = defineComponent({ name: "DocsApiBoxTag", schema: { value: Types.f32 } });
const BoxPrefab = definePrefab([{ def: Tag, defaults: { value: 0 } }]);

export const BoxActor = defineActor(BoxPrefab, () => {
  const transform = useTransform3D();
  transform.setPosition(1, 2, 3);
  return {};
});
```

## `@gwenjs/core/scene`

Scene definition and navigation.

**Exports:** `defineScene`, `useSystem`, `onEnter`, `onExit`, `onPreload`, `onTransitionEnter`, `onTransitionExit`, `useScenes`, `useOwnerScene`, `deny`, `redirect`

**Usage:**
```ts check
import { defineScene, useSystem, onEnter, onExit, onPreload } from '@gwenjs/core/scene'
import { onTransitionEnter, onTransitionExit } from '@gwenjs/core/scene'
import { useScenes, useOwnerScene, deny, redirect } from '@gwenjs/core/scene'
```

### Scenes

#### defineScene(name, factory, options?)

**Signature:**
```ts check
import {
  defineScene,
  type SceneFactory,
  type SceneOptions,
  type SceneOptionsRefusal,
  type SceneSelf,
} from "@gwenjs/core/scene";
import type { GwenSceneName } from "@gwenjs/schema";

const check: <const N extends GwenSceneName, const Options extends SceneOptions = SceneOptions>(
  name: N,
  factory: (self: SceneSelf<N>) => void,
  options?: Options & SceneOptionsRefusal<Options>,
) => SceneFactory<N> = defineScene;
```

**Description.** Defines a game scene. `defineScene` does not run the factory: it returns a plain object. The scene runtime runs the factory at each entry of the scene, inside an engine context, so all engine composables are available. Declare systems and lifecycle hooks via composables. `onExit` runs on every leave and at `engine.stop()`.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| name | `GwenSceneName` | Unique scene name |
| factory | `(self: SceneSelf<N>) => void` | Setup function — call `useSystem`, `onEnter`, `onExit` here. `self.params` are the params of this entry, the object `onEnter` gets. `self.onEnter` types `params` from `GwenSceneParams` |
| options | `SceneOptions` | Optional. See [SceneOptions](#sceneoptions) |

**Returns:** `SceneFactory<N>` — a plain object `{ sceneName, factory, options }`, not a function. `sceneName` keeps the literal. `options` is absent when none were given.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiScenePosition",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => ({
  start: props,
}));
const MovementSystem = defineSystem("MovementSystem", () => {
  onUpdate(() => {});
});
const RenderSystem = defineSystem("RenderSystem", () => {
  onUpdate(() => {});
});

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());
  useSystem(RenderSystem());

  const player = useActor(PlayerActor);
  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 });
  });
  onExit(() => player.despawnAll());
});
```

#### useSystem(plugin)

**Signature:**
```ts check
import { type GwenPlugin } from "@gwenjs/core";
import { useSystem, type SystemHandle } from "@gwenjs/core/scene";
import { type DiscoverablePlugin } from "@gwenjs/core/system";

type Signature = {
  useSystem(plugin: GwenPlugin & Partial<DiscoverablePlugin>): SystemHandle;
};

export const check: Signature = { useSystem };
```

**Description.** Declares one system that runs while this scene is active. Call it once per system, with the plugin that a `defineSystem()` factory returns (`MovementSystem()`). Must be called inside a `defineScene()` factory.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| plugin | `GwenPlugin & Partial<DiscoverablePlugin>` | The plugin of one system, for example `MovementSystem()` |

**Returns:** `SystemHandle` — with `pause()`, `resume()` and `destroy()`.

**Throws:** `GwenContextError` if called outside a `defineScene()` factory.

**Example:**
```ts check
import { defineScene, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

const MovementSystem = defineSystem("MovementSystem", () => {
  onUpdate(() => {});
});
const RenderSystem = defineSystem("RenderSystem", () => {
  onUpdate(() => {});
});

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());
  const render = useSystem(RenderSystem());
  onExit(() => render.pause());
});
```

#### onEnter(cb)

**Signature:**
```ts check
import { onEnter } from "@gwenjs/core/scene";
import type { SceneEnterInfo } from "@gwenjs/schema";

const check: (
  cb: (params: Record<string, unknown> | undefined, info: SceneEnterInfo) => void | Promise<void>,
) => void = onEnter;
```

**Description.** Registers a callback fired when the scene is entered. Receives the `params` of the move and an `info` object with `from` (the scene left, or `null` at start) and `fresh` (`false` when a kept scene is entered again). Must be called inside a `defineScene()` factory.

**Throws:** `GwenContextError` if called outside a `defineScene()` factory.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

const Position = defineComponent({
  name: "DocsApiEnterPosition",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => ({
  start: props,
}));

export const GameScene = defineScene("game", () => {
  const player = useActor(PlayerActor);
  onEnter((params) => {
    const startX = typeof params?.startX === "number" ? params.startX : 400;
    player.spawnOnce({ x: startX, y: 530 });
  });
});
```

#### onExit(cb)

**Signature:**
```ts check
import { onExit } from "@gwenjs/core/scene";
import type { SceneExitInfo } from "@gwenjs/schema";

const check: (cb: (info: SceneExitInfo) => void | Promise<void>) => void = onExit;
```

**Description.** Registers a callback fired when the scene is left. Receives `{ to, kept }`: `to` is the scene entered next, or `null`, and `kept` is `true` when the instance is kept (`keepAlive`) and entered again by `back()`. A cleanup that throws while the scene is left is reported on the error bus and the move goes on. Must be called inside a `defineScene()` factory.

**Throws:** `GwenContextError` if called outside a `defineScene()` factory.

**Example:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onExit } from "@gwenjs/core/scene";

const Position = defineComponent({
  name: "DocsApiExitPosition",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => ({
  start: props,
}));

export const GameScene = defineScene("game", () => {
  const player = useActor(PlayerActor);
  onExit(() => player.despawnAll());
});
```

#### onPreload(cb)

**Signature:**
```ts check
import { onPreload } from "@gwenjs/core/scene";
import type { ScenePreloadEvent } from "@gwenjs/schema";

const check: (cb: (event: ScenePreloadEvent) => void | Promise<void>) => void = onPreload;
```

**Description.** Registers a callback fired on `scene:preload` while this scene is the target. Calls accumulate in call order. Must be called inside a `defineScene()` factory.

`event.kind` is what the scene will be in `scene:stack` once it is in. The listeners, the option `preload` and `onPreload()` read the same value.

| `kind` | When |
|---|---|
| `'modal'` | `push` of a scene with `overlay: 'modal'`, also over an open overlay |
| `'passthrough'` | `push` of a scene with `overlay: 'passthrough'`, also over an open overlay |
| `'scene'` | Any other load: first scene, `replace`, `back`, `push` of a scene with no `overlay`, every load of a build with `sceneNavigation` off |

**Throws:** `GwenContextError` with code `CORE:OUTSIDE_SCENE_CONTEXT` if called outside a `defineScene()` factory.

**Example:**
```ts check
import { defineScene, onPreload } from "@gwenjs/core/scene";

export const GameScene = defineScene("game", () => {
  onPreload(async (event) => {
    event.progress("level", 1, 1);
  });
});
```

#### SceneOptions

**Signature:**
```ts check
import type { SceneOptions } from "@gwenjs/core/scene";
import type { SceneGuard, ScenePreloadEvent } from "@gwenjs/schema";

type Shape = {
  readonly keepAlive?: boolean;
  readonly overlay?: "modal" | "passthrough";
  readonly clock?: "sim" | "real";
  readonly preload?: (event: ScenePreloadEvent) => void | Promise<void>;
  readonly canEnter?: SceneGuard;
};

export const toShape = (options: SceneOptions): Shape => options;
export const fromShape = (shape: Shape): SceneOptions => shape;
```

**Description.** The options of a scene: the third argument of `defineScene`. Core reads these five keys. A plugin adds its own by declaration merging on `GwenSceneOptions` from `@gwenjs/schema`.

| Key | Type | Description |
|---|---|---|
| keepAlive | `boolean` | The instance sleeps on `push` and wakes on `back()`. Not with `overlay` |
| overlay | `'modal' \| 'passthrough'` | Open the scene over the current one instead of replacing it. `modal` holds the simulation. `passthrough` keeps the game running |
| clock | `'sim' \| 'real'` | The clock of the scene's update phases. An overlay on a modal defaults to `real` |
| preload | `(event: ScenePreloadEvent) => void \| Promise<void>` | Runs before the scene is entered. `event.kind` is listed under [onPreload](#onpreload-cb) |
| canEnter | `SceneGuard` | Guard run before the scene is entered by `push`, `replace` or `back`. Return `deny()` or `redirect()` to refuse or divert |

**Throws:** `GwenError` with code `CORE:SCENE_KEEPALIVE_OVERLAY` in dev when `keepAlive` and `overlay` are both set. `CORE:FEATURE_DISABLED` when the build has the matching feature off.

**Example:**
```ts check
import { defineScene } from "@gwenjs/core/scene";

export const PauseScene = defineScene(
  "pause",
  () => {
    // ...
  },
  { overlay: "modal" },
);
```

#### useScenes()

**Signature:**
```ts check
import { useScenes } from "@gwenjs/core/scene";
import type { GwenSceneNavigator } from "@gwenjs/schema";

const check: () => GwenSceneNavigator = useScenes;
```

**Description.** Returns the scene navigator of the current engine. Its methods are `replace(name, params?)`, `push(name, params?)`, `back()` and `close(name)`. Each returns a `Promise<NavigationResult>`. Its fields are `current`, `stack`, `history`, `entries` and `kept`. See [Scene Navigation](/essentials/scene-navigation).

**Returns:** `GwenSceneNavigator`.

**Throws:** `GwenError` with code `CORE:FEATURE_DISABLED` when the build has the feature `sceneNavigation` off. `GwenContextError` with code `CORE:OUTSIDE_ENGINE_CONTEXT` outside an engine context.

**Example:**
```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

let gameOver = false;

export const GameScene = defineScene("game", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (gameOver) scenes.replace("menu");
  });
});
```

#### useOwnerScene()

**Signature:**
```ts check
import { useOwnerScene } from "@gwenjs/core/scene";
import type { GwenSceneName } from "@gwenjs/schema";

const check: () => GwenSceneName | null = useOwnerScene;
```

**Description.** Returns the name of the scene that owns the code that runs, or `null` outside any scene. It reads the current scope: the scene factory, a system or an actor of the scene, or a frame hook of it. It throws in no context.

**Returns:** `GwenSceneName | null`.

#### deny(message?)

**Signature:**
```ts check
import { deny } from "@gwenjs/core/scene";
import type { SceneGuardVerdict } from "@gwenjs/schema";

const check: (message?: string) => SceneGuardVerdict = deny;
```

**Description.** The `canEnter` verdict that refuses the scene. The navigation resolves `{ ok: false, reason: 'denied' }`, with `message` when one is given.

**Example:**
```ts check
import { defineScene, deny } from "@gwenjs/core/scene";

const keyOwned = false;

defineScene("boss", () => {}, {
  canEnter: () => (keyOwned ? true : deny("The door is locked.")),
});
```

#### redirect(scene, params?)

**Signature:**
```ts check
import { redirect } from "@gwenjs/core/scene";
import type { GwenSceneName, SceneGuardVerdict } from "@gwenjs/schema";

const check: (scene: GwenSceneName, params?: Record<string, unknown>) => SceneGuardVerdict =
  redirect;
```

**Description.** The `canEnter` verdict that enters `scene` with `params` instead, as the request asked. The guard of `scene` runs first. A chain of more than 8 redirects in one navigation rejects with `CORE:SCENE_GUARD_LOOP`.

**Example:**
```ts check
import { defineScene, redirect } from "@gwenjs/core/scene";

const loggedIn = false;

defineScene("shop", () => {}, {
  canEnter: () => (loggedIn ? true : redirect("login")),
});
```

## `@gwenjs/core/store`

`defineStore(name, init, { scope })` names a state: `scope` is `"game"` (default) or `"scene"`. `useStore(store)` returns its plain object, `store.reset()` gives it the values of a new `init()`. Both throw a `GwenContextError` outside their scope. See [Shared state](/essentials/shared-state).

## `@gwenjs/core/tween`

Tweens and tween sequences. Both composables need an active engine context.

**Exports:** `useTween`, `useSequence`, and the easing functions (`linear`, `easeInQuad`, `spring`, …).

**Usage:**
```ts check
import { useTween, useSequence } from '@gwenjs/core/tween'
```

### Tweens

#### useTween(options)

**Signature:**
```ts check
import {
  useTween,
  type TweenHandle,
  type TweenOptions,
  type TweenableValue,
} from "@gwenjs/core/tween";

const check: <T extends TweenableValue>(options: TweenOptions<T>) => TweenHandle<T> | null =
  useTween;
```

**Description.** Creates an animation tween. Returns a handle with methods to play, pause, resume, reset, and register a completion callback. Returns `null` when the pool policy is `drop` and the pool is exhausted. The default policy grows the pool instead.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| options.duration | `number` | Duration in seconds |
| options.easing | `EasingName \| ((t: number) => number)` | Easing name or function (optional) |
| options.loop | `boolean` | Loop animation (optional) |
| options.yoyo | `boolean` | Reverse animation on loop (optional) |

**Returns:** `TweenHandle<T> | null` — tween controller with methods: `.play({ from, to })`, `.pause()`, `.resume()`, `.reset()`, `.onComplete(cb)`, and properties: `.value`, `.playing`. `null` when a `drop` pool is exhausted.

**Example:**
```ts check
import { useTween } from "@gwenjs/core/tween";

export function fadeIn(): void {
  const opacity = useTween<number>({ duration: 0.5, easing: "easeInOutQuad" });
  if (opacity === null) return;
  opacity.play({ from: 0, to: 1 });
  opacity.onComplete(() => {
    console.log(opacity.value);
  });
}
```

#### useSequence(steps)

**Signature:**
```ts check
import { useSequence } from "@gwenjs/core/tween";

type Steps = Parameters<typeof useSequence>[0];
type Handle = ReturnType<typeof useSequence>;

const check: (steps: Steps, options?: { readonly repeat?: boolean }) => Handle = useSequence;
```

**Description.** Runs tweens, timed waits and functions in order. A step is `{ tween, from, to }`, `{ wait }` (seconds) or a function, called with no argument. With `{ repeat: true }` the first step follows the last one, and `onComplete` runs at the end of each cycle. The time past the end of a wait counts for the next wait; a wait after a tween step counts from the update that ends the tween. Calling `play()` again restarts the sequence from the first step. Must be called inside an engine context; throws `GwenContextError` otherwise.

**Returns:** `SequenceHandle` — `.play()`, `.pause()`, `.reset()`, `.onComplete(cb)`.

**Example:**
```ts check
import { useSequence, useTween } from "@gwenjs/core/tween";

export function intro(): void {
  const fadeIn = useTween<number>({ duration: 0.5 });
  const fadeOut = useTween<number>({ duration: 0.5 });
  if (fadeIn === null || fadeOut === null) return;
  const seq = useSequence([
    { tween: fadeIn, from: 0, to: 1 },
    { wait: 0.5 },
    { tween: fadeOut, from: 1, to: 0 },
  ]);
  seq.play();
}
```

## `@gwenjs/core/node`

Node-only entry. Importing it declares that the code runs in Node. Nothing is sniffed at runtime. The glue and the binary are found in the package `wasm/` directory.

**Exports:** `loadGwenModule`, `createEngine`, `setupGwen`. Types: `CoreVariant`, `InitWasmOptions`.

**Usage:**
```ts check
import { createEngine, loadGwenModule, setupGwen } from '@gwenjs/core/node'
```

### loadGwenModule(variant)

**Signature:**
```ts check
import { loadGwenModule, type CoreVariant } from "@gwenjs/core/node";

const check: (variant: CoreVariant) => Promise<WebAssembly.Module> = loadGwenModule;
```

**Description.** Compiles `gwen_core_bg.wasm` for `variant` once per process. Every call for the same variant returns the same promise, so the same `WebAssembly.Module`.

**Throws:** rejects with `GwenError` `CORE:WASM_LOAD_ERROR` when the artefact is missing. The message names `gwen_core_bg.wasm` and the three paths tried. A rejection is not cached: the next call looks again and rejects with a new error.

### createEngine(options?)

**Signature:**
```ts check
import type { GwenEngine, GwenEngineOptions } from "@gwenjs/core";
import { createEngine, type InitWasmOptions } from "@gwenjs/core/node";

const check: (options?: GwenEngineOptions & InitWasmOptions) => Promise<GwenEngine> = createEngine;
```

**Description.** Checks the config, then calls [`setupGwen`](#node-setupgwen). With `_bridge`, it passes the options to `createEngine` from `@gwenjs/core`. An invalid config rejects with `GwenConfigError` before any WASM loads.

### setupGwen(options?) {#node-setupgwen}

**Signature:**
```ts check
import type { GwenEngine, GwenEngineOptions } from "@gwenjs/core";
import { setupGwen, type InitWasmOptions } from "@gwenjs/core/node";

const check: (options?: GwenEngineOptions & InitWasmOptions) => Promise<GwenEngine> = setupGwen;
```

**Description.** Loads WASM and creates the engine. It needs no option: the variant is `light`.

- **Isolated.** `wasmInstance` defaults to `"isolated"`: each engine has its own instance and linear memory.
- **Cached module.** The binary comes from `loadGwenModule(variant)`, compiled once per variant.
- **Caller sources win.** The glue side is `glue` or `jsUrl`. The binary side is `wasmUrl`, `wasmBytes` or `wasmModule`. A default is injected only for the side you left empty, so passing one side never causes a two-source error.

**Example:**
```ts check
import { createEngine } from "@gwenjs/core/node";

export async function run(): Promise<void> {
  const engine = await createEngine({ variant: "physics2d" });
  await engine.startExternal();
  await engine.advance(1 / 60);
  await engine.stop();
}
```

Bun and Deno with Node compatibility are not tested.

## GwenCoreAbiError

`GwenCoreAbiError` is the public error when a core binary's `abi` is missing or is not the number this package expects (`CORE:WASM_ABI_MISMATCH`). `expected` is that number. `actual` is the number, or `null`. `init` throws it before any instance (#712).

## GwenWasmMismatchError

`GwenWasmMismatchError` is the public error for a glue/binary mismatch (`CORE:WASM_GLUE_MISMATCH`). `reason` is `build`, `fingerprint`, `exports`, or `imports`. `expected` and `actual` name the two sides. `checkGwenModule` (internal, not exported from `@gwenjs/core`; `packages/core/src/engine/wasm-contract.ts:3`) throws it on the compiled module, before any instance. `init` calls that check before it acquires an instance (#263).

In development the hint is `Load the binary with the factory of the same build (pnpm build:wasm rebuilds both).` A production build omits the hint.

## Migration

A plugin that imports `@gwenjs/core` moves its imports to `@gwenjs/schema` and the `#gwen/<x>` entries: see [Moving a Plugin Off the Core](/kit/leaving-core).

Names removed from the core WASM bridge. Physics is a surface a plugin declares and reads with `useWasmSurface` from `@gwenjs/core/bridge`. `WasmEngine` is now the base exports of every variant.

| Kind | Old | New |
| --- | --- | --- |
| member | `hasPhysics` (`WasmBridge`) | `useWasmSurface(...).variant` |
| member | `getPhysicsBridge` (`WasmBridge`) | `useWasmSurface(...).exports`, or `.requireExports()` to check the declared names first |
| type | `WasmEnginePhysics2D` (`@gwenjs/core/internal`) | `Physics2DWasmBridge` (`@gwenjs/physics2d`) |
| type | `WasmEnginePhysics3D` (`@gwenjs/core/internal`) | `Physics3DWasmBridge`, which lives in `@gwenjs/physics3d` |
| type | `WasmEngine` with the optional physics members | `WasmEngine` holds the base exports only |
| function | `detectCoreVariant` (`@gwenjs/core/internal`) | Declare `meta.coreBuild` on the module. The app resolves the build (`CoreBuildResolution`). `CoreVariant` is now the schema build-name type, so it accepts any declared name |
| entry | `@gwenjs/core/internal` | Removed. `WasmBridgeImpl`, `executeAsync`, `runScenePreload`, `TweenPlugin`, `TweenPluginOptions` -> `@gwenjs/core/bootstrap`. `hotCompareComponent`, `hotReplaceActor`, `hotReplaceLayout`, `hotReplacePlugin`, `hotReplaceScene`, `hotReplaceSystem`, `GwenHotKind`, `GwenHotReloadReason`, `GwenHotReport` -> `@gwenjs/core/hmr`. `asFullEngine`, `reportRejectedHook`, `GwenCoreGlueFactoryModule` -> `@gwenjs/core`. Every other name has no public home |
