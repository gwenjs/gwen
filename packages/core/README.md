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
| `@gwenjs/core/scene`  | `defineScene`, `defineSceneRouter`, `useSceneRouter`                                                                                                                                                                      |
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
import { defineScene, defineSceneRouter, useSceneRouter } from '@gwenjs/core/scene'

const MenuScene = defineScene({
  name: 'menu',
  systems: [MenuSystem],
})

const GameScene = defineScene({
  name: 'game',
  systems: [MovementSystem, PhysicsSystem],
})

const AppRouter = defineSceneRouter({
  initial: 'menu',
  routes: {
    menu: { scene: MenuScene, on: { START: 'game' } },
    game: { scene: GameScene, on: { PAUSE: 'menu' } },
  },
})

// Navigate — useSceneRouter must be called inside an engine context
const PlayerActor = defineActor(PlayerPrefab, () => {
  const nav = useSceneRouter(AppRouter)
  onUpdate(() => {
    if (/* game over */) nav.send('PAUSE')
  })
  return {}
})

// Or inside a system
const NavSystem = defineSystem('NavSystem', () => {
  const nav = useSceneRouter(AppRouter)
  onUpdate(() => {
    console.log(nav.current)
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

Values: `ActorErrorCodes`, `CoreErrorCodes`, `EngineMemory`, `FLAG_TELEPORT`, `GwenActorError`, `GwenComponentLimitError`, `GwenConfigError`, `GwenContextError`, `GwenCoreAbiError`, `GwenEngineStateError`, `GwenHookNameError`, `GwenLogger`, `GwenPluginDependencyError`, `GwenPluginExtensionApiError`, `GwenPluginNotFoundError`, `GwenPluginOptionsError`, `GwenPluginProvideError`, `GwenPluginShapeError`, `GwenScenePreloadError`, `GwenSceneRouterError`, `GwenTransformRefError`, `GwenWasmAbiError`, `GwenWasmError`, `GwenWasmMismatchError`, `GwenWasmPanicError`, `Types`, `asFullEngine`, `consoleLogProvider`, `createEngine`, `createEngineLocal`, `createEntityId`, `createErrorBus`, `createLogger`, `defineComponent`, `defineHooks`, `emit`, `isEntityDormant`, `onCleanup`, `reportRejectedHook`, `setupGwen`, `unpackEntityId`, `useEngine`, `useHook`, `withAsyncContext`, `withCleanup`

Types: `Color`, `ComponentAccessor`, `ComponentBody`, `ComponentDefinition`, `ComponentSchema`, `ComponentType`, `CoreVariant`, `CoreWasmErrorCode`, `CreateLoggerOptions`, `EngineCapacity`, `EngineConfig`, `EngineErrorBus`, `EngineErrorPayload`, `EngineFrame`, `EngineFramePhaseMs`, `EngineLocal`, `EngineStateChangePayload`, `EngineStats`, `EntityId`, `GwenDisposable`, `GwenEngine`, `GwenEngineOptions`, `GwenEngineState`, `GwenEngineStateChangeReason`, `GwenEngineStateMethod`, `GwenExtensionApiMismatch`, `GwenHookable`, `GwenPlugin`, `GwenPluginNotFoundErrorOptions`, `GwenProvides`, `GwenRuntimeHooks`, `GwenWasmMismatchReason`, `GwenWasmModules`, `HookHandlerMap`, `IGwenLogger`, `InferComponent`, `InferHooks`, `InferSchemaType`, `MemoryRegion`, `MemoryView`, `MemoryViewArray`, `MemoryViewDescriptor`, `MemoryViewType`, `PlacementBridge`, `PluginErrorContext`, `SchemaLayout`, `SchemaType`, `TransformRefInvalidReason`, `Vector2D`, `WasmBridge`, `WasmChannelOptions`, `WasmMemoryOptions`, `WasmMemoryRegion`, `WasmModuleHandle`, `WasmModuleOptions`, `WasmRegionView`, `WasmRingBuffer`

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

`isEntityDormant` — `isEntityDormant(engine, id)` is `true` once a pooled actor's `release()` is flushed at the end of the frame; a pooled actor with no component row always reads `false`.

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

Values: `defineSystem`, `onAfterUpdate`, `onBeforeUpdate`, `onRender`, `onUpdate`, `useComponent`, `useComponentLookup`, `useQuery`, `useService`, `useWasmModule`

Types: `ChunkColumns`, `ComponentDef`, `ComponentHandle`, `ComponentLookup`, `DiscoverablePlugin`, `EntityAccessor`, `LiveQuery`, `Query`, `QueryChunk`

<!-- readme-exports:end -->

### `./actor`

<!-- readme-exports:start ./actor generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `PoolExhaustedError`, `defineActor`, `defineActorPool`, `defineLayout`, `definePrefab`, `onDestroy`, `onDisable`, `onEnable`, `onRelease`, `onReset`, `onStart`, `placeActor`, `placeGroup`, `placePrefab`, `tryUseEntityId`, `useActor`, `useActorPool`, `useActorQuery`, `useChildren`, `useEntityId`, `useLayout`, `usePrefab`, `useTransform`, `useTransform3D`, `watchActorLeaks`

Types: `ActorDefinition`, `ActorHandle`, `ActorInstance`, `ActorPlugin`, `ActorPool`, `ActorPoolDefinition`, `ChildrenHandle`, `CustomScope`, `LayoutDefinition`, `LayoutHandle`, `PlaceHandle`, `PoolHooks`, `PoolOptions`, `PoolStats`, `PrefabDefinition`, `PrefabEntries`, `PrefabHandle`, `PrefabOverrides`, `RenderFn`, `Transform3DHandle`, `TransformHandle`, `UpdateFn`, `UseLayoutOptions`, `VoidFn`, `WatchActorLeaksOptions`

<!-- readme-exports:end -->

`PrefabEntries` — One prefab slot per component. `definePrefab` also accepts a bare component or a prefab in that list.

`PrefabOverrides` — Flat field bag merged into every component at spawn.

### `./scene`

<!-- readme-exports:start ./scene generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `defineScene`, `defineSceneRouter`, `onEnter`, `onExit`, `onPreload`, `onTransitionEnter`, `onTransitionExit`, `useSceneRouter`, `useSystem`

Types: `EventsOf`, `RouteConfig`, `SceneDefinition`, `SceneFactory`, `SceneInput`, `SceneRegistry`, `SceneRouterDefinition`, `SceneRouterHandle`, `SceneRouterOptions`, `StatesOf`, `SystemHandle`, `TransitionEffect`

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

### `./router/module`

<!-- readme-exports:start ./router/module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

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

Values: `NO_MEMORY_WASM`, `StringPoolManager`, `WasmBridgeImpl`, `clearActiveEngine`, `componentRegistryFor`, `computeSchemaLayout`, `createDisposable`, `createRealEngine`, `invalidateWasmModule`, `isFrameBudgetAdvisory`, `measureAllocations`, `nodeArtefactUrls`, `resetAutoFallbackLog`, `setActiveEngine`, `setEntityDormant`, `wasmArtifactDir`, `wasmArtifactPath`, `wasmDataUrl`

Types: `AllocationReport`, `CreateRealEngineOptions`, `MeasureAllocOptions`, `RealEngineHandle`, `SchemaLayout`

<!-- readme-exports:end -->

### `./bootstrap`

framework packages and generated code only

<!-- readme-exports:start ./bootstrap generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `SceneEnginePlugin`, `TweenPlugin`, `WasmBridgeImpl`, `executeAsync`, `registerSceneHandles`, `runScenePreload`

Types: `TweenPluginOptions`

<!-- readme-exports:end -->

### `./hmr`

framework packages and generated code only

<!-- readme-exports:start ./hmr generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `hotCompareComponent`, `hotReplaceActor`, `hotReplaceLayout`, `hotReplacePlugin`, `hotReplaceScene`, `hotReplaceSystem`

Types: `GwenHotKind`, `GwenHotReloadReason`, `GwenHotReport`

<!-- readme-exports:end -->

### `./internal`

no semver guarantee — framework packages and generated code only

<!-- readme-exports:start ./internal generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `EASING_MAP`, `FLAGS_OFFSET`, `FLAG_HAS_TRANSFORM`, `GwenScope`, `MAX_SAB_BYTES`, `SENTINEL`, `SceneEnginePlugin`, `SharedMemoryManager`, `StringPool`, `StringPoolManager`, `TRANSFORM3D_STRIDE`, `TRANSFORM_OFFSETS`, `TRANSFORM_STRIDE`, `Transform3D`, `TweenManager`, `TweenPlugin`, `TweenPool`, `WasmBridgeImpl`, `_getActorContext`, `_getActorEntityId`, `asFullEngine`, `autoProvider`, `buildTransformImports`, `createDisposable`, `createGwenHooks`, `engineContext`, `entityIndex`, `executeAsync`, `getTweenManager`, `getWasmBridge`, `hotCompareComponent`, `hotReplaceActor`, `hotReplaceLayout`, `hotReplacePlugin`, `hotReplaceScene`, `hotReplaceSystem`, `invalidateWasmModule`, `isolatedProvider`, `poisonWasmBridge`, `readInterpolatedTransform2D`, `readTransform3DPosition`, `readTransform3DRotation`, `readTransform3DScale`, `registerSceneHandles`, `reportRejectedHook`, `runScenePreload`, `sharedProvider`, `stringPoolFor`, `toGwenWasmError`, `transformPairOf`, `writeTransform3DPosition`, `writeTransform3DRotation`, `writeTransform3DScale`

Types: `GwenCoreGlueFactoryModule`, `GwenCoreGlueInstance`, `GwenCoreWasm`, `GwenHotKind`, `GwenHotReloadReason`, `GwenHotReport`, `GwenTransformImports`, `InitWasmOptions`, `InterpolatedTransform2D`, `TransformPair2D`, `TweenPluginOptions`, `TweenPoolPolicy`, `TweenSlot`, `WasmEngine`, `WasmEntityId`, `WasmInstanceMode`, `WasmInstanceProvider`

<!-- readme-exports:end -->

`GwenCoreGlueFactoryModule` — Creates one glue instance through `createGlue`.

`asFullEngine` — Narrows the engine base that a plugin `setup()` receives to the full engine, without a cast at the call site.

`GwenCoreGlueInstance` — One wasm-bindgen glue state: its `Engine` class and `initSync`, which instantiates a compiled module.

`WasmInstanceMode` — `shared` keeps one instance per module, and `isolated` is one instance per acquire.

`WasmInstanceProvider` — Acquires a glue and its memory for a compiled module, and releases that glue.

`_getActorContext` — Actor context for the spawn in progress, or `null` when no factory is running.

`hotCompareComponent` — Dev only: compares two definitions of one component and reports `reload` when the name or a field layout differs.

`hotReplaceActor` — Dev only: respawns every live instance of an actor with a new factory on every engine that installed it, keeping each entity id and component values, and reports `reload` when an engine is not `idle` or `running`.

`hotReplaceLayout` — Dev only: disposes and loads again every loaded `useLayout` handle of a layout with its new factory, and reports `reload` when an engine is not `idle` or `running`.

`hotReplacePlugin` — Dev only: swaps a local plugin in place, together with the plugins that name it in `requires.plugins`. Saves `hot` state of the swapped plugin and of those plugins before any teardown, retires the system and actor readers of its services and of those plugins' services, tears them down last installed first, installs the next plugin, restores its saved state, installs each of those plugins again and restores its saved state right after that install, then builds those readers again. Reports `reload` when the engine is not `idle` or `running`. Reports `plugin-in-use` when a plugin that does not name it requires such a service, or a scene or a plugin outside that set still reads one, or the name changed. Reports `extension-api-mismatch` when a reinstall is rejected with `CORE:PLUGIN_EXTENSION_API_MISMATCH`, and `plugin-swap-failed` when a reinstall fails for another reason or the new plugin was not installed. An applied swap can set `detail` to `hot state not restored`.

`hotReplaceScene` — Dev only: swaps a scene in place on every engine that installed it, and reports `reload` when the scene name differs, an engine is not `idle` or `running`, or a removed plugin is still required (`plugin-in-use`).

`registerSceneHandles` — Records the system handles of one scene on an engine so pause and resume follow that scene.

`hotReplaceSystem` — Dev only: swaps the body of a system in place on every engine that installed it, and reports `reload` when an engine is not `idle` or `running`.

`invalidateWasmModule` — Drops the module cached for a URL and reports whether an entry was removed.

`poisonWasmBridge` — Marks a core bridge poisoned after a trap that did not go through `toGwenWasmError`.

`reportRejectedHook` — Attaches a rejection handler to a fire-and-forget `callHook` result.

`sharedProvider` — Keeps one glue and one memory per compiled module for the whole process.

`toGwenWasmError` — Maps an export failure onto a typed error.

`readInterpolatedTransform2D` — Writes the interpolated 2D sample for a slot into `out`.

`transformPairOf` — The history pair an engine published, or `null` when none is published.

`InterpolatedTransform2D` — Caller-owned sample whose fields the helper writes.

`TransformPair2D` — The last two committed 2D history buffers.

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
