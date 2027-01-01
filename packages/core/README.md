# @gwenjs/core

Core primitives for the GWEN game engine — entity management, components, systems, actors, scenes, and the plugin architecture.

## Installation

```bash
npm install @gwenjs/core
```

## Subpath imports

`@gwenjs/core` exposes a root entrypoint and additional subpath entrypoints to keep bundle sizes small:

| Subpath               | What it exports                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@gwenjs/core`        | `createEngine`, `useEngine`, `defineComponent`, `Types`, `createLogger`, `setupGwen`, `onCleanup`                                                                                                                         |
| `@gwenjs/core/system` | `defineSystem`, `onUpdate`, `onBeforeUpdate`, `onAfterUpdate`, `onRender`, `useQuery`, `useService`, `useWasmModule`, `useComponent`, `useComponentLookup`                                                                |
| `@gwenjs/core/actor`  | `defineActor`, `onStart`, `onDestroy`, `useEntityId`, `tryUseEntityId`, `definePrefab`, `useActor`, `usePrefab`, `useTransform`, `useTransform3D`, `defineLayout`, `useLayout`, `placeActor`, `placeGroup`, `placePrefab` |
| `@gwenjs/core/scene`  | `defineScene`, `useScenes`, `useOwnerScene`, `deny`, `redirect`                                                                                                                                                           |
| `@gwenjs/core/node`   | `createEngine`, `setupGwen`, `loadGwenModule` — Node only; importing it declares Node. No options needed, each engine isolated, the compiled module cached per variant                                                    |

## Quick start

```ts
import { setupGwen, defineComponent, Types } from "@gwenjs/core";
import { defineSystem, useQuery, onUpdate } from "@gwenjs/core/system";

// 1. Define components (Structure-of-Arrays)
const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

const Velocity = defineComponent({
  name: "Velocity",
  schema: { x: Types.f32, y: Types.f32 },
});

// 2. Define a system
const MovementSystem = defineSystem("MovementSystem", () => {
  const entities = useQuery([Position, Velocity]);

  onUpdate((dt) => {
    for (const chunk of entities) {
      const pos = chunk.get(Position);
      const vel = chunk.get(Velocity);
      for (let i = 0; i < chunk.count; i++) {
        pos.x[i] += vel.x[i] * dt;
        pos.y[i] += vel.y[i] * dt;
      }
    }
  });
});

// 3. Create and start the engine. setupGwen() loads WASM. start() is async.
const engine = await setupGwen();
await engine.use(MovementSystem);
await engine.start();
```

## Components

Components describe the data layout of entities. Fields are declared with `Types.*` and component data is stored and accessed via the engine.

```ts
import { defineComponent, Types, useEngine } from "@gwenjs/core";

const Health = defineComponent({
  name: "Health",
  schema: { hp: Types.f32, max: Types.f32 },
});

// Add component data to an entity
const engine = useEngine();
engine.addComponent(entityId, Health, { hp: 100, max: 100 });

// Read in a system via entity accessor
for (const entity of entities) {
  const health = entity.get(Health);
  if (health && health.hp <= 0) {
    /* ... */
  }
}
```

Available types: `Types.f32`, `Types.f64`, `Types.i32`, `Types.i64`, `Types.u32`, `Types.u64`, `Types.bool`, `Types.string`, `Types.persistentString`, `Types.vec2`, `Types.vec3`, `Types.vec4`, `Types.quat`, `Types.color`, `Types.entity`.

## Systems

Systems run game logic every frame. Use `useQuery` to iterate chunks, `each()` to iterate entities, and frame hooks to schedule work.

```ts
import {
  defineSystem,
  useQuery,
  onUpdate,
  onBeforeUpdate,
  onAfterUpdate,
  onRender,
} from "@gwenjs/core/system";

const PhysicsSystem = defineSystem("PhysicsSystem", () => {
  const entities = useQuery([Position, Velocity]);

  onBeforeUpdate((dt) => {
    /* runs before update */
  });
  onUpdate((dt) => {
    /* main update */
  });
  onAfterUpdate((dt) => {
    /* runs after update */
  });
  onRender(() => {
    /* render pass */
  });
});
```

`useQuery` must be called during the setup phase, not inside a frame hook.

## Actors

Actors are entity-bound objects with a lifecycle. Use `defineActor` for interactive game objects.

```ts
import { defineActor, onStart, onDestroy, definePrefab, useActor } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";

const EnemyPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Health, defaults: { hp: 100, max: 100 } },
]);

const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  const health = useComponent(Health);

  onStart(() => {
    health.hp = props.hp;
    health.max = props.hp;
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

// Register and spawn
await engine.use(EnemyActor.plugin);
engine.run(() => {
  const enemies = useActor(EnemyActor);
  const id = enemies.spawn({ hp: 50 });
  enemies.despawn(id);
});
```

### Lifecycle hooks (actor only)

| Hook            | When              |
| --------------- | ----------------- |
| `onStart(fn)`   | Once, after spawn |
| `onDestroy(fn)` | Once, on despawn  |

### `useEntityId`

Returns the entity ID of the actor being set up. Valid only during the `defineActor` factory function (including composables called from it).

`useEntityId(composable?)` takes the public name to report when the call is outside an actor. With no argument the name is `useEntityId`.

```ts
const MyActor = defineActor(MyPrefab, () => {
  const id = useEntityId(); // bigint
});
```

### `tryUseEntityId`

Returns that same id while a `defineActor` factory is running, and `undefined` in a system, with no engine, or after the factory has returned. It does not throw. After a nested spawn the outer factory reads its own id again.

```ts
const id = tryUseEntityId();
```

## Events

```ts
import { defineHooks, emit, useHook } from '@gwenjs/core'

export const GameHooks = defineHooks({
  'player:died': (): void => undefined,
  'enemy:hit': (_damage: number): void => undefined,
})

emit('enemy:hit', 42)

useHook('enemy:hit', (damage) => { ... })
```

## Scenes

```ts
import { defineScene, onEnter, onExit, useScenes } from '@gwenjs/core/scene'
import { onUpdate } from '@gwenjs/core/system'

export const MenuScene = defineScene('menu', () => {
  const scenes = useScenes()
  onUpdate(() => {
    if (/* start pressed */) scenes.replace('game', { level: 1 })
  })
})

export const GameScene = defineScene(
  'game',
  () => {
    onEnter((params, info) => {
      console.log('level', params?.level, 'from', info?.from, 'fresh', info?.fresh)
    })
    onExit(({ to, kept }) => {
      console.log('leaving for', to, 'kept', kept)
    })
  },
  { keepAlive: true },
)

// Navigate — useScenes must be called inside an engine context
const PauseSystem = defineSystem('PauseSystem', () => {
  const scenes = useScenes()
  onUpdate(() => {
    if (/* pause pressed */) scenes.push('pause')
  })
})
```

## Plugin system

```ts
import { setupGwen } from "@gwenjs/core";

const engine = await setupGwen();

// Plugins are GwenPlugin objects returned by defineSystem, defineActor().plugin, etc.
await engine.use(MovementSystem);
await engine.use(EnemyActor.plugin);

await engine.start();
await engine.stop();
```

## Logger

```ts
import { createLogger } from "@gwenjs/core";

const log = createLogger("game:my-system");
log.warn("something odd");
log.error("oops");
```

## License

[MPL-2.0](./LICENSE)

## Public exports

### `.`

<!-- readme-exports:start . generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `ActorErrorCodes`, `CoreErrorCodes`, `EngineMemory`, `FLAG_TELEPORT`, `GwenActorError`, `GwenComponentLimitError`, `GwenConfigError`, `GwenContextError`, `GwenCoreAbiError`, `GwenEngineStateError`, `GwenHookNameError`, `GwenLogger`, `GwenPluginDependencyError`, `GwenPluginExtensionApiError`, `GwenPluginNotFoundError`, `GwenPluginOptionsError`, `GwenPluginProvideError`, `GwenPluginShapeError`, `GwenScenePreloadError`, `GwenTransformRefError`, `GwenWasmAbiError`, `GwenWasmError`, `GwenWasmMismatchError`, `GwenWasmPanicError`, `Types`, `asFullEngine`, `consoleLogProvider`, `createEngine`, `createEngineLocal`, `createEntityId`, `createErrorBus`, `createLogger`, `defineComponent`, `defineHooks`, `emit`, `getComponentAfterPendingOps`, `isAliveAfterPendingOps`, `isEntityDormant`, `onCleanup`, `reportRejectedHook`, `setupGwen`, `unpackEntityId`, `useEngine`, `useHook`, `watchPause`, `withAsyncContext`, `withCleanup`

Types: `Color`, `ComponentAccessor`, `ComponentBody`, `ComponentDefinition`, `ComponentSchema`, `ComponentType`, `CoreVariant`, `CoreWasmErrorCode`, `CreateLoggerOptions`, `EngineCapacity`, `EngineErrorBus`, `EngineErrorPayload`, `EngineFrame`, `EngineFramePhaseMs`, `EngineLocal`, `EngineStateChangePayload`, `EngineStats`, `EntityId`, `GwenCoreGlueFactoryModule`, `GwenDisposable`, `GwenEngine`, `GwenEngineOptions`, `GwenEngineState`, `GwenEngineStateChangeReason`, `GwenEngineStateMethod`, `GwenExtensionApiMismatch`, `GwenHookable`, `GwenPlugin`, `GwenPluginNotFoundErrorOptions`, `GwenProvides`, `GwenRuntimeHooks`, `GwenWasmMismatchReason`, `GwenWasmModules`, `HookHandlerMap`, `IGwenLogger`, `InferComponent`, `InferHooks`, `InferSchemaType`, `MemoryRegion`, `MemoryView`, `MemoryViewArray`, `MemoryViewDescriptor`, `MemoryViewType`, `PlacementBridge`, `PluginErrorContext`, `SchemaLayout`, `SchemaType`, `SpawnPlace`, `TransformRefInvalidReason`, `Vector2D`, `WasmBridge`, `WasmChannelOptions`, `WasmMemoryOptions`, `WasmMemoryRegion`, `WasmModuleHandle`, `WasmModuleOptions`, `WasmRegionView`, `WasmRingBuffer`

<!-- readme-exports:end -->

`EngineMemory` — Per-engine views over gwen-core linear memory.

`FLAG_TELEPORT` — Bit 2 of a history slot: the renderer copies `current` and skips the lerp.

`GwenTransformRefError` — The `transform:2d` or `transform:3d` reader rejected a call; `reason` is `dead-entity`, `foreign-engine` or `engine-stopped`.

`GwenCoreAbiError` — The core binary abi is missing or is not the number this package expects.

`GwenWasmAbiError` — A plugin WASM module declared an ABI version other than the core's.

`GwenWasmError` — Recoverable failure of one core WASM export.

`GwenWasmPanicError` — A core WASM trap that does not extend `GwenWasmError`.

`GwenWasmMismatchError` — A compiled module does not match the glue from the same build.

`GwenWasmMismatchReason` — `build`, `fingerprint`, `exports`, or `imports`.

`createEngineLocal` — Returns an `EngineLocal<T>` from `init` and an optional `dispose`.

`watchPause` — `watchPause(scope, fn)` calls `fn` with whether the scope is paused, at once then at each change, and returns the function that stops it; a modal or a sleeping scene is not a pause.

`isEntityDormant` — `isEntityDormant(engine, id)` is `true` once a pooled actor's `release()` is flushed at the end of the frame; a pooled actor with no component row always reads `false`.

`getComponentAfterPendingOps` — `getComponentAfterPendingOps(engine, id, def)` is what `engine.getComponent` will answer once the adds, removes and destroys an open chunk loop holds back are applied.

`isAliveAfterPendingOps` — `isAliveAfterPendingOps(engine, id)` is `engine.isAlive` counting the creates and destroys an open chunk loop holds back; a stopped engine throws `CORE:ENGINE_DISPOSED`.

`CoreWasmErrorCode` — Codes a core WASM export puts on the thrown `Error`; panic is not in this set.

`EngineFrame` — Interpolation state for the display frame currently running.

`EngineLocal` — Per-engine state slot.

`GwenEngineStateMethod` — Lifecycle call rejected by `GwenEngineStateError`.

`GwenWasmModules` — Augmentable registry of loaded WASM module names to their export types.

`MemoryView` — Named view with `array`, `epoch`, and `dispose()`.

`MemoryViewArray` — Typed array or `DataView` for one `MemoryViewType`.

`MemoryViewDescriptor` — Name, view type, and functions that return the pointer and the length.

`MemoryViewType` — `WasmMemoryRegion["type"]` or `"dataview"`.

`TransformRefInvalidReason` — `dead-entity`, `foreign-engine` or `engine-stopped`.

### `./bridge`

<!-- readme-exports:start ./bridge generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `defineWasmSurface`, `useWasmSurface`

Types: `WasmSurfaceHandle`, `WasmSurfaceSpec`

<!-- readme-exports:end -->

`defineWasmSurface` takes a plugin-declared `Exports` interface, an `id` and a `codePrefix`. `useWasmSurface` binds that `WasmSurfaceSpec` to the current engine. `WasmSurfaceHandle.exports` is the live glue, typed as `Exports`. Call `requireExports()` in setup. It throws `CORE:WASM_EXPORT_MISSING` when a declared name is absent. `memory`, `allocSharedBuffer` and `freeSharedBuffer` delegate to the engine bridge.

### `./system`

<!-- readme-exports:start ./system generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `defineSystem`, `onAfterUpdate`, `onBeforeUpdate`, `onRender`, `onUpdate`, `useComponent`, `useComponentLookup`, `useQuery`, `useService`, `useTimer`, `useWasmModule`

Types: `ChunkColumns`, `ComponentDef`, `ComponentHandle`, `ComponentLookup`, `DiscoverablePlugin`, `EntityAccessor`, `LiveQuery`, `Query`, `QueryChunk`, `TimerHandle`, `TimerOptions`

<!-- readme-exports:end -->

### `./actor`

<!-- readme-exports:start ./actor generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `PoolExhaustedError`, `defineActor`, `defineActorPool`, `defineLayout`, `definePrefab`, `defineTrait`, `onDestroy`, `onDisable`, `onEnable`, `onFactoryEnd`, `onRelease`, `onReset`, `onStart`, `placeActor`, `placeGroup`, `placePrefab`, `tryUseEntityId`, `useActor`, `useActorLookup`, `useActorPool`, `useActorQuery`, `useChildren`, `useEntityId`, `useLayout`, `usePrefab`, `useSelf`, `useStates`, `useTrait`, `useTraitOf`, `useTransform`, `useTransform3D`, `watchActorLeaks`

Types: `ActorDefinition`, `ActorHandle`, `ActorInstance`, `ActorLookup`, `ActorPlugin`, `ActorPool`, `ActorPoolDefinition`, `ActorSelf`, `ChildrenHandle`, `CustomScope`, `LayoutDefinition`, `LayoutHandle`, `PlaceHandle`, `PoolHooks`, `PoolOptions`, `PoolStats`, `PrefabDefinition`, `PrefabEntries`, `PrefabHandle`, `PrefabInit`, `PrefabOptions`, `PrefabSetter`, `RenderFn`, `ScopeEndReason`, `SpawnAfterScopeEndDetail`, `SpawnArgs`, `SpawnPlace`, `State`, `States`, `Trait`, `Transform3DHandle`, `TransformHandle`, `UpdateFn`, `UseLayoutOptions`, `VoidFn`, `WatchActorLeaksOptions`

<!-- readme-exports:end -->

`PrefabEntries` — One prefab slot per component. `definePrefab` also accepts a bare component or a prefab in that list.

`PrefabOptions` — The `name` and `init` of `definePrefab`.

### `./scene`

<!-- readme-exports:start ./scene generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `defineScene`, `deny`, `onEnter`, `onExit`, `onPreload`, `onTransitionEnter`, `onTransitionExit`, `redirect`, `useOwnerScene`, `useScenes`, `useSystem`

Types: `SceneFactory`, `SceneOptions`, `SceneOptionsRefusal`, `SceneSelf`, `SystemHandle`

<!-- readme-exports:end -->

### `./tween`

<!-- readme-exports:start ./tween generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `easeInBack`, `easeInBounce`, `easeInCubic`, `easeInElastic`, `easeInExpo`, `easeInOutBack`, `easeInOutBounce`, `easeInOutCubic`, `easeInOutElastic`, `easeInOutExpo`, `easeInOutQuad`, `easeInOutQuart`, `easeInOutSine`, `easeInQuad`, `easeInQuart`, `easeInSine`, `easeOutBack`, `easeOutBounce`, `easeOutCubic`, `easeOutElastic`, `easeOutExpo`, `easeOutQuad`, `easeOutQuart`, `easeOutSine`, `linear`, `spring`, `useSequence`, `useTween`

Types: `EasingName`, `TweenHandle`, `TweenOptions`, `TweenableValue`

<!-- readme-exports:end -->

### `./system/module`

<!-- readme-exports:start ./system/module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `default`

Types: none

<!-- readme-exports:end -->

### `./actor/module`

<!-- readme-exports:start ./actor/module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `default`

Types: none

<!-- readme-exports:end -->

### `./scene/module`

<!-- readme-exports:start ./scene/module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `default`

Types: none

<!-- readme-exports:end -->

### `./tween/module`

<!-- readme-exports:start ./tween/module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `default`

Types: none

<!-- readme-exports:end -->

### `./testing`

<!-- readme-exports:start ./testing generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `FRAME_LOOP_BOX_HALF`, `FRAME_LOOP_MAX_ENTITIES`, `NO_MEMORY_WASM`, `StringPoolManager`, `WasmBridgeImpl`, `clearActiveEngine`, `componentRegistryFor`, `computeSchemaLayout`, `createDisposable`, `createRealEngine`, `hotReplaceActor`, `hotReplaceScene`, `invalidateWasmModule`, `isFrameBudgetAdvisory`, `measureAllocations`, `measureFrameLoop`, `nodeArtefactUrls`, `resetAutoFallbackLog`, `setActiveEngine`, `setEntityDormant`, `startScenes`, `wasmArtifactDir`, `wasmArtifactPath`, `wasmDataUrl`

Types: `AllocationReport`, `CreateRealEngineOptions`, `FrameScene`, `MeasureAllocOptions`, `RealEngineHandle`, `SceneManifestRegistry`, `SchemaLayout`

<!-- readme-exports:end -->

### `./wasm/light`

<!-- readme-exports:start ./wasm/light generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Engine`, `JsEntityId`, `default`, `initSync`

Types: `InitInput`, `InitOutput`, `SyncInitInput`

<!-- readme-exports:end -->

### `./wasm/physics2d`

<!-- readme-exports:start ./wasm/physics2d generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Engine`, `JsEntityId`, `default`, `initSync`

Types: `InitInput`, `InitOutput`, `SyncInitInput`

<!-- readme-exports:end -->

### `./wasm/physics3d`

<!-- readme-exports:start ./wasm/physics3d generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Engine`, `JsEntityId`, `default`, `initSync`

Types: `InitInput`, `InitOutput`, `SyncInitInput`

<!-- readme-exports:end -->

### `./wasm/light/factory`

<!-- readme-exports:start ./wasm/light/factory generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `CONTRACT`, `createGlue`, `wasmUrl`

Types: `GwenCoreGlueInstance`

<!-- readme-exports:end -->

### `./wasm/physics2d/factory`

<!-- readme-exports:start ./wasm/physics2d/factory generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `CONTRACT`, `createGlue`, `wasmUrl`

Types: `GwenCoreGlueInstance`

<!-- readme-exports:end -->

### `./wasm/physics3d/factory`

<!-- readme-exports:start ./wasm/physics3d/factory generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `CONTRACT`, `createGlue`, `wasmUrl`

Types: `GwenCoreGlueInstance`

<!-- readme-exports:end -->

### `./wasm/light-dev`

<!-- readme-exports:start ./wasm/light-dev generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Engine`, `JsEntityId`, `default`, `initSync`

Types: `InitInput`, `InitOutput`, `SyncInitInput`

<!-- readme-exports:end -->

### `./wasm/physics2d-dev`

<!-- readme-exports:start ./wasm/physics2d-dev generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Engine`, `JsEntityId`, `default`, `initSync`

Types: `InitInput`, `InitOutput`, `SyncInitInput`

<!-- readme-exports:end -->

### `./wasm/physics3d-dev`

<!-- readme-exports:start ./wasm/physics3d-dev generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `Engine`, `JsEntityId`, `default`, `initSync`

Types: `InitInput`, `InitOutput`, `SyncInitInput`

<!-- readme-exports:end -->

### `./wasm/light-dev/factory`

<!-- readme-exports:start ./wasm/light-dev/factory generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `CONTRACT`, `createGlue`, `wasmUrl`

Types: `GwenCoreGlueInstance`

<!-- readme-exports:end -->

### `./wasm/physics2d-dev/factory`

<!-- readme-exports:start ./wasm/physics2d-dev/factory generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `CONTRACT`, `createGlue`, `wasmUrl`

Types: `GwenCoreGlueInstance`

<!-- readme-exports:end -->

### `./wasm/physics3d-dev/factory`

<!-- readme-exports:start ./wasm/physics3d-dev/factory generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `CONTRACT`, `createGlue`, `wasmUrl`

Types: `GwenCoreGlueInstance`

<!-- readme-exports:end -->

### `./node`

<!-- readme-exports:start ./node generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `createEngine`, `loadGwenModule`, `setupGwen`

Types: `CoreVariant`, `InitWasmOptions`

<!-- readme-exports:end -->

`loadGwenModule` — Compiles `gwen_core_bg.wasm` once per variant; a missing artefact rejects `CORE:WASM_LOAD_ERROR` and is not cached.

### `./bootstrap`

framework packages and generated code only

No semver guarantee, except for `asyncContext`, `asyncEach` and `executeAsync`, which published packages import (`executeAsync` only in an older build's output): they keep their shape until the next major, and a new shape takes a new name.

<!-- readme-exports:start ./bootstrap generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `TweenPlugin`, `WasmBridgeImpl`, `asyncContext`, `asyncEach`, `executeAsync`, `holdWhenHidden`, `runScenePreload`, `sceneRuntimeOf`, `startScenes`

Types: `TweenPluginOptions`, `VisibilitySource`

<!-- readme-exports:end -->

### `./hmr`

framework packages and generated code only

<!-- readme-exports:start ./hmr generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `hotCompareComponent`, `hotReplaceActor`, `hotReplaceLayout`, `hotReplacePlugin`, `hotReplaceScene`, `hotReplaceSystem`, `hotReplaceZone`

Types: `GwenHotKind`, `GwenHotReloadReason`, `GwenHotReport`

<!-- readme-exports:end -->

### `./zone`

<!-- readme-exports:start ./zone generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `defineZone`, `useZones`

Types: `UseZonesOptions`, `UseZonesStreamer`, `ZoneContext`, `ZoneDefinition`, `ZoneOptions`

<!-- readme-exports:end -->

### `./store`

<!-- readme-exports:start ./store generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `defineStore`, `useSave`, `useStore`

Types: `LoadResult`, `Savable`, `Save`, `SaveOptions`, `StoreDefinition`, `StoreScope`

<!-- readme-exports:end -->
