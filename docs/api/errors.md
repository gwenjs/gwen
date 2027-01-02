---
title: Errors
---

# Errors

A `GwenError` renders `[where] what`, then `Fix: <hint>` when `hint` is set, then `See <docsUrl> (<code>)`. Two arguments use `GWEN` as where. `docsUrl` is `docsBase + "/api/errors#" + anchor`. `docsBase` is the class static `docsBase`, or `https://gwenjs.github.io/gwen`. The anchor lower-cases the code and replaces `:` and `_` with `-`.

Outside an active context, capture a handle before an `await`:

```ts check
import { onStart, useTransform } from '@gwenjs/core/actor'

declare function loadAssets(): Promise<void>

// ✅ Capture handle synchronously in factory, use as closure after await
const transform = useTransform();
onStart(async () => {
  await loadAssets();
  transform.setPosition(400, 300); // closure — context not needed
});
```

## Namespaces

| Prefix           | Owner package (repo)                             | Codes const               | docsBase                                  |
| ---------------- | ------------------------------------------------ | ------------------------- | ----------------------------------------- |
| `CORE`           | `@gwenjs/core` (gwen)                            | `CoreErrorCodes`          | `https://gwenjs.github.io/gwen`           |
| `KIT`            | `@gwenjs/kit` (gwen)                             | `KitErrorCodes`           | `https://gwenjs.github.io/gwen`           |
| `SCHEMA`         | `@gwenjs/schema` (gwen)                          | —                         | `https://gwenjs.github.io/gwen`           |
| `APP`            | `@gwenjs/app` (gwen)                             | `AppErrorCodes`           | `https://gwenjs.github.io/gwen`           |
| `VITE`           | `@gwenjs/vite` (gwen)                            | `ViteErrorCodes`          | `https://gwenjs.github.io/gwen`           |
| `MATH`           | `@gwenjs/math` (gwen)                            | `MathErrorCodes`          | `https://gwenjs.github.io/gwen`           |
| `PHYSICS`        | `@gwenjs/physics-core` (gwen)                    | `PhysicsErrorCodes`       | `https://gwenjs.github.io/gwen`           |
| `PHYSICS2D`      | `@gwenjs/physics2d` (gwen)                       | `Physics2DErrorCodes`     | `https://gwenjs.github.io/gwen`           |
| `PHYSICS3D`      | `@gwenjs/physics3d` (gwen)                       | `Physics3DErrorCodes`     | `https://gwenjs.github.io/gwen`           |
| `RENDERER`       | `@gwenjs/renderer-core` (gwen)                   | `RendererErrorCodes`      | `https://gwenjs.github.io/gwen`           |
| `CAMERA`         | `@gwenjs/camera-core` (gwen)                     | `CameraErrorCodes`        | `https://gwenjs.github.io/gwen`           |
| `CONFORMANCE`    | `@gwenjs/plugin-conformance` (gwen)              | `ConformanceErrorCodes`   | `https://gwenjs.github.io/gwen`           |
| `AUDIO`          | `@gwenjs/audio` (gwenjs/audio)                   | `AudioErrorCodes`         | `https://gwenjs.github.io/audio`          |
| `ASSETS`         | `@gwenjs/assets` (gwenjs/assets)                 | `AssetsErrorCodes`        | `https://gwenjs.github.io/assets`         |
| `RENDERER_THREE` | `@gwenjs/renderer-three` (gwenjs/renderer-three) | `RendererThreeErrorCodes` | `https://gwenjs.github.io/renderer-three` |
| `INSPECTOR`      | `@gwenjs/inspector` (gwenjs/inspector)           | `InspectorErrorCodes`     | `https://gwenjs.github.io/inspector`      |
| `INPUT`          | `@gwenjs/input` (gwenjs/input)                   | —                         | `https://gwenjs.github.io/input`          |
| `RENDERER_HTML`  | `@gwenjs/renderer-html` (gwenjs/renderer-html)   | —                         | `https://gwenjs.github.io/renderer-html`  |
| `SPRITE`         | `@gwenjs/sprite` (gwenjs/sprite)                 | `SpriteErrorCodes`        | `https://gwenjs.github.io/sprite`         |
| `PLATFORMER`     | `@gwenjs/platformer-2d` (gwenjs/platformer-2d)   | —                         | `https://gwenjs.github.io/platformer-2d`  |

`RENDERER_THREE` throws `NOT_MOUNTED` and `OBJECT_ALREADY_ATTACHED`, and reports `WEBGL_UNAVAILABLE` on `engine.errors`. `INSPECTOR` has no codes on this page. The `AUDIO:` codes are documented on the plugin site, [gwenjs.github.io/audio/api/errors](https://gwenjs.github.io/audio/api/errors), not here. The `ASSETS:` codes are documented on the plugin site, [gwenjs.github.io/assets/api/errors](https://gwenjs.github.io/assets/api/errors), not here. The `RENDERER_THREE:` codes are documented on the plugin site, [gwenjs.github.io/renderer-three/api/errors](https://gwenjs.github.io/renderer-three/api/errors), not here.

## @gwenjs/core

<!-- errors-table:start CORE | node scripts/errors-table.mjs --write -->
### CORE:HOOK_NAME_INVALID {#core-hook-name-invalid}

Cause. The name is not `namespace:action` (`reason` `"format"`), or `emit` / a plugin `engine.hooks.callHook*` used a reserved namespace (`reason` `"reserved"`): `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`. Fix. Use `"namespace:action"`, for example `"enemy:died"`. Listen to a reserved name with `useHook`. Emit a name from your own namespace, declared with `defineHooks`.

### CORE:INTROSPECTION_PAGE_INVALID {#core-introspection-page-invalid}

Cause. `introspection.entities(page)` got a request outside its bounds: `page` is not an object, `offset` is not a safe integer of 0 or more, or `limit` is not a safe integer from 1 to `limits.maxPageSize` (default 1000). The message names the field, the value received and the page cap. The request is never clamped. Fix. Pass `{ offset, limit }` with `limit` from 1 to `introspection.limits.maxPageSize`. Raise the cap with the `introspection.maxPageSize` engine option (1 to 2000000).

### CORE:COMPONENT_LOOKUP_STALE {#core-component-lookup-stale}

Cause. Dev builds only. `lookup.columns` of `useComponentLookup` was read after the entity storage changed since the last `locate` that found a row: a component was gained or lost (this includes spawning with components and destroying an entity that has some), or an entity was put to sleep or woken. A component of any type counts, not only the one you look up. The cursor still points at views taken before that change. While a chunk loop is open a queued change does not count; once the loop closes it is applied, and `columns` is stale until the next `locate`. A wasm memory growth with no such change is not detected: call `locate` again after anything that can grow memory. Fix. Call `lookup.locate(index, generation)` again, then read `lookup.columns`. Prod builds do not check.

### CORE:WASM_EXPORT_MISSING {#core-wasm-export-missing}

Cause. `requireExports()` found a declared name the live glue does not export as a function. The message lists those names, for example `Missing WASM exports: physics3d_init, physics3d_step.` Getting the handle does not throw. Fix. Declare only exports of the active variant, or load the variant that provides them.

### CORE:ALLOC_OPS_INVALID {#core-alloc-ops-invalid}

Cause. `measureAllocations(run, opts)` got `opts.ops` that is not a positive integer. The message is `measureAllocations: ops must be a positive integer.` Nothing is measured. Fix. Pass `opts.ops` as an integer of 1 or more.

### CORE:ALLOC_WARMUP_INVALID {#core-alloc-warmup-invalid}

Cause. `measureAllocations(run, opts)` got `opts.warmup` that is not an integer of 0 or more. The message is `measureAllocations: warmup must be a non-negative integer.` Nothing is measured. Fix. Pass `opts.warmup` as an integer of 0 or more.

### CORE:ALLOC_GC_MISSING {#core-alloc-gc-missing}

Cause. `measureAllocations` ran without `globalThis.gc`: Node was not started with `--expose-gc`. The message is `measureAllocations: run via pnpm test:alloc, --expose-gc is missing.` Nothing is measured. Fix. Run the code through `pnpm test:alloc`, or start Node with `--expose-gc`.

### CORE:FRAME_LOOP_SLOTS_MISMATCH {#core-frame-loop-slots-mismatch}

Cause. `measureFrameLoop` spawned the reference scene and `bulkSpawnWithTransforms` returned a different number of slots than the entity count. The message is `bulkSpawnWithTransforms returned <slots> slots, expected <n>.` Nothing is measured. Fix. Build the gwen-core wasm of this variant again, then run the bench once more.

### CORE:FRAME_LOOP_HANDLERS_MISMATCH {#core-frame-loop-handlers-mismatch}

Cause. `measureFrameLoop` advanced the frames and the reference system ran its `onUpdate` or `onRender` handler a different number of times than the frames advanced. The message is `frame handlers ran update=<u> render=<r>, expected <e>.` The usual cause is an `install` that wraps or replaces `handle.advance`, so a frame runs twice. Nothing is measured. Fix. Do not wrap or replace `handle.advance` in `install`: the reference system must run once per frame.

### CORE:ACTOR_SPAWN_PENDING {#core-actor-spawn-pending}

Cause. An actor api was read inside an open chunk loop before its factory ran. An actor spawned in an open chunk loop runs its factory and `onStart` when the outermost loop closes. Until then these readers throw, and the message names the actor: the `api` of a `placeActor` or `useChildren().add` handle, a public method called through `useActor`, `useActor(Def).getAll()` and `[...useActor(Def)]`, and `useActorQuery`. `useActor(Def).get()` returns `undefined` instead. While the outermost loop runs the deferred factories, `getAll()`, the iterator and `useActorQuery` skip an instance whose factory has not returned: a deferred factory or an `onStart` does not throw there, it does not list its own instance or a later sibling. Fix. Read the api after the loop closes. `moveTo()` and `despawn()` of the handle work before. A despawned actor, or one whose deferred factory threw, no longer throws: its api reads `undefined`.

### CORE:ACTOR_POOL_NO_COMPONENT {#core-actor-pool-no-component}

Cause. Dev builds only, a warning on the `pool:<actorName>` logger, not on `engine.errors`. A pool released an actor whose prefab has no component, so the pool cannot mark it dormant. The warning is logged once per pool and per engine, at the first such release. The released entity stays alive and reusable, but queries, hooks and the transform readers still see it. Fix. Give the prefab at least one component. Prod builds do not check.

### CORE:OUTSIDE_ENGINE_CONTEXT {#core-outside-engine-context}

Cause. The call is outside `defineSystem()`, `defineActor()`, `defineScene()`, `plugin setup()`, or `engine.run()`. Fix. Capture the handle synchronously in the factory, then use it as a closure after await.

### CORE:OUTSIDE_ACTOR_CONTEXT {#core-outside-actor-context}

Cause. The call is outside `defineActor()`. Fix. Capture the handle synchronously in the factory, then use it as a closure after await.

`useEntityId`, `useTransform`, `useTransform3D`, `useChildren`, `useComponent` (one-argument form), `onStart`, `onDestroy`, `onRelease`, `onReset`, `onEnable`, and `onDisable` throw this code. So do the physics composables `useDynamicBody`, `useKinematicBody`, `useStaticBody`, `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `useConvexCollider`, `useMeshCollider`, `useHeightfieldCollider`, and `useCompoundCollider`.

### CORE:OUTSIDE_SYSTEM_CONTEXT {#core-outside-system-context}

Cause. The call is outside `defineSystem()`, `defineActor()` or a `defineScene()` factory. Fix. Capture the handle synchronously in the factory, then use it as a closure after await.

`onBeforeUpdate`, `onUpdate`, `onAfterUpdate`, and `onRender` throw this code. They run in a system, an actor or a `defineScene()` factory, and throw in `onEnter`, in a plugin `setup()` and outside a scope.

### CORE:OUTSIDE_SCENE_CONTEXT {#core-outside-scene-context}

Cause. The call is outside `defineScene()`. Fix. Capture the handle synchronously in the factory, then use it as a closure after await.

After an `await` in a helper called from `onEnter`, the helper, or an actor it spawns, has lost the scene, so `useStore` of a scene store throws this code. Write the `await` in `onEnter`, or keep the helper: in the factory, write the async function directly inside `withAsyncContext(...)`. See [async contexts](/advanced/async-context).

### CORE:OUTSIDE_LAYOUT_CONTEXT {#core-outside-layout-context}

Cause. The call is outside `defineLayout()`. Fix. Capture the handle synchronously in the factory, then use it as a closure after await.

`placeActor`, `placeGroup`, and `placePrefab` throw this code.

### CORE:HISTORY_BUFFERS_UNAVAILABLE {#core-history-buffers-unavailable}

Cause. `transform_history_commit` or `transform3d_history_commit` could not allocate its two history buffers on the first commit. Their size grows with `maxEntities`; the size overflowed or the memory reservation failed. The message is `history buffers cannot be allocated`. Nothing is stored. Through a WASM surface the error is a `GwenWasmError`. Fix. Lower `maxEntities`, or free memory before the first frame.

### CORE:OUTSIDE_CLEANUP_CONTEXT {#core-outside-cleanup-context}

Cause. The call is outside `defineActor()`, `plugin setup()`, or `withCleanup()`. Fix. Capture the handle synchronously in the factory, then use it as a closure after await.

### CORE:TRANSFORM_REF_INVALID {#core-transform-ref-invalid}

Cause. The `transform:2d` or `transform:3d` reader rejected a call. `GwenTransformRefError.reason` names the case: `dead-entity` (`track` of an entity that is not alive), `foreign-engine` (`read` of a ref tracked on another engine, or by the other reader), or `engine-stopped` (`track` after the engine stopped). Fix. Track a live entity, read a ref with the reader of the engine that tracked it, and track before `stop()`.

`read` of a released ref, or of a ref whose entity was destroyed, returns false and does not throw. `release` of a ref from another engine does nothing.

### CORE:SCHEMA_DESCRIPTOR_UNKNOWN {#core-schema-descriptor-unknown}

Cause. `computeSchemaLayout` found a numeric field whose `read` or `write` is not an accessor of its type: one of `getInt32`, `getUint32`, `getFloat32`, `getFloat64` for `read`, and its twin `setInt32`, `setUint32`, `setFloat32`, `setFloat64` for `write`. The message names the field and the accessor. It is thrown when the layout is computed, before any value is written. Fix. Put a `Types.*` descriptor in the schema as it is. A descriptor built from untyped data (JSON, a file) must copy a `Types` entry, not invent `read` or `write`.

- `CORE:ACTOR_PLUGIN_NOT_READY` {#core-actor-plugin-not-ready}
- `CORE:ACTOR_NO_LIVE_INSTANCE` {#core-actor-no-live-instance}
- `CORE:ACTOR_CIRCULAR_OWNERSHIP` {#core-actor-circular-ownership}
- `CORE:INVALID_CHUNK_SIZE` {#core-invalid-chunk-size}
- `CORE:INVALID_ENTITY_ID` {#core-invalid-entity-id}
- `CORE:LAYOUT_DISPOSE_FAILED` {#core-layout-dispose-failed}
- `CORE:LAYOUT_HANDLE_NOT_SPAWNED` {#core-layout-handle-not-spawned}
- `CORE:LAYOUT_LOAD_FAILED` {#core-layout-load-failed}
- `CORE:ACTOR_POOL_EXHAUSTED` {#core-actor-pool-exhausted}
- `CORE:INVALID_COMPONENT_SCHEMA` {#core-invalid-component-schema}
- `CORE:DEFINITION_INCOMPLETE` {#core-definition-incomplete} `defineSystem(name)`, `defineComponent(name)`, `defineActor(name, prefab)` or `defineActor(prefab)` was called without its setup function or factory. The error is thrown when the system is set up, or at the `defineComponent` and `defineActor` call. It is also thrown when `defineActor` gets its arguments in the wrong order, or a function as third argument.
- `CORE:INVALID_COMPONENT_TYPE` {#core-invalid-component-type}
- `CORE:SCENE_PRELOAD_FAILED` {#core-scene-preload-failed} — a `scene:preload` handler rejection throws `GwenScenePreloadError`: `cause` is the first rejection, the transition is cancelled, and progress `1` is not emitted.
- `CORE:FRAME_LOOP_ERROR` {#core-frame-loop-error}
- `CORE:PLUGIN_SETUP_ERROR` {#core-plugin-setup-error}
- `CORE:PLUGIN_RUNTIME_ERROR` {#core-plugin-runtime-error}
- `CORE:WASM_LOAD_ERROR` {#core-wasm-load-error} `initWasm` maps `WebAssembly.LinkError` and `WebAssembly.CompileError` from `glue.initSync` to this code (`packages/core/src/engine/wasm-instance-provider.ts:69`). The `cause` is that error. The message is that error's text, written as a sentence (`packages/core/src/engine/wasm-instance-provider.ts:70`).
- `CORE:WASM_TIMEOUT` {#core-wasm-timeout}
- `CORE:WASM_PANIC` {#core-wasm-panic}
- `CORE:QUERY_CAPACITY_EXCEEDED` {#core-query-capacity-exceeded}
- `CORE:ENTITY_LIMIT_REACHED` {#core-entity-limit-reached}
- `CORE:COMPONENT_TYPE_LIMIT_REACHED` {#core-component-type-limit-reached} — registering one more component type throws `GwenComponentLimitError`.
- `CORE:COMPONENT_TYPE_IN_USE` {#core-component-type-in-use} — component type {type_id} still has rows
- `CORE:INVALID_PARENT` {#core-invalid-parent}
- `CORE:INVALID_MAX_ENTITIES` {#core-invalid-max-entities}
- `CORE:BUFFER_LENGTH_MISMATCH` {#core-buffer-length-mismatch}
- `CORE:WASM_MODULE_REGION_TOO_SMALL` {#core-wasm-module-region-too-small}
- `CORE:WASM_MODULE_REGION_INVALID` {#core-wasm-module-region-invalid}
- `CORE:INVALID_SHARED_BUFFER` {#core-invalid-shared-buffer}
- `CORE:ENTITY_NOT_ALIVE` {#core-entity-not-alive} — `add_entity_transform` or `transform3d_add` got an index with no live entity. No node is stored.
- `CORE:COMPONENT_WRITE_REJECTED` {#core-component-write-rejected}
- `CORE:UNCAUGHT_ERROR` {#core-uncaught-error}
- `CORE:UNHANDLED_REJECTION` {#core-unhandled-rejection}
- `CORE:ERROR_HANDLER_FAILED` {#core-error-handler-failed}
- `CORE:MEMORY_VIEW_INVALID` {#core-memory-view-invalid}
- `CORE:MEMORY_VIEW_DETACHED` {#core-memory-view-detached} Cause. Dev builds only. WASM memory grew while a view still held an array built on the old buffer, so that array is empty. Fix. Read `view.array` again at each use and do not keep the array. A plugin that reads `.array` again at each use and gives the array to nobody declares it with `rereadsArray: true` on the view descriptor, set under `__GWEN_DEV__`; leave the field out if one of the two is not true.
- `CORE:WASM_NOT_INITIALIZED` {#core-wasm-not-initialized}
- `CORE:WASM_VARIANT_MISMATCH` {#core-wasm-variant-mismatch}
- `CORE:SHARED_BUFFER_ALLOC_FAILED` {#core-shared-buffer-alloc-failed}
- `CORE:SHARED_MEMORY_INVALID_SIZE` {#core-shared-memory-invalid-size}
- `CORE:SHARED_MEMORY_EXHAUSTED` {#core-shared-memory-exhausted}
- `CORE:SHARED_MEMORY_SENTINEL_OVERWRITE` {#core-shared-memory-sentinel-overwrite}
- `CORE:WASM_MODULE_ABI_MISMATCH` {#core-wasm-module-abi-mismatch}
- `CORE:ADVANCE_REENTRANT` {#core-advance-reentrant}
- `CORE:INVALID_STATE_TRANSITION` {#core-invalid-state-transition}
- `CORE:WASM_MODULE_NO_MEMORY` {#core-wasm-module-no-memory}
- `CORE:WASM_REGION_NOT_FOUND` {#core-wasm-region-not-found}
- `CORE:WASM_CHANNEL_NOT_FOUND` {#core-wasm-channel-not-found}
- `CORE:WASM_MODULE_NOT_FOUND` {#core-wasm-module-not-found}
- `CORE:COMPONENT_LAYOUT_INVALID` {#core-component-layout-invalid}
- `CORE:ARCHETYPE_LIMIT_REACHED` {#core-archetype-limit-reached}
- `CORE:QUERY_INVALID` {#core-query-invalid}
- `CORE:QUERY_PER_ENTITY_PATH` {#core-query-per-entity-path}
- `CORE:STORAGE_INCONSISTENT` {#core-storage-inconsistent}
- `CORE:INVALID_CONFIG` {#core-invalid-config}
- `CORE:PLUGIN_NOT_FOUND` {#core-plugin-not-found}
- `CORE:PLUGIN_DEPENDENCY_MISSING` {#core-plugin-dependency-missing} `engine.use` rejected because a required plugin or service is not installed.
- `CORE:PLUGIN_INVALID_SHAPE` {#core-plugin-invalid-shape} `engine.use` rejected a plugin that declares a lifecycle key the engine never calls, an invalid `extensionApi` (`major` an integer >= 1, `minor` an integer >= 0), or an invalid `requires.plugins` entry (no string name, invalid `extensionApi`, or the same name twice). `keys` names the field.
- `CORE:PLUGIN_IN_USE` {#core-plugin-in-use} `engine.unuse` rejected because an installed plugin still requires this plugin or one of its services.
- `CORE:PLUGIN_EXTENSION_API_MISMATCH` {#core-plugin-extension-api-mismatch} `engine.use` rejected an extension because an installed base has a different extension API major, a lower minor, or none. `mismatches` lists each base. `setup` was not called and nothing reached `engine.errors`.
- `CORE:PLUGIN_OPTIONS_INVALID` {#core-plugin-options-invalid} `engine.use` rejected a plugin whose `validateOptions()` returned issues. `setup` was not called and nothing reached `engine.errors`. The message lists one line per issue.
- `CORE:PLUGIN_PROVIDE_DUPLICATE` {#core-plugin-provide-duplicate} `engine.use` rejected a plugin that declares a key in `provides` that an installed plugin, a plugin still installing, or the engine already holds. `owner` is that plugin's name, or `<engine>`.
- `CORE:PLUGIN_PROVIDE_UNDECLARED` {#core-plugin-provide-undeclared} `provide` on the setup engine received a key the plugin did not declare in `provides`. It throws from the setup engine, so `setup` fails through the normal path.
- `CORE:PLUGIN_PROVIDE_MISSING` {#core-plugin-provide-missing} `setup` resolved without providing every key the plugin declared in `provides`. The plugin is removed and `teardown` runs. No `CORE:PLUGIN_SETUP_ERROR` is emitted.
- `CORE:TWEEN_POOL_EXHAUSTED` {#core-tween-pool-exhausted} Thrown by `TweenPool.claim`, and by `useSequence` when a wait step cannot claim a slot because the `'drop'` pool is exhausted.
- `CORE:WASM_GLUE_MISMATCH` {#core-wasm-glue-mismatch} `checkGwenModule` rejects a compiled module that does not match its glue. `init` calls the check before it acquires an instance (#263).

  | `reason`      | Meaning                                                           | `expected`                   | `actual`                                                                           |
  | ------------- | ----------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------- |
  | `build`       | Build ids differ, or `gwen.build` is absent or repeated.          | Glue `buildId`.              | Section text, `<no gwen.build section>`, or `<n gwen.build sections>`.             |
  | `fingerprint` | Fingerprints differ. A missing or repeated section is `CORE:WASM_ABI_MISMATCH`. | Glue fingerprint.            | Section text.                                                                      |
  | `exports`     | A glue `rawExports` name is not a module export.                  | Missing names joined by `,`. | `<absent>`                                                                         |
  | `imports`     | The module imports a name the contract does not list.             | `<not in contract>`          | Those names joined by `,`.                                                         |

- `CORE:WASM_ABI_MISMATCH` {#core-wasm-abi-mismatch} Thrown by `init` when the core binary's `gwen.fingerprint` has no single `abi` number, or a number other than the one this package expects. `expected` is that number. `actual` is the number, or `null`. The check runs before the glue comparison and before any instance (#712).
- `CORE:ENGINE_DISPOSED` {#core-engine-disposed} Thrown by `createEngineLocal().get()` when it would create a value after `engine.stop()` began disposing, and by `WasmBridgeImpl` after `engine.stop()`.
- `CORE:WASM_CAPACITY_EXHAUSTED` {#core-wasm-capacity-exhausted} Thrown by `initWasm`, from the instance providers (`packages/core/src/engine/wasm-instance-provider.ts:57`), when `glue.initSync` throws a `RangeError` or a value that is not an `Error` (`packages/core/src/engine/wasm-instance-provider.ts:58`). The message is `Cannot create another WASM instance (mode "${mode}", ${live} live).` (`packages/core/src/engine/wasm-instance-provider.ts:61`). `cause` is the thrown value (`packages/core/src/engine/wasm-instance-provider.ts:64`). In development, `hint` is `Use wasmInstance: "shared", fewer engines per process, or worker threads.` (`packages/core/src/engine/wasm-instance-provider.ts:65`). The fallbacks are `wasmInstance: "shared"`, fewer engines per process, or worker threads. `mode` can be `"auto"` only when the pool instance itself cannot be created (`packages/core/src/engine/wasm-instance-provider.ts:185`); otherwise `auto` joins the pool.
- `CORE:INVALID_ENGINE` {#core-invalid-engine} Thrown by `createEngineLocal().get()` when the argument is not an engine.
- `CORE:ENGINE_LOCAL_REENTRANT` {#core-engine-local-reentrant} Thrown by `createEngineLocal().get()` when `init` reads the same local for the engine it is building.

### CORE:SCENE_UNKNOWN {#core-scene-unknown}

Cause. A navigation named a scene that is not registered. Fix. Check the name passed to `push`, `replace` or `redirect`. The message lists the registered scenes.

### CORE:SCENE_REPLACE_OVERLAY {#core-scene-replace-overlay}

Cause. `replace` (or a guard redirect) targeted a scene declared with `overlay`. Fix. Open an overlay with `push`. Use `replace` for normal scenes only.

### CORE:SCENE_NAV_AWAIT_IN_HANDLER {#core-scene-nav-await-in-handler}

Cause. A navigation asked inside `onEnter` or `onExit` was awaited there. It runs after that handler ends, so the await would never end. Fix. Call `push` / `replace` / `back` without `await` inside `onEnter` and `onExit`.

### CORE:SCENE_KEEPALIVE_OVERLAY {#core-scene-keepalive-overlay}

Cause. A scene sets both `keepAlive` and `overlay`. Fix. Remove one. An overlay is closed, never kept.

### CORE:SCENE_GUARD_LOOP {#core-scene-guard-loop}

Cause. `canEnter` guards redirected more than 8 times in one navigation. Fix. Break the redirect cycle: one of the guards must return `true` or `deny()`.

### CORE:SCENE_SPAWN_IN_FACTORY {#core-scene-spawn-in-factory}

Cause. `spawn()` or `spawnOnce()` of a `useActor()` handle, `acquire()` of a pool, `load()` of a layout, or a `useLayout()` that loads at once, was called while a scene factory ran. The actors of a scene are installed after its factory ran. The message names the scene. Fix. Create from `onEnter`. `useActorPool()` and `useLayout(layout, { lazy: true })` may be called in the factory: they only return a handle. A system or an `onUpdate` hook may create once the scene has started.

### CORE:PREFAB_SET_UNKNOWN_COMPONENT {#core-prefab-set-unknown-component}

Cause. `set(Component, patch)` or `set.row(Component)` inside a prefab `init` got a component the prefab does not hold. The types refuse it; untyped JavaScript or a cast reaches the check. At a spawn, the message names the component and the components the prefab holds, and nothing is created. In a pool reuse, `init` wrote a component the slot no longer has, because a previous life removed it: the message names the first one in prefab order, nothing is written and the slot is kept. The message names a named prefab and the spawning actor. Fix. Add the component to the prefab list, or write it in the actor factory. In a pool, do not remove prefab components from a pooled actor, or write this component in `onReset` after adding it back.

### CORE:PREFAB_INIT_ASYNC {#core-prefab-init-async}

Cause. A prefab `init` returned a promise, or its `set` was called after `init` returned. `init` runs before the entity exists and must be synchronous. Nothing is created for the promise case. The message names a named prefab and the spawning actor. Fix. Move the asynchronous work to `onStart`, and write the result through `useComponent`.

### CORE:SPAWN_POSE_3D_UNAVAILABLE {#core-spawn-pose-3d-unavailable}

Cause. A prefab `init` called `set.at3d(x, y, z)` on a `physics2d` engine, which has no 3D transform. `init` throws: nothing it set is written. The message names a named prefab and the spawning actor. Fix. Use `set.at(x, y, rotation)` on a 2D engine.

### CORE:ACTOR_SPAWN_AFTER_SCOPE_END {#core-actor-spawn-after-scope-end}

Cause. `spawn()` / `spawnOnce()` of a `useActor()` handle, `acquire()` of a pool, `spawn()` of a `usePrefab()` handle, `useChildren().add()` or `load()` of a layout was called after the scope that made the handle (or every scope that asked for the pool) was disposed (`reason` `"disposed"`), or while it is asleep under another scene (`reason` `"asleep"`). The message names the scope. For a pool, the refusal comes only when no scope that asked for it is live: one awake owner is enough. `init` does not run; nothing is created. Fix. Create from `onEnter`, a system or an actor of that scope, or stop the timer in `onExit`. A new entry of the scene builds a new handle.

### CORE:ACTOR_NAME_DUPLICATE {#core-actor-name-duplicate}

Cause. `engine.use()`, a scene or a zone installed an actor whose name another `defineActor` already holds on this engine. The new definition is not installed. In dev, a `spawn()` of another file's definition that nothing installed is refused too. The same definition used again is not a second actor. A function that calls `defineActor` (a scene factory, a helper) makes a new definition at each call. In dev, two files that define the name are refused, unless the file of the running definition no longer defines it or nothing imports it any more: that is a move, and the new code runs. Dev may not refuse until the page reloads: after a save, a second definition from the same file, or from a package built without its files, can pass as the saved code. Release always refuses. Fix. A value is shared by import, a name by prefix: import the one definition where you need that actor, or rename the other one, for example with a prefix such as `platformer:`. Call `defineActor` once, at module scope. If you are moving the actor, save the old file too.

### CORE:FEATURE_DISABLED {#core-feature-disabled}

Cause. A feature was used while its build flag is off. Fix. Set `features.<feature> = true` in gwen.config.ts.

### CORE:ZONE_OPTIONS {#core-zone-options}

Cause. `defineZone` received a name that is not a non-empty string, an `area` that is missing or holds a non-finite number or a negative size, or a `setup` that is not a function. The message names the zone and the wrong field. A size of 0 and a name already used by another zone are accepted. `useZones` received a `loadDistance` below 0, an `unloadDistance` below `loadDistance`, a `maxLoading` below 1, or a zone listed twice. The message gives the values received or the zone name. Fix. Pass a non-empty string name, an `area` of finite `x`, `y` and sizes of 0 or more, and a `setup` function. For `useZones`, pass a `loadDistance` of 0 or more, an `unloadDistance` of at least `loadDistance`, a `maxLoading` of 1 or more, and list each zone once.

### CORE:ZONE_UNKNOWN {#core-zone-unknown}

Cause. A streamer call named a zone that is not in its zone list. The message lists the known zones. Fix. Check the zone name passed to the call, and add the zone to the list of the streamer.

### CORE:ZONE_LOAD_FAILED {#core-zone-load-failed}

Cause. The `load` of a zone rejected or threw, its `setup` threw, or a layout made in `setup` failed to load. The error goes to the error bus with the source `zone:<name>`. The zone is `failed` and builds nothing. It is retried when the focus has left `unloadDistance` and comes back. Fix. Read the cause in the message and fix the `load` or the `setup` of that zone.

### CORE:ZONE_UNLOAD_FAILED {#core-zone-unload-failed}

Cause. A cleanup of a zone threw while the zone unloaded. The error goes to the error bus with the source `zone:<name>`. The other cleanups still run. Fix. Read the cause in the message and fix the `onUnload` handler or the cleanup that threw.

### CORE:ZONE_UNLOADED {#core-zone-unloaded}

Cause. A `pin()` waiter was rejected because the zone unloaded before it became active. Fix. Pin the zone again, or wait for the zone to be wanted before you call `pin()`.

### CORE:ZONE_HOOK_FAILED {#core-zone-hook-failed}

Cause. A `zone:status` listener rejected. The error goes to the error bus with the source `zone:<name>`. The zone is not affected. Fix. Read the cause in the message and fix the `zone:status` listener.
<!-- errors-table:end CORE -->

## @gwenjs/kit

<!-- errors-table:start KIT | node scripts/errors-table.mjs --write -->
- `KIT:MODULE_INVALID` {#kit-module-invalid} Thrown by `defineGwenModule()` when `meta`, `meta.name`, `meta.configKey`, `meta.version`, `defaults`, `setup`, or `validate` is invalid. `fields` lists every failing path. The message names those fields.
- `KIT:SOURCE_TRANSFORM_INVALID` {#kit-source-transform-invalid} Thrown by `kit.addSourceTransform` when `run` is not a function, when `name` is not `<namespace>:<transform>` in lower case, or when the namespace is `gwen`. The message is `Source transform "<name>" is invalid: <reason>.` (`packages/app/src/app.ts`).
- `KIT:SOURCE_TRANSFORM_DUPLICATE` {#kit-source-transform-duplicate} Thrown by `kit.addSourceTransform` when that name was already registered. The message names the first module: `Source transform "<name>" is already registered by module "<first>".` (`packages/app/src/app.ts`).
- `KIT:VITE_PLUGIN_INVALID` {#kit-vite-plugin-invalid} Thrown by `kit.addVitePlugin` when the value is not an object with a non-empty string `name`: a list, a promise, `false`, or a plugin with no name. The message is `kit.addVitePlugin() takes one Vite plugin, an object with a name. It received <value>. Call it once for each plugin, or use kit.extendViteConfig(() => ({ plugins: [...] })).` (`packages/app/src/kit-validators.ts`).
- `KIT:FEATURE_DISABLED_INVALID` {#kit-feature-disabled-invalid} Thrown by `featureDisabled(namespace, feature, what)` when `namespace` is not a key of `GWEN_ERROR_NAMESPACES` (an inherited name such as `toString` or `__proto__` does not count), or when `namespace`, `feature` or `what` is an empty string. The message names the argument and the value received. The helper builds `<NAMESPACE>:FEATURE_DISABLED` only for a namespace the table holds.
<!-- errors-table:end KIT -->

<!-- errors-table:start SCHEMA | node scripts/errors-table.mjs --write -->
<!-- errors-table:end SCHEMA -->

## @gwenjs/app

<!-- errors-table:start APP | node scripts/errors-table.mjs --write -->
### APP:MODULE_SETUP_FAILED {#app-module-setup-failed}

Cause. A module `setup()` threw. The `cause` is that throw. Fix. Read the cause message and fix the module setup.

### APP:MODULE_LOAD_FAILED {#app-module-load-failed}

Cause. The module package or file could not be imported, the import fails module validation (the `cause` is `KIT:MODULE_INVALID` and names the fields). A package with no `./module` export is `APP:MODULE_ENTRY_MISSING`. Fix. Check the name and that the package is installed. In development a missing package says to run `gwen add <name>`.

### APP:MODULE_ENTRY_MISSING {#app-module-entry-missing}

Cause. A module package declares no `./module` export. The message names the package. Fix. Export `./module` (`defineGwenModule`), or remove the package from `modules`.

### APP:PLUGIN_NOT_DECLARATIVE {#app-plugin-not-declarative}

Cause. `kit.addPlugin()`, or `resolveGwenConfig` for an entry of `plugins` or `logger.providers` in `gwen.config.ts` (message path `plugins.0`), received something that is not a `PluginDeclaration { src, export?, name?, options?, optionsFrom?, requires?, provides?, devOnly? }` (an instance, a function, or an object without a string `src`), or `name` is not a non-empty string, or the `options` are not JSON-serializable (message `Plugin declaration "<src>" has options that are not JSON-serializable.`), or `options` and `optionsFrom` are both set (message `Plugin declaration "<src>" has both options and optionsFrom.`), or `optionsFrom` is not a non-empty string or a plain map of non-empty strings (message `Plugin declaration "<src>" has an optionsFrom that is not a non-empty string or a map of non-empty strings.`), or `requires` or `provides` has the wrong shape (`requires` is a record of `plugins`, `services` and `optional` lists; a `plugins` entry is a string or `{ name, extensionApi: { major, minor } }` with `major` an integer from 1 and `minor` an integer from 0; `provides` is a list of strings). A failure of `kit.addPlugin()` is wrapped in `APP:MODULE_SETUP_FAILED`, whose `cause` is this error. A failure of the config is thrown as it is, not wrapped. Fix. Declare the package and its export, `kit.addPlugin({ src: "<pkg>", export: "<Factory>", options })`, and pass JSON data only.

### APP:PLUGIN_REQUIREMENT_MISSING {#app-plugin-requirement-missing}

Cause. A declaration lists a `requires.plugins` name that no bootstrap plugin, config plugin, earlier declaration (by its `name`) or framework provider installs. A `devOnly` declaration does not install that name for a declaration without `devOnly`. The message is `Module "<module>" requires plugin "<name>", which no module or config plugin installs.` A declaration without `name` installs nothing for this check. The build does not load plugin code and does not check the extension API: `engine.use()` does that at runtime. Fix. Add the module of the base plugin before the extension module in `modules`, and give its declaration a `name` equal to the plugin name.

### APP:PLUGIN_REQUIREMENT_ORDER {#app-plugin-requirement-order}

Cause. A declaration requires a provider that a later declaration registers. The message is `Module "<consumer>" requires "<name>", which module "<provider>" declares later.` The build inserts a framework provider itself, and keeps one the author declared earlier. It never reorders the author's modules. Fix. Move the provider module before the consumer in `modules`, or, when it is a framework provider such as `camera-core`, remove it: the build inserts it. A base plugin that is not a framework provider can only be moved.

### APP:SERVICE_PROVIDER_MISSING {#app-service-provider-missing}

Cause. A declaration lists a hard `requires.services` key that no module, config plugin, bootstrap plugin, engine key or framework provider provides. A dev engine key counts only for a `devOnly` declaration, and a `devOnly` provider does not satisfy a declaration without `devOnly`. The message is `Module "<module>" requires service "<key>", which no module, config plugin or framework provider installs.` Fix. Add the module that provides the key (its declaration carries `provides`), or move the key to `requires.optional` if the plugin works without it.

### APP:CONFIG_LOAD_FAILED {#app-config-load-failed}

Cause. No `gwen.config.ts` (or `.js` / `.mjs` / `.cjs`) was found, the file has no default export, or the file threw while loading. Fix. Add the config file, add `export default defineConfig({...})`, or fix the syntax error named in the message. When the file threw, the message holds that error and `cause` is it, unless Node could not read the file for another reason: `cause` is then the error of Node.

### APP:CONFIG_INVALID {#app-config-invalid}

Cause. A field does not match the expected shape. `resolveGwenConfig` reports an engine field, a non-object `engine` or `logger`, a tuple module entry, and a variant shape. `resolveGwenConfig` also reports a value that is not JSON in a key the browser reads: an instance or a function in `plugins.0` or `logger.providers.0`, a class instance in `viewports`, and `screen.sizeProvider`. `GwenApp.setupModules` reports an unknown top-level key, a module section that is not an object, a `validate` issue, and a value that is not JSON-serializable, including a cycle or `undefined` in an array. The message names the path, the expected shape, and the received value. An empty config path renders `Invalid gwen.config:` with no parentheses. Fix. Use a value the message names.

### APP:CONFIG_CONFLICT {#app-config-conflict}

Cause. In `GwenApp.setupModules`, two modules declare different core builds in `meta.coreBuild.id`, an explicit `engine.variant` differs from the declared core build, two modules share one `configKey`, a `configKey` is reserved, or two modules, neither above the other, give two values for one option of a module they bring or change one of its slots in two ways. The message names both sides. Fix. Load modules that declare the same core build, or remove the module that declares another one. Set `engine.variant` to the declared core build, or remove it. Keep one owner per `configKey`. For two values or two changes, write the line the message gives.

### APP:PACKAGE_ISSUES {#app-package-issues}

Cause. A kit misses a peer or gets it wrong: a plugin the game does not list or did not install, a version out of the range of the kit, or two copies. An optional slot that is on counts too: its `package` is absent or unlisted, or is an optional peer out of range or in two copies. `GwenPackageError.packages` holds these issues, and the message has one line for each. `GwenApp.setupModules` throws it before any `setup`. `loadRawGwenConfig` throws it when the config does not load because such a package is absent; `cause` is then the error of Node. Fix. Run the command of the line, or change the version it names, or, for an optional slot, write the line that turns it off. An absent optional peer is no error when no slot that is on needs it. A version out of range is no error when the game named that copy (a path, a URL, a dist-tag or an override): `GwenApp.packageIssues` lists it. The kits are those the game lists with `gwen.type: "kit"` and the modules that bring modules. A kit is found by its `meta.name`, beside the module that brings it, then from the game: a kit the game does not list is checked only when `meta.name` is its npm name.
<!-- errors-table:end APP -->

## @gwenjs/vite

<!-- errors-table:start VITE | node scripts/errors-table.mjs --write -->
### VITE:SCENE_NAME_UNRESOLVED {#vite-scene-name-unresolved}

Cause. `scanScenes` (`packages/vite/src/scanners/index.ts:139`) read a file under `src/scenes/` whose scene name is not a string literal. The message is `Scene file "${rel}" has no literal scene name.` (`packages/vite/src/scanners/index.ts:158`). A file whose name starts with `_` or `.` is skipped (`packages/vite/src/scanners/index.ts:147`). Fix. Call `defineScene` with a string literal, or prefix a helper file with `_`.

### VITE:SCENE_NAME_DUPLICATE {#vite-scene-name-duplicate}

Cause. Two scene files declare the same literal name. The message is `Scene name "${sceneName}" is declared in "${previous}" and "${rel}".` (`packages/vite/src/scanners/index.ts:173`). Fix. Give each file its own string literal.

### VITE:MAIN_SCENE_UNKNOWN {#vite-main-scene-unknown}

Cause. `resolveMainScene` (`packages/vite/src/scanners/index.ts:203`) received a `mainScene` that is not a discovered name. The message lists those names (`packages/vite/src/scanners/index.ts:212`). With no `mainScene`, the first discovered scene is used (`packages/vite/src/scanners/index.ts:224`). Fix. Set `mainScene` to a name discovered under `src/scenes/`.

### VITE:TRANSFORM_PARSE_FAILED {#vite-transform-parse-failed}

Cause. `parseModule` could not parse the module. The message starts with the id, the 1-based line, and the 1-based column. `loc.column` is 0-based, which is what Vite reads. The scanners of `@gwenjs/vite/scanners` throw it for a file they cannot parse (`packages/vite/src/scanners/read.ts:45`). For a file they cannot read, the message is `<file> could not be read.` and `cause` is the Node error (`packages/vite/src/scanners/read.ts:39`). Fix. Fix the syntax error; the GWEN build never skips a module it cannot parse.

### VITE:TRANSFORM_EDIT_CONFLICT {#vite-transform-edit-conflict}

Cause. Two units edit overlapping ranges in one module. The message names both units and the ranges. An insert exactly at the start or end of another edit is not an overlap. Two inserts at one offset stay in registry order. Fix. Move one edit so the ranges no longer overlap.

### VITE:TRANSFORM_UNSUPPORTED {#vite-transform-unsupported}

Cause. Thrown from these sites. `register()` and `registerKit()` were called after `gwen:transform-pipeline`'s `buildStart`. `register()` and `registerKit()` were called with a different unit under a taken name. The message is `register() was called with a different unit named …`. `useActor(Y)` inside an actor factory, when `Y` is not a module-scope binding or when `Y` is a `const`, `let`, `var`, or `class` declared after that actor. A kit source transform raised, warned, or threw a code whose prefix is reserved for the framework, or whose text is not `NAMESPACE:REASON`. `emitAsset` during serve. The message is `emitAsset is only available in a build.` (`packages/vite/src/pipeline/kit-transform.ts:266`). Fix. `register()` and `registerKit()` are accepted until `buildStart`, for example from any plugin's `configResolved`. Register one unit object per name. Declare `Y` at module scope, before the actor, or pass it through the factory arguments. Use a code such as `TINT:UNKNOWN_COLOR` from a kit transform. `emitAsset` is build-only; skip it when serving.

### VITE:TRANSFORM_UNIT_FAILED {#vite-transform-unit-failed}

Cause. A pipeline unit threw a value that was not raised with `ctx.raise`. The message is `Transform "<name>" failed on <id>.` (`packages/vite/src/pipeline/kit-transform.ts`). `cause` is the thrown value. The wrap covers built-in units and kit transforms. A `check` of `constantCalls` that returns a promise gives this code too, with its own message: ``<rule>: `check` returned a promise, it must be synchronous.`` Fix. Raise a `GwenError` from the unit, or fix the throw.

### VITE:WASM_MODULE_DUPLICATE {#vite-wasm-module-duplicate}

Cause. `gwen:wasm-modules-dts` throws this when two `loadWasmModule` calls give one name two different types. The message is `loadWasmModule name "<name>" is declared with two types (<file>:<line>, <file>:<line>).` with paths relative to the project root (`packages/vite/src/plugins/wasm-modules-dts.ts`). The error is raised before any write, so the previous `wasm-modules.d.ts` stays. The `Fix:` line is present only when `NODE_ENV` is not `production`. Fix. Give each name one type, or rename one of the modules.

### VITE:VARIANT_REQUIRED {#vite-variant-required}

Cause. `gwen:variant-guard` raises this for a module under the project root that value-imports a package, or a subpath of one, whose `./module` entry declares a core build in `meta.coreBuild.id` (`packages/vite/src/transforms/package-build.ts#createPackageBuildLookup`). The resolved build is not the declared one, or the package is not in `modules` and brought by no module (`packages/vite/src/transforms/variant-guard.ts:173-205`). A value import is `import`, `export ... from`, `export * from`, `import("literal")` with a string or a template without substitution, and `import x = require("literal")` (`packages/vite/src/transforms/variant-guard.ts:79-106`). `import type`, `export type` and a list made only of `type` specifiers are allowed. `import "pkg"` and `import {} from "pkg"` are value imports (`packages/vite/src/transforms/variant-guard.ts:52-56`). Never checked: a package that is absent, has no `./module` entry, declares no build or declares `light`, and a specifier that is not a bare package name (`packages/vite/src/transforms/package-build.ts:40-146`). `require()` calls, `import(name)` with a computed source and modules outside the project root are not checked (`packages/vite/src/transforms/variant-guard.ts:168-171`). The message names the importer, the package, the variant and the module to declare; for a package not in `modules`, it also gives the import and the `modules` entry. The unit runs in `vite dev` and `vite build`. `gwen()` registers it once the config is resolved (`packages/vite/src/index.ts:237`). `gwenVitePlugin()` has no resolved config and does not (`packages/vite/tests/transform-pipeline/variant-guard.test.ts:284`). The `Fix:` line is present only when `NODE_ENV` is not `production` (`packages/vite/src/pipeline/dev-hint.ts:7`). Fix. Add the package, or a kit that brings it, to `modules` in `gwen.config.ts`, or remove the import. Use `import type` when only a type is needed.

### VITE:MODULE_NOT_LISTED {#vite-module-not-listed}

Cause. `gwen:variant-guard` raises this for a module under the project root that value-imports a package, or a subpath of one, that exports `./module` and that nothing installs (`packages/vite/src/transforms/unlisted-module.ts#createUnlistedCheck`). The package is found as Node finds it, from the root up. Installed is one of: a module of the game, listed or brought, by its package name or its `meta.name`; the package of the `src` of a plugin declaration, from `plugins` of the config, from `logger.providers` or from `addPlugin` of a module; a package that a plugin file of the local plugins folder (`localPluginsDir`) imports by value; `@gwenjs/app` and its `dependencies`. While one of those plugin files does not parse, nothing is refused: that file raises its own error. A package with `"gwen": { "moduleOptional": true }` passes when each of its required peers with a module is installed. A `./module` with no default `meta.name` is no module. Never refused: a type-only import, a file outside the root or in `node_modules`, `gwen.config.ts`, a file named `.test.` or `.spec.`, and anything under Vitest. The folder of the importing file does not matter. The message names the file, the package and the lines to add. It offers `plugins` for a package that is not a kit (`"gwen": { "type": "kit" }`). For an optional package, it names each missing peer with its lines, and also the lines of a kit. When an optional slot of the package is `off`, the message adds the module that brings it and who turns it off: the write of the game, which you can remove, or a module above. Fix. Add `import x from "<package>/module"` and `modules: [x()]` to `gwen.config.ts` for each package the message names, or `plugins: [{ src: "<package>", export: "<its plugin>" }]` for a plugin alone, with the name the package exports, or remove the import. Use `import type` when only a type is needed.

### VITE:HOT_PATH_LOOKUP {#vite-hot-path-lookup}

Cause. `gwen:hot-path-warn` logs this build warning, never an error, when `useQuery`, `useService` or `useWasmModule` is called inside the function given to `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` or `onRender`. That function runs every frame, so the lookup does too. The unit logs once per call site and never edits the source (`packages/vite/src/transforms/hot-path-warn.ts:94`). The message names the resolved GWEN function, not a local alias. The `Fix:` line is present only when `NODE_ENV` is not `production` (`packages/vite/src/pipeline/dev-hint.ts:7`). Fix. Call the lookup once in the `defineSystem` or `defineActor` setup and use the captured value inside the callback. For a service that may be absent or swapped, keep `optionalService(engine, key)` from the setup and read `.current` inside the callback. Put `// @gwen-no-optimize` above the statement, the frame call (`onUpdate(...)`) or the first statement of the module to silence the warning on purpose.

### VITE:CHUNK_LOOP_NOT_HOISTED {#vite-chunk-loop-not-hoisted}

Cause. `gwen:hoist-chunk-columns` logs this dev warning, never an error, for a row loop that it leaves as written and that reads `chunk.get(Def)` on each row outside a call. Every other loop is silent. The message names the line and the source of the construct at fault, the reason and the change to make. It is logged when `NODE_ENV` is not `production`, once per loop: a later transform of the module repeats it only when the loop, that construct or the reason changes. It needs `optimizer` on. Fix. Make the change named on the `Fix:` line, or put `// @gwen-no-optimize` above the row loop to keep it as written.

### VITE:HMR_NO_BOUNDARY {#vite-hmr-no-boundary}

Cause. The page reloads because the update cannot be applied in place. `recordNoBoundary` stores this code when Vite sends `vite:beforeFullReload` and the reload key is empty (`packages/vite/src/hmr/runtime.ts:148`). `applyHotUpdate` stores it when an export was removed or renamed (`packages/vite/src/hmr/runtime.ts:262`) or changed kind (`packages/vite/src/hmr/runtime.ts:289`, `packages/vite/src/hmr/runtime.ts:298`). It also stores it when the written name of an exported actor, system or zone changed in a save its file accepts: no swap carries one name to another. It also stores it when the counter name (`actor-<n>`) of an exported actor differs after the save: such an actor has no written name, and the reason says what to write. Fix. Export GWEN definitions from the module so it can accept the update, or keep the exported names and the actor, system and zone names. A folder with `hmr: false` reloads on purpose.

### VITE:HMR_FILE_LIST_CHANGED {#vite-hmr-file-list-changed}

Cause. `watchFileList` sends this code when a file is added to or removed from a discovered folder (`packages/vite/src/hmr/server.ts:135`). `file` is the root-relative path. The reason is `<file> was added` or `<file> was removed`. An edit of a file already in the folder is left to Vite. The runtime can still render the payload (`packages/vite/src/hmr/runtime.ts:92`). Fix. Let the page reload so the new file list is loaded.

### VITE:HMR_SCENE_SET_CHANGED {#vite-hmr-scene-set-changed}

Cause. The scenes watcher in `gwen()` sends this code when the scene names, the main scene, or the imports and registrations of the scenes module differ from the baseline taken in `buildStart` (`packages/vite/src/index.ts:362`, `packages/vite/src/index.ts:461`). `file` is the root-relative path of the changed scene file. The reason is `the scene set changed: added "x", removed "y"` `the main scene changed from "a" to "b"` or `the scene set changed: a scene changed its export` (`packages/vite/src/index.ts:157`, `packages/vite/src/index.ts:150`). `reloadCodeOf` still maps `scene-set-changed` (`packages/vite/src/hmr/runtime.ts:127`). Fix. Keep the scene name, or let the page reload.

### VITE:HMR_COMPONENT_LAYOUT_CHANGED {#vite-hmr-component-layout-changed}

Cause. A component field layout changed. `reloadCodeOf` maps `component-layout-changed` (`packages/vite/src/hmr/runtime.ts:125`). `applyHotUpdate` compares the two definitions with `hotCompareComponent` (`packages/vite/src/hmr/runtime.ts:235`). Fix. Keep the same fields, or reload so stored rows are rebuilt.

### VITE:HMR_PLUGIN_IN_USE {#vite-hmr-plugin-in-use}

Cause. A plugin that does not name the swapped plugin requires a service of it or of a plugin that names it (`packages/core/src/hmr/hot-replace-plugin.ts:112`). A scene, or a plugin outside the swapped plugin and the plugins that name it, read one of those services (`packages/core/src/hmr/hot-replace-plugin.ts:121`). The name changed while a plugin that requires it by name is installed (`packages/core/src/hmr/hot-replace-plugin.ts:116`). Nothing was removed. `reloadCodeOf` maps `plugin-in-use` (`packages/vite/src/hmr/runtime.ts:129`). Fix. Drop the service requirement, keep the plugin name, or let the page reload.

### VITE:HMR_EXTENSION_API_MISMATCH {#vite-hmr-extension-api-mismatch}

Cause. `engine.use` rejected a plugin that requires the swapped plugin because the extension API no longer matches. `hotReplacePlugin` returns `reload` with `extension-api-mismatch` (`packages/core/src/hmr/hot-replace-plugin.ts:233`). `reloadCodeOf` maps it (`packages/vite/src/hmr/runtime.ts:131`). Fix. Rebuild that plugin for the new API, or let the page reload.

### VITE:HMR_PLUGIN_SWAP_FAILED {#vite-hmr-plugin-swap-failed}

Cause. A plugin that requires the swapped plugin could not be installed again (`packages/core/src/hmr/hot-replace-plugin.ts:233`), `engine.unuse` of that plugin rejected (`packages/core/src/hmr/hot-replace-plugin.ts:216`), or the new plugin was not installed while one was waiting (`packages/core/src/hmr/hot-replace-plugin.ts:152`). `reloadCodeOf` maps `plugin-swap-failed` (`packages/vite/src/hmr/runtime.ts:133`). Fix. Let the page reload.

### VITE:HMR_ENGINE_NOT_RUNNING {#vite-hmr-engine-not-running}

Cause. The engine is not running, so a plugin swap did not finish. `applyPluginUpdate` sends this when `engine` is undefined (`packages/vite/src/hmr/runtime.ts:318`). `removeMember` returns the same reason when the engine is no longer live after a member was torn down (`packages/core/src/hmr/hot-replace-plugin.ts:218`). `reloadCodeOf` maps `engine-not-running` (`packages/vite/src/hmr/runtime.ts:123`). Fix. Let the page reload so the engine starts with the new code.

### VITE:HMR_MODULE_CHANGED {#vite-hmr-module-changed}

Cause. `watchRestart` sends this code for a file under the local modules directory (`packages/vite/src/hmr/server.ts:155`). `gwen()` registers that watch (`packages/vite/src/index.ts:482`). The reason is `<file> changed`, `<file> was added`, or `<file> was removed`. The server restarts after the event. The page stores the reason and does not reload by itself (`packages/vite/src/hmr/runtime.ts:173`, hint `packages/vite/src/hmr/runtime.ts:107`). Fix. Let the dev server restart so the new module is loaded.

### VITE:HMR_CONFIG_CHANGED {#vite-hmr-config-changed}

Cause. `gwen()` sends this code when `gwen.config.ts` is changed, added, or removed (`packages/vite/src/index.ts:476`). The reason is `gwen.config.ts changed`, `gwen.config.ts was added`, or `gwen.config.ts was removed`. The server restarts after the event. The page stores the reason and does not reload by itself (`packages/vite/src/hmr/runtime.ts:173`, hint `packages/vite/src/hmr/runtime.ts:109`). An import of `gwen.config.ts` is re-read on restart and is not watched. A restart of the dev server reads a saved `.js`, `.mjs` or `.cjs` config and its local files again. A save of such a config starts no restart yet. Only a new `gwen dev` reads again what Node holds of a linked package, an ES module that a CommonJS file imports or requires, and a local `.mjs` file, or `.js` file under `type: module`, that a `.ts` config imports. After a restart, `import.meta.url` ends with a query in a `.js` or `.mjs` config and in the local ES modules it imports. Fix. Let the dev server restart so the new config is read.

### VITE:HMR_WASM_REBUILT {#vite-hmr-wasm-rebuilt}

Cause. `watchWasm` sends this code when the one `gwen_core_bg.wasm` next to the factory the dev entry imports is rewritten (`packages/vite/src/hmr/wasm.ts:32`). The reason is `the <variant> WASM core was rebuilt (gwen_core_bg.wasm, <size> bytes)`. A workspace-linked core only: Vite's watcher ignores `node_modules`, so an installed package is not watched; restart the dev server after an update. `gwen()` only (not `gwenVitePlugin()`). Vite also sends its own `full-reload` for the same file. The runtime can still render a payload that carries the code (`packages/vite/src/hmr/runtime.ts:110`). Fix. Let the page reload so the new core is loaded.

### VITE:FEATURE_SCAN_TIMEOUT {#vite-feature-scan-timeout}

Cause. The scan of `gwen:features` made no progress for the idle limit (30 s): no module was parsed, recorded or marked external. `FeatureGraph#fire` (`packages/vite/src/features/graph.ts`) fails the build and every module that waits in `settle` (`packages/vite/src/features/graph.ts`) throws this error, also one that begins to wait later. The message is `The scan of the build made no progress for <limit> ms. pending: <ids>. waiting: <ids>.` (`packages/vite/src/features/graph.ts`). `pending` lists the expected modules that are neither parsed nor waiting. `waiting` lists the modules that hold for the end of the scan. The `Fix:` line is present only when `NODE_ENV` is not `production`. Only the build scans: the dev server never waits. Fix. Do not wait for a module that reads a feature flag from a hook of a module that is not parsed yet, for example `this.load` in `transform`.

### VITE:FEATURE_OFF {#vite-feature-off}

Cause. A feature the config sets to `false` is still needed. `resolveFeatures` (`packages/vite/src/features/flags.ts`) throws this error for a use of it, with `<file>:<line> uses <what>, but features.<name> is false in the config.`, and for a `false` feature that follows one that is on (`simulationHold` with `hiddenHold` or `scenes`, `scenes` with a scene feature), with `features.<name> is false in the config, but "<source>" is on: <cause>.` `planFeatures` (`packages/vite/src/features/flags.ts`) throws it for the same `with` pair fixed at plan time, and for `scenes: false` while the project has `src/scenes` (`src/scenes needs the feature "scenes", but features.scenes is false in the config.`). `FeatureGraph#record` (`packages/vite/src/features/graph.ts`) throws it for a module read after the scan that uses a feature the scan left out (`<file>:<line> uses <what>, but the "<name>" feature was left out: the scan was over when this module was read.`). The `gwen:features` plugin (`packages/vite/src/plugins/features.ts`) checks each module when it is transformed, in the build and on the dev server, and the build checks the end of the scan. A use the scan only doubts is not a use. The module entries of `GwenApp.features.list()` join `planFeatures`. It throws for a module that needs a feature (a bare name in its `features`, or `kit.useFeature`) when the config sets it to `false` (`The module "<m>" needs the feature "<f>", but features.<f> is false in the config.`). For a feature a module owns that follows a feature that is on, `planFeatures` and `resolveFeatures` add the prefix `The module "<m>" owns "<f>", which follows "<s>": ` to the message above. The rules of a module are not read in its own package, in the packages it lists, or in the chunks of the dependency optimizer. A module turns a feature off with `off: true` in its `features`. `planFeatures` throws this error for `features.<name>: true` against it (`features.<name> is true in the config, but the module "<m>" turns "<name>" off.`) and for a module that needs the feature (`The module "<n>" needs the feature "<f>", but the module "<m>" turns "<f>" off.`). `resolveFeatures` throws it for a use of it (`<file>:<line> uses <what>, but the module "<m>" turns "<f>" off.`). `features.<name>: false` against it is no error. The hint then names the module option, never `features.<name>: true`. The run-time error is not covered. Fix. Set the feature to `true` in `features` of `gwen.config.ts`, remove `features.<name>: false`, or remove the module that needs it, or the use or the scene directory that needs it. When a module turns it off, change the module option that turns it off, or remove the use or the module that needs it: `features.<name>: true` fails against it.

### VITE:CONTRACT_ENTRY_MISSING {#vite-contract-entry-missing}

Cause. A module imports a `#gwen/<entry>` that is neither an entry of core nor linked: no module listed in `modules` implements it, or the name is misspelt. `gwen:engine-entry` (`packages/vite/src/plugins/engine-entry.ts`) throws this error in the build and on the dev server, and stops the feature scan of the build, so `VITE:FEATURE_SCAN_TIMEOUT` does not follow. The message is `"#gwen/<entry>", imported by <file>, has no implementation. List in "modules" of gwen.config.ts a module that implements it.`, with the file from the project root; a pre-bundled package is named by its entry file. An `import type` of the entry is not an error. Under Vitest nothing is thrown: a suite may mock the entry. Fix. List in `modules` of `gwen.config.ts` a module that implements the entry, or correct its name.

### VITE:PLUGIN_FILE_NOT_FOUND {#vite-plugin-file-not-found}

Cause. A plugin declaration has a relative `src` (`./` or `../`) that names no file. It is read from the root of the game, whoever declares it: a module of the game, `plugins` or `logger.providers` of `gwen.config.ts`, or a module of an installed package. `pluginSrcPlugin` (`packages/vite/src/plugin-src.ts`) lets Vite resolve the file, with its extensions and `index` files, and throws this error in the build and on the dev server when there is none. It also stops the feature scan of the build. The message is `The plugin "<src>", export "<export>", has no file: <path> was tried.`, with the `src` as written, and the `export` part only when the declaration has one. A `src` that is a package name or starts with `/` is not checked. Fix. Create the file, or correct the path: it is read from the root of the game. A module of a package writes the name of its package, such as `my-kit/plugin`. A file created while the dev server runs is found when the page loads again.

### VITE:PROJECT_ROOT_MISMATCH {#vite-project-root-mismatch}

Cause. `gwen()` read its list of Vite plugins from one folder, `root` or the current folder, and Vite's root is another one with a plugin that Vite would run: from `vite.plugins`, `kit.addVitePlugin` or `kit.extendViteConfig`, once promises and nested lists are resolved and `apply` is read. That plugin would not run, so the build or the dev server stops. The message is `The Vite plugins were read from <folder>, not from the Vite root <root>: the plugins added in <root> do not run. Write gwen({ root: "<root>" }).` (`packages/vite/src/project-plugins.ts`). `vite preview` only logs a warning, and so does `gwen()` when only the other folder has a plugin that Vite runs. Fix. Write `gwen({ root: "<root>" })` with the Vite root, or run Vite from that folder.

### VITE:PACKAGE_NOT_COMPILED {#vite-package-not-compiled}

Cause. Level warn: the build goes on. `vite build` or the dev server read a script of an installed package in which `gwenLibrary()` would still write something (`packages/vite/src/pipeline/not-compiled.ts#notCompiled`). The message is `The package "<name>" is not compiled. In your game it can lose a name in messages, the actors an actor needs, and a composable after `await`.` (`packages/vite/src/plugins/not-compiled.ts`). It is said once per package, for each build and each start of the dev server. The `@gwenjs/*` packages and the packages linked from outside `node_modules` are not read. Fix. The author of the package builds it with `gwenLibrary()` (https://gwenjs.github.io/gwen/kit/publish-a-kit). In a game, update the package, or tell its author.
<!-- errors-table:end VITE -->

## @gwenjs/math

<!-- errors-table:start MATH | node scripts/errors-table.mjs --write -->
### MATH:INVALID_HEX_COLOR {#math-invalid-hex-color}

Cause. `colorFromHex` received a string that is not `#RGB`, `#RGBA`, `#RRGGBB`, or `#RRGGBBAA`. Fix. Use one of those forms.
<!-- errors-table:end MATH -->

## @gwenjs/physics-core

<!-- errors-table:start PHYSICS | node scripts/errors-table.mjs --write -->
### PHYSICS:INVALID_COLLISION_GROUPS {#physics-invalid-collision-groups}

Cause. `defineCollisions` got a table with more than 32 groups, or a list that holds neither a key of the table nor a group, from plain JS: the message gives the count, or the value and the known groups. Or a collider, `setGroup` or a query met the 33rd group of a world: the message names the 32 others, and the refused call takes no place. Or the `groups` of a query got something that is not a group, from plain JS, an unset item of a list included: the message gives it. Or `linkGroups` got something that is not a group, from plain JS: the message gives it, and nothing is linked. Fix. Keep 32 groups at most in one world, and list only keys of the table or groups of another one. Give a query the groups themselves, and `linkGroups` two groups of `defineCollisions`.

### PHYSICS:LAYER_OPTION_REMOVED {#physics-layer-option-removed}

Cause. Dev only, level warn, once per engine. A collider has a `layer` or a `mask`, left by plain JS: a collider takes neither, and they have no effect. A production build logs nothing. Fix. Remove `layer` and `mask`, and give the collider a `group` of `defineCollisions`.

### PHYSICS:CONTACT_EXPIRED {#physics-contact-expired}

Cause. Dev only. A field of the contact of `onAnyContact` or `onContact` was read after its callback returned. One object serves every contact. A production build does not check. Fix. Copy the fields you keep inside the callback.

### PHYSICS:MADE_IN_STATE {#physics-made-in-state}

Cause. A body or a collider composable was called in the `enter` or the `exit` of a state of `useStates()`. An actor makes its body and its colliders in its factory, so the call makes nothing. A joint is not refused. Fix. Call it in the factory of the actor, then turn it on and off in the state: `enable()` and `disable()` of a body handle, `enabled` of a collider handle (of each of its `colliders` for a compound collider). A character controller has neither: call `move()` only in the states that need it.

Example. In the factory, `const body = useDynamicBody()`, then `useStates("awake", { awake: {}, asleep: { enter: () => body.disable(), exit: () => body.enable() } })`.
<!-- errors-table:end PHYSICS -->

## @gwenjs/physics2d

<!-- errors-table:start PHYSICS2D | node scripts/errors-table.mjs --write -->
### PHYSICS2D:STALE_ENTITY {#physics2d-stale-entity}

Cause. The entity is not alive, or its id was recycled by a newer entity. The guard throws `PhysicsStaleEntityError` from `@gwenjs/physics-core`. Fix. Create it again before the call.

### PHYSICS2D:STALE_BODY_HANDLE {#physics2d-stale-body-handle}

Cause. The code stays in `Physics2DErrorCodes` (`packages/physics2d/src/errors.generated.ts#STALE_BODY_HANDLE`) and `Physics2DStaleBodyHandleError` stays exported (`packages/physics2d/src/errors.ts#Physics2DStaleBodyHandleError`). The plugin does not throw that class. A collider call on an entity with no rigid body throws `PHYSICS2D:BODY_NOT_FOUND` (`packages/physics2d/src/plugin/collider-management.ts#colliderHandle`). A call on an entity that is not alive throws `PHYSICS2D:STALE_ENTITY` (`packages/physics2d/src/plugin/entity-owner.ts#guard`). WASM `physics_add_box_collider` and `physics_add_ball_collider` still return `PHYSICS2D:STALE_BODY_HANDLE` when the numeric body handle is not registered (`crates/gwen-core/src/physics2d/world.rs#add_box_collider`, `crates/gwen-core/src/physics2d/world.rs#add_ball_collider`). `callPhysicsExport` forwards every `PHYSICS2D:` code (`packages/physics2d/src/plugin/wasm-surface.ts#PHYSICS2D_SURFACE`, `packages/physics2d/src/plugin/wasm-errors.ts#callPhysicsExport`), so that code can still reach the caller. Fix. Add the rigid body before its collider, and pass a body handle that is still registered.

### PHYSICS2D:INVALID_COLLIDER {#physics2d-invalid-collider}

Cause. A prefab collider lacks radius, size, or a known shape, or a shape or material value was refused. Fix. Pass those fields, as finite values in range.

### PHYSICS2D:COLLIDER_NOT_FOUND {#physics2d-collider-not-found}

Cause. The body of the slot has no collider with that id. Fix. Add it before the call.

### PHYSICS2D:INVALID_BODY_RECORD {#physics2d-invalid-body-record}

Cause. A record of a body build buffer was refused, and no body of the buffer was built. The message gives the index of the body record and the reason. Fix. Correct that record, then build the buffer again. For the points of a collider: a polygon needs 3 points or more, convex and not all on one line, and a polyline needs 2 different points.

### PHYSICS2D:WASM_VARIANT_MISMATCH {#physics2d-wasm-variant-mismatch}

Cause. The active variant is not physics2d. An absent export of the 2D table is not this code: setup fails with `CORE:WASM_EXPORT_MISSING` and the message `Missing WASM exports:`. Fix. Pass variant physics2d.

### PHYSICS2D:POSITION_COMPONENT_REQUIRED {#physics2d-position-component-required}

Cause. positionComponent was omitted. Fix. Pass it to createPhysicsKinematicSyncSystem.

### PHYSICS2D:NOT_INITIALIZED {#physics2d-not-initialized}

Cause. An export ran before physics_init. Fix. Set up the physics2d plugin first.

### PHYSICS2D:BODY_NOT_FOUND {#physics2d-body-not-found}

Cause. No rigid body is registered for the slot. Fix. Add a body before the call.

### PHYSICS2D:BODY_NOT_KINEMATIC {#physics2d-body-not-kinematic}

Cause. `setKinematicPosition` or `setKinematicPositionWithAngle` targets a fixed or dynamic body (`packages/physics2d/src/plugin/wasm-errors.ts#notKinematicError`). Only a kinematic body can be aimed, so the body stays where it is. The message names the operation, the entity and the kind. `moveKinematicByVelocity` calls `setKinematicPosition`, so it throws the same code. `createPhysicsKinematicSyncSystem` skips such a body. Fix. Add the body as `kinematic`, or move a fixed or dynamic body with `teleportBody`. Check the kind first with `getBodyKind`.

### PHYSICS2D:BODY_ALREADY_EXISTS {#physics2d-body-already-exists}

Cause. The slot already has a rigid body. Fix. Remove it before adding another.

The same code refuses two body composables in one actor, the same one twice too: the second call throws. The message names both calls in their order (`packages/physics2d/src/plugin/actor-body.ts#bodiesOf`). Keep one body composable.

### PHYSICS2D:BODY_WITHOUT_COLLIDER {#physics2d-body-without-collider}

Cause. Dev only, level warn, once per actor name and engine (`packages/physics2d/src/plugin/actor-body.ts#bodiesOf`). The factory of an actor ended with a body composable and no collider. The body is built and moves, but nothing can touch it. A production build logs nothing. Fix. Add a collider in the factory of the actor. Keep it as it is for a body that must touch nothing. `suspectWarnings: false` does not turn this warning off.

### PHYSICS2D:INVALID_BODY_KIND {#physics2d-invalid-body-kind}

Cause. Body kind is not 0, 1, or 2. Fix. Use fixed, dynamic, or kinematic.

### PHYSICS2D:BUFFER_LENGTH_MISMATCH {#physics2d-buffer-length-mismatch}

Cause. Parallel bulk slices differ in length. Fix. Pass equal-length buffers.

### PHYSICS2D:TILEMAP_CHUNK_ALREADY_LOADED {#physics2d-tilemap-chunk-already-loaded}

Cause. That tilemap chunk id is already loaded. Fix. Unload it before loading again.

### PHYSICS2D:TILEMAP_CHUNK_NOT_LOADED {#physics2d-tilemap-chunk-not-loaded}

Cause. That tilemap chunk id is not loaded. Fix. Load it before unloading.

### PHYSICS2D:INVALID_PATH_REQUEST {#physics2d-invalid-path-request}

Cause. A path coordinate, distance or cell size is refused (`crates/gwen-core/src/physics2d/error.rs#InvalidCellSize` for the cell size). A coordinate is not finite or is past 16777215 cells, the distance is over 255 cells, or the `cellSize` of `findPath` is not finite or not above 0. Bounds are counted in cells of `cellSize`, which defaults to `pixelsPerMeter`. Fix. Send a finite in-range request and a finite `cellSize` above 0. See [findPath](/api/physics2d#find-path).

### PHYSICS2D:INVALID_QUERY {#physics2d-invalid-query}

Cause. A query got a value it does not accept. `useJoint` throws it too, for a refused number, the same body twice or a refused motor number, and so does `useCharacterController` for a bad number. Fix. Use a finite in-range value. A joint takes two different bodies.

### PHYSICS2D:INVALID_GRAVITY {#physics2d-invalid-gravity}

Cause. `useGravity` or its `set` got a gravity that is not a finite number of the world: `NaN`, an infinity or a number too large for 32 bits. The message names the axis and the value (`packages/physics2d/src/composables/use-gravity.ts#useGravity`). Nothing changes. Fix. Pass a finite number on each axis, or leave the axis out to get the one of the config.

### PHYSICS2D:INVALID_STEP_DELTA {#physics2d-invalid-step-delta}

Cause. A step delta is not finite or is outside 0 to 1. Fix. Pass a delta in that range.

### PHYSICS2D:VITE_PIPELINE_MISSING {#physics2d-vite-pipeline-missing}

Cause. The Vite config has no gwen:transform-pipeline. Fix. Add gwen() from @gwenjs/vite to the Vite config.

### PHYSICS2D:INVALID_LENGTH_UNIT {#physics2d-invalid-length-unit}

Cause. `pixelsPerMeter` passed the TypeScript check (a finite number above 0) but the world refuses it as an `f32`, for example `1e39`, which reads as `inf`. `physics_init` throws `physics2d length unit is inf; it must be finite and greater than 0` (`crates/gwen-core/src/physics2d/error.rs#InvalidLengthUnit`) and `engine.use` rejects (`packages/physics2d/src/plugin/index.ts#initPhysicsWorld`). Fix. Use a `pixelsPerMeter` that is finite and above 0 as an `f32`.

### PHYSICS2D:INVALID_OPTION {#physics2d-invalid-option}

Cause. `createPhysicsKinematicSyncSystem` received `pixelsPerMeter`, an option that no longer exists (`packages/physics2d/src/systems.ts#createPhysicsKinematicSyncSystem`). Fix. Remove it from the call and set `pixelsPerMeter` on `Physics2DPlugin`.

### PHYSICS2D:INVALID_POSITION {#physics2d-invalid-position}

Cause. `teleportBody(entityId, x, y)`, or the `teleport(x, y)` of a body handle (it calls `teleportBody`), got an `x` or a `y` that is not finite or whose absolute value is above 1e7 world units. The world refuses it before it looks the body up and keeps the body where it is: `physics_teleport_body` throws `physics2d teleport field x is NaN; it must be finite and within ±MAX_WORLD_EXTENT` (`crates/gwen-core/src/physics2d/error.rs#InvalidPosition`), and `callPhysicsExport` forwards it (`packages/physics2d/src/plugin/wasm-errors.ts#callPhysicsExport`). `1e7` and `-1e7` are accepted. The plugin checks the entity and its body first, so `PHYSICS2D:STALE_ENTITY` or `PHYSICS2D:BODY_NOT_FOUND` comes before this code. Fix. Pass a finite position within ±1e7 world units.

### PHYSICS2D:SUSPECT_COLLIDER_SIZE {#physics2d-suspect-collider-size}

Cause. Dev only, level warn, once per engine (`packages/physics2d/src/plugin/collider-management.ts#warnSuspectCollider`). The smallest dimension of a collider (the smaller box side, or the ball diameter) is under `0.04 * pixelsPerMeter` or over `200 * pixelsPerMeter` world units. Under the lower bound the size was probably written in metres. Over the upper bound the collider is big in every dimension for this `pixelsPerMeter`. Fix. Sizes are world units. Under the bound, multiply by `pixelsPerMeter`, or set `pixelsPerMeter: 1`. Over the bound, raise `pixelsPerMeter` or shrink the collider. `suspectWarnings: false` turns it off for the world.

### PHYSICS2D:SUSPECT_GRAVITY {#physics2d-suspect-gravity}

Cause. Dev only, level warn, once per engine (`packages/physics2d/src/plugin/index.ts#warnSuspectGravity`). The gravity magnitude is not 0 and is under `2 * pixelsPerMeter` world units per second squared. The value was probably written in m/s². Fix. Leave `gravity` unset to get `9.81 * pixelsPerMeter`, or multiply by `pixelsPerMeter`. `suspectWarnings: false` turns it off for the world.

### PHYSICS2D:TRANSFORM_OWNED_BY_BODY {#physics2d-transform-owned-by-body}

Cause. Dev only, level warn, once per body (`packages/physics2d/src/plugin/index.ts#warnTransformOwned`). The position or the rotation of the transform of an entity was written (`setPosition`, `translate`, `teleport`, `rotateTo` or `rotate` of `useTransform()`) after its body had started, and the body owns that pose. A `dynamic` or `kinematic` body overwrites the write at the next step. A `fixed` body does not follow the write: the node keeps it and the body stays where it was, so the two disagree. Only the node of the entity that owns the body is checked, not its ancestors. A write before the first step is the start pose of the body and is not reported. Fix. Move the body: `teleport(x, y)` on its handle (`teleportBody(entityId, x, y)` on the service) moves it at once, and `moveTo(x, y)` aims a `kinematic` body for the next step. `suspectWarnings: false` turns it off for the world.

### PHYSICS2D:TILEMAP_KEY_SHARED {#physics2d-tilemap-key-shared}

Cause. Dev only, level warn, once per world (`packages/physics2d/src/plugin/index.ts#warnSharedKey`). `loadTilemapPhysicsChunk` got a `key` that is already loaded, at another `x` or `y`. A chunk is known by its `key` alone, and two maps with no `name` share their keys. With the same `checksum` the first chunk stays and the new one is not loaded. With another `checksum` the new chunk replaces the first. Two such maps at the same place give no warning: it is the same call as a replacement. Fix. Give each map a `name` in `buildTilemapPhysicsChunks`. A game that moves a chunk on purpose sets `suspectWarnings: false`, which turns it off for the world.

### PHYSICS2D:COLLISION_EVENTS_DROPPED {#physics2d-collision-events-dropped}

Cause. Dev only, level warn, once per engine (`packages/physics2d/src/plugin/collision-events.ts#warnDroppedEvents`). One step raised more collision events than the world stores, 1024 (`crates/gwen-core/src/physics2d/events.rs#MAX_COLLISION_EVENTS`). An event is a pair that starts or stops touching. The events past the limit are lost: no callback and no hook receives them. `droppedNonCritical` of `getCollisionEventsBatch()` counts them, in dev and in prod. A production build logs nothing. Fix. Keep one step under 1024 events: spread spawns, moves and removals over several steps, or use collision groups so that fewer bodies can touch. `suspectWarnings: false` does not turn this warning off.
<!-- errors-table:end PHYSICS2D -->

## @gwenjs/physics3d

<!-- errors-table:start PHYSICS3D | node scripts/errors-table.mjs --write -->
### PHYSICS3D:BVH_WORKER_TIMEOUT {#physics3d-bvh-worker-timeout}

Cause. The BVH worker did not respond in time. Fix. Retry or use a smaller mesh.

### PHYSICS3D:BVH_CALLBACK_HANG {#physics3d-bvh-callback-hang}

Cause. The code is declared and this package does not throw it. Fix. A late worker uses BVH_WORKER_TIMEOUT.

### PHYSICS3D:MESH_FALLBACK {#physics3d-mesh-fallback}

Cause. The warning is logged without this code: a local mesh falls back to a box. Fix. Use a WASM build.

### PHYSICS3D:CONVEX_FALLBACK {#physics3d-convex-fallback}

Cause. The warning is logged without this code: a local convex hull falls back to a box. Fix. Use WASM.

### PHYSICS3D:STALE_ENTITY {#physics3d-stale-entity}

Cause. The entity is not alive, or its id was recycled by a newer entity. The guard throws `PhysicsStaleEntityError` from `@gwenjs/physics-core`. Fix. Create it again before the call.

### PHYSICS3D:UNKNOWN_MATERIAL {#physics3d-unknown-material}

Cause. The material name is not `default`, `ice`, `rubber`, or `metal`. Fix. Use one of those names. Resolved on the WASM backend only.

### PHYSICS3D:INVALID_COMPOUND {#physics3d-invalid-compound}

Cause. Shape ids differ in length, a shape was not inserted, the Rust buffer length is not a multiple of 12, or a part has an unknown shape type. Fix. Match the lengths.

### PHYSICS3D:BVH_LOAD_FAILED {#physics3d-bvh-load-failed}

Cause. The BVH fetch answered with an HTTP error status, the worker reported an error or an empty result, or a mesh buffer is shared memory, which cannot be transferred to the worker. Rust also rejects a short buffer, a magic other than GBVH, another Rapier version, or a payload that is not a valid mesh. A bridge with no `physics3d_load_bvh_collider` export rejects the collider `ready` with a `TypeError` that names the export, not with this code. Fix. Check the URL, worker, and WASM build.

### PHYSICS3D:NOT_INITIALIZED {#physics3d-not-initialized}

Cause. step() ran before the plugin initialized, or bulkSpawnStaticBoxes() or a character controller handle's move() ran while the plugin has no engine (after teardown). Fix. Call setup before step, and do not use a held service or handle after teardown.

### PHYSICS3D:WASM_VARIANT_MISMATCH {#physics3d-wasm-variant-mismatch}

Cause. The active variant is not physics3d, or init is missing. An absent export of a wasm-mode bridge is not this code: setup fails with `CORE:WASM_EXPORT_MISSING` and the message `Missing WASM exports:`. Fix. Pass variant physics3d and ship a WASM build that exports every physics3d function.

### PHYSICS3D:INVALID_MESH_BUFFER {#physics3d-invalid-mesh-buffer}

Cause. A mesh positions or indices length is not a multiple of 3. Fix. Pass triples.

### PHYSICS3D:NO_RIGID_BODY {#physics3d-no-rigid-body}

Cause. Nothing throws it: `useCompoundCollider` goes on the actor body in any order. Fix. Nothing to fix: the service `addCompoundCollider` returns `null` with no body.

### PHYSICS3D:MESH_REBUILD_FAILED {#physics3d-mesh-rebuild-failed}

Cause. Rebuilding the mesh collider failed. Fix. Check the vertices, indices, and body.

### PHYSICS3D:BODY_NOT_FOUND {#physics3d-body-not-found}

Cause. A WASM export found no rigid body for the slot. Fix. Add the body first.

### PHYSICS3D:BODY_NOT_KINEMATIC {#physics3d-body-not-kinematic}

Cause. `setKinematicPosition` targets a fixed or dynamic body (`packages/physics3d/src/plugin/entity-owner.ts#Physics3DBodyNotKinematicError`). Only a kinematic body can be aimed, so the body stays where it is. The message names the operation, the entity and the kind. `moveKinematicByVelocity` calls `setKinematicPosition`, so it throws the same code. `createPhysicsKinematicSyncSystem` skips such a body. `useKinematicBody` calls `setKinematicPosition` from its per-frame integration (`packages/physics3d/src/composables/use-kinematic-body.ts:61-90`) and from `moveTo` (`packages/physics3d/src/composables/use-kinematic-body.ts:107-109`), so both throw the same code after `setBodyKind`. Fix. Create the body as `kinematic`, or switch it with `setBodyKind`. Check the kind first with `getBodyKind`. Call `disable` on the handle to stop the per-frame call (`packages/physics3d/src/composables/use-kinematic-body.ts:131-135`). `setVelocity(0, 0, 0)` does not (`packages/physics3d/src/composables/use-kinematic-body.ts:112-116`).

### PHYSICS3D:BODY_ALREADY_EXISTS {#physics3d-body-already-exists}

Cause. The slot already has a rigid body. Fix. Remove it before adding another.

### PHYSICS3D:BODY_WITHOUT_COLLIDER {#physics3d-body-without-collider}

Cause. Dev only, level warn, once per actor name and engine (`packages/physics3d/src/plugin/actor-body.ts#bodiesOf`). The factory of an actor ended with a body composable and no collider. The body is built and moves, but nothing can touch it. A production build logs nothing. Fix. Add a collider in the factory of the actor. Keep it as it is for a body that must touch nothing.

### PHYSICS3D:DENSITY_IGNORED {#physics3d-density-ignored}

Cause. Dev only, level warn, once per engine and kind of shape (`packages/physics3d/src/plugin/density-warning.ts#warnIgnoredDensity`). A collider was given a `density` that does nothing: a solid of an actor, a solid box, sphere, capsule or compound part of the service, or a mesh or a heightfield, solid or zone. A zone of another shape, the density of a `material` preset and a solid convex on a body of `physics.createBody` log nothing. One exception to "does nothing": a solid convex added by `physics.addCollider` to a kinematic or static actor weighs its `density` once the body is made dynamic. A production build logs nothing. Fix. For the weight, set `mass` on the body. For a zone that counts, set `sensor: true` on a box, sphere, capsule, convex or compound shape. Else remove `density`.

### PHYSICS3D:INVALID_BODY_KIND {#physics3d-invalid-body-kind}

Cause. Body kind is not 0, 1, or 2. Fix. Use fixed, dynamic, or kinematic.

### PHYSICS3D:INVALID_BODY_RECORD {#physics3d-invalid-body-record}

Cause. A record of a body build buffer was refused. The message gives the index of the body record and the reason. Fix. Correct that record, then check the buffer again.

### PHYSICS3D:BUFFER_LENGTH_MISMATCH {#physics3d-buffer-length-mismatch}

Cause. Parallel slices of a bulk call differ in length. Fix. Pass equal-length buffers.

### PHYSICS3D:COLLIDER_NOT_FOUND {#physics3d-collider-not-found}

Cause. No collider is registered for that slot and id. Fix. Add it before the call.

### PHYSICS3D:COLLIDER_ALREADY_EXISTS {#physics3d-collider-already-exists}

Cause. That collider id is already registered on the slot. Fix. Use a new id.

### PHYSICS3D:INVALID_SHAPE {#physics3d-invalid-shape}

Cause. Shape data cannot build a collider, or a `.glb` path reached `useMeshCollider` or `preloadMeshCollider` without being baked. Fix. Check the heightfield, mesh, or points. For a `.glb` path, set `vite.bvhPrebake` to `true` and pass a relative (`./` or `../`) string literal path, or, for `preloadMeshCollider`, the url of a baked `.bin` you serve.

### PHYSICS3D:JOINT_NOT_FOUND {#physics3d-joint-not-found}

Cause. No joint is registered for that id. Fix. Create the joint before using it.

### PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND {#physics3d-character-controller-not-found}

Cause. No character controller is registered for the slot. Fix. Add one first.

### PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED {#physics3d-character-controller-limit-reached}

Cause. The character controller pool is full. Fix. Remove one or raise the limit.

### PHYSICS3D:NAVGRID_NOT_INITIALIZED {#physics3d-navgrid-not-initialized}

Cause. A path query ran before the navigation grid was uploaded. Fix. Upload the grid first.

### PHYSICS3D:INVALID_NAVGRID {#physics3d-invalid-navgrid}

Cause. Grid dimensions are zero, overflow, or pass the cell limit. Fix. Use a smaller grid.

### PHYSICS3D:INVALID_PATH_REQUEST {#physics3d-invalid-path-request}

Cause. A path coordinate is not finite or is past the cell bound, or the cell size or origin puts a waypoint past f32. Fix. Use an in-range cell, or a smaller cell size or origin.

### PHYSICS3D:INVALID_COLLIDER {#physics3d-invalid-collider}

Cause. A collider size, radius, material number, shape kind, or skin width was refused. Fix. Pass a finite accepted value.

### PHYSICS3D:INVALID_JOINT {#physics3d-invalid-joint}

Cause. A joint anchor, axis, spring, motor, or limit is not finite. Fix. Pass finite numbers.

### PHYSICS3D:INVALID_QUERY {#physics3d-invalid-query}

Cause. A query coordinate, direction, or distance was refused. Fix. Pass finite values.

### PHYSICS3D:INVALID_STEP_DELTA {#physics3d-invalid-step-delta}

Cause. A step delta is not finite or is outside 0 to 1. Fix. Pass a delta in that range.

### PHYSICS3D:VITE_PIPELINE_MISSING {#physics3d-vite-pipeline-missing}

Cause. The Vite config has no gwen:transform-pipeline. Fix. Add gwen() from @gwenjs/vite to the Vite config.

### PHYSICS3D:BVH_PREBAKE_FAILED {#physics3d-bvh-prebake-failed}

Cause. `physics3d:bvh-prebake` throws this when a relative `.glb` given to `useMeshCollider` or `preloadMeshCollider` is not on disk (`packages/physics3d/src/transforms/bvh-prebake.ts#createBvhPrebakeTransform`), or when reading that file or baking it throws (`packages/physics3d/src/transforms/bvh-prebake.ts#failBake`). An absent file names the absolute path. A thrown bake names the relative path and keeps the original error as `cause`. It also throws this when the bake tool cannot start: the message says so and `cause` holds the load error. The `Fix:` line is present only when `NODE_ENV` is not `production`. Fix. Check the path relative to the importing file. Export the mesh as triangles. If the bake tool cannot start, install @gwenjs/physics3d again.

### PHYSICS3D:COLLISION_EVENTS_DROPPED {#physics3d-collision-events-dropped}

Cause. Dev only, level warn, once per engine (`packages/physics3d/src/plugin/collision-events.ts#warnDroppedEvents`). One step raised more collision events than the world stores, 1024 (`crates/gwen-core/src/physics3d/events.rs#MAX_COLLISION_EVENTS_3D`). An event is a pair that starts or stops touching. The events past the limit are lost: no hook, contact callback or sensor callback receives them. The polled sensor state, `getSensorState`, misses a lost event too: Rust fills it from the stored events (`crates/gwen-core/src/physics3d/world/step.rs#update_sensor_states_from_events`). A production build logs nothing. Fix. Keep one step under 1024 events: spread spawns, moves and removals over several steps, or use collision groups so that fewer bodies can touch.
<!-- errors-table:end PHYSICS3D -->

## @gwenjs/renderer-core

<!-- errors-table:start RENDERER | node scripts/errors-table.mjs --write -->
### RENDERER:ALREADY_REGISTERED {#renderer-already-registered}

Cause. A renderer name is already registered. Fix. Remove the duplicate module entry in `gwen.config.ts`.

### RENDERER:CONTRACT_VERSION {#renderer-contract-version}

Cause. `contractVersion` does not match `RENDERER_CONTRACT_VERSION`. Fix. Update the renderer plugin or `@gwenjs/renderer-core` so the versions match.

### RENDERER:UNKNOWN_LAYER {#renderer-unknown-layer}

Cause. A layer name is not declared on the renderer. Fix. Declare that layer in the renderer config.

### RENDERER:LAYER_ORDER_CONFLICT {#renderer-layer-order-conflict}

Cause. A surface layer shares its order with another layer. Fix. Give the HUD a strictly greater order.

### RENDERER:MISSING_LAYER {#renderer-missing-layer}

Cause. A renderer declared zero layers. Fix. Add at least one layer.

### RENDERER:SURFACE_INVALID {#renderer-surface-invalid}

Cause. A surface renderer does not declare exactly one world layer. Fix. Use one layer with `coordinate: "world"`.

### RENDERER:UNAVAILABLE_CAMERA {#renderer-unavailable-camera}

Cause. No active camera was found for the viewport. Fix. Add a `Camera` with `active: true` and register `CameraSystem`.

### RENDERER:SCREEN_TO_WORLD_PERSPECTIVE {#renderer-screen-to-world-perspective}

Cause. `screenToWorld` was called with a perspective camera. Fix. Use `screenToRay()`.

### RENDERER:MOUNT_FAILED {#renderer-mount-failed}

Cause. A renderer's `mount()` threw. The render host reported it on `engine.errors`, unregistered that renderer and mounted the others. A thrown `GwenError` keeps its own code. Fix. Read the `error` of the event and fix that renderer's `mount()`, for example a missing WebGL context.

### RENDERER:ROOT_NO_SIZE {#renderer-root-no-size}

Cause. Development only, one console warning for each element. The element the renderers mount into holds layers and has a width or a height of 0, so they draw nothing. Never thrown. Fix. Add the CSS the message gives. For `body`: `html, body { height: 100%; margin: 0 }`. For your own element: `height: 100dvh`, which works when its parent has no height.

### RENDERER:CONFORMANCE_FAILED {#renderer-conformance-failed}

Cause. A renderer service failed `runConformanceTests`, `runSurfaceConformance` or `runSurfacePluginConformance`. Fix. Update the renderer plugin to the `RendererService` contract.

### RENDERER:IMAGE_LOAD_FAILED {#renderer-image-load-failed}

Cause. `pictureOf` could not load a picture: a wrong url, a file that is not a picture, or a server of another origin that does not allow the game. Or it refused an SVG with no size that cannot be read or repaired, or a picture whose size is 0. Fix. Check the url of the message. A server of another origin must send `Access-Control-Allow-Origin`. For an SVG, write `width` and `height` in its root; else allow the file in `connect-src` and `data:` in `img-src` of your CSP.

### RENDERER:COLOR_INVALID {#renderer-color-invalid}

Cause. `checkHexColor` was given a text that is not a hex colour. Thrown in development only. Fix. Write `#rgb` or `#rrggbb`.

### RENDERER:TILES_INVALID {#renderer-tiles-invalid}

Cause. `getTileGridFault` found a fault in a map of tiles, or in the size of its picture: in development only. Or a map has too many tiles for the graphics card: a renderer with this limit (three.js) tells it, in production too, and nothing of this map is drawn. Fix. Correct the map or the picture: the message names the first fault and its place, the hint gives the fix. Cut a map too big into several maps.

### RENDERER:CANVAS_UNAVAILABLE {#renderer-canvas-unavailable}

Cause. The browser gave no 2D canvas to draw a backdrop on. Fix. Use fewer or smaller canvases, a smaller ground, or no `repeat: "both"`.

### RENDERER:SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE {#renderer-screen-resize-observer-not-available}

Cause. `ResizeObserver` is missing and no `sizeProvider` was set. Fix. Provide `screenSizeProvider` from a runtime plugin.

### RENDERER:SCREEN_VIEWPORT_NOT_FOUND {#renderer-screen-viewport-not-found}

Cause. The viewport id is not registered. Fix. Declare it under `viewports` in `gwen.config.ts`.
<!-- errors-table:end RENDERER -->

## @gwenjs/camera-core

<!-- errors-table:start CAMERA | node scripts/errors-table.mjs --write -->
### CAMERA:VIEWPORT_NOT_FOUND {#camera-viewport-not-found}

Cause. The viewport id is not registered. Fix. Declare it in `defineConfig` viewports, or call `useViewportManager().set()`.

Declared for camera consumers. camera-core never throws it (`packages/camera-core/src/errors.ts`).

### CAMERA:EMPTY_PATH {#camera-empty-path}

Cause. `playPath()` was called with no waypoints. Fix. Pass a non-empty waypoints array.

### CAMERA:FOLLOW_TARGET_DEAD {#camera-follow-target-dead}

Cause. `setCameraFollow` got a target that is destroyed or whose slot was reused. Nothing is written. Fix. Follow a live entity, and call `clearCameraFollow` or listen to `camera:follow-lost` when the target can be destroyed.

### CAMERA:FOLLOW_TARGET_DORMANT {#camera-follow-target-dormant}

Cause. `setCameraFollow` got a pooled actor that its pool released, and that has a transform of the kind the camera reads. A released target with no such transform gets `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` first. The pool releases at the end of the frame: a follow asked in the frame of the `release()` is accepted, and the next frame fires `camera:follow-lost` with reason `dormant`. Nothing is written. Fix. Acquire the pooled actor before following it, or listen to `camera:follow-lost`.

### CAMERA:FOLLOW_TARGET_NO_TRANSFORM {#camera-follow-target-no-transform}

Cause. The target is alive but has no transform of the kind the camera reads (2D for an orthographic camera, 3D for a perspective one, or the `source` option). `setCameraFollow` throws it. For a follow added by hand, or a target that lost its transform later, `CameraSystem` logs it once and fires `camera:follow-lost` with reason `no-transform`. A `Camera` component on the target is never read. Fix. Call `useTransform()` or `useTransform3D()` in the target actor, or give it a physics body.

### CAMERA:INVALID_FOLLOW_OPTIONS {#camera-invalid-follow-options}

Cause. An option of `setCameraFollow` is out of range: `lerp` is not a number from 0 to 1, an `offset` axis is not finite, `source` is not `"2d"` or `"3d"`, or `offsetSpace` is not `"world"` or `"heading"`. Nothing is written. Fix. Pass `lerp` as the share of the distance covered per 1/60 s, finite offsets in world units, `source` as `"2d"` or `"3d"`, and `offsetSpace` as `"world"` or `"heading"`.

### CAMERA:INVALID_SHAKE_OPTIONS {#camera-invalid-shake-options}

Cause. An argument of `addCameraShake` (or `useCamera().shake`) is out of range: `intensity` or `maxOffset` is negative or not finite, `decay` is 0 or less, or `maxAngle` is outside 0 to PI. Nothing is stored. Fix. Pass pixels (orthographic) or world units (perspective) for `maxOffset`, and radians for `maxAngle`: `10` is degrees.

### CAMERA:INVALID_CLOCK {#camera-invalid-clock}

Cause. A `clock` option or argument is not `"sim"` or `"real"`: `useCamera`, `addCameraShake` (the `clock` option) or `setCameraClock`. Thrown in a dev build only, before anything is written. A production build never throws and reads `"sim"`. Fix. Pass `"sim"` (stops with the game) or `"real"` (never stops), or leave `clock` out.

### CAMERA:FEATURE_DISABLED {#camera-feature-disabled}

Cause. `clock: "real"` was used while the build feature `cameraRealClock` is off. Thrown in a dev build only, by `useCamera`, `addCameraShake` and `setCameraClock`. A production build never throws and reads `"sim"`. Fix. Set `features.cameraRealClock = true` in gwen.config.ts, or remove `clock: "real"`.

### CAMERA:NOT_A_CAMERA {#camera-not-a-camera}

Cause. A camera verb (`addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow`) got an id that is destroyed or has no `Camera` component. Nothing is written. Fix. Add the `Camera` component to the entity, or pass the id of a live camera.

### CAMERA:NO_ACTIVE_CAMERA {#camera-no-active-camera}

Warn only, in a dev build, through `engine.logger.warn`. A viewport that had an active camera lost it, and the viewport still exists. Logged once per viewport and per engine, with one `camera:deactivate`. Never thrown. Call `use2DCamera()` or `use3DCamera()` in the scene, or ignore it for a scene with no world (a menu).

### CAMERA:BOUNDS_NO_VIEW_SIZE {#camera-bounds-no-view-size}

Warn only, in a dev build, through `engine.logger.warn`. The bounds of an orthographic camera ask for its view (a finite side on x or y, without `holds: "center"`) and the size of the view is not known: no `screenService`, a viewport that is not registered, or a size of 0. The centre of the camera is limited instead. Logged once per engine. Never thrown. Install `ScreenPlugin`, register the viewport and give its container a size, or pass `holds: "center"` to `setBounds`.

### CAMERA:PERSPECTIVE_FALLBACK {#camera-perspective-fallback}

Warn only. Declared on `CameraErrorCodes` and never thrown (`packages/camera-core/src/errors.ts`).

### CAMERA:PRIORITY_CONFLICT {#camera-priority-conflict}

Warn only. Declared on `CameraErrorCodes` and never thrown (`packages/camera-core/src/errors.ts`).
<!-- errors-table:end CAMERA -->

## @gwenjs/plugin-conformance

<!-- errors-table:start CONFORMANCE | node scripts/errors-table.mjs --write -->
### CONFORMANCE:ATTW {#conformance-attw}

Cause. `attw --pack --profile esm-only` reports a problem on the tarball that `npm pack` makes of the package. One finding per problem kind and entry point, with the resolutions that fail, for example `UntypedResolution at "./module" (node16-esm, bundler)`. A problem that names a file and no entry point is one finding per problem kind and file, for example `FalseCJS in "dist/index.d.cts"`. The profile ignores `node10` and `node16-cjs`. The tarball is made with `npm pack --ignore-scripts`: lifecycle scripts do not run, unlike `attw --pack`. The `.attw.json` of the package is ignored: attw runs outside the package, so a package cannot exclude its own entry points. It is also reported when `npm pack` fails (`npm` must be on the `PATH`), when attw output cannot be read, or when the package ships no types. The check runs only when `exports` has no finding. Fix. Follow the link in the hint, and make `exports` and the `.d.ts` files resolve their types for every entry point.

### CONFORMANCE:AUGMENT_TARGET {#conformance-augment-target}

Cause. A `declare module` block names a framework package other than `@gwenjs/schema` (for example `@gwenjs/core` or `@gwenjs/kit`), or a `declare module "@gwenjs/schema"` block adds a `GwenProvides` key that the framework already declares (the message names the key and the package that declares it). The package's own name and its subpaths are not reported. Every script file of `src`, every declaration file (`.d.ts`, `.d.mts`, `.d.cts`) under `src` or under a `tests`, `test` or `__tests__` directory, and every test file is read, through the TypeScript API: a `declare module` in a comment is not read. `dist` is not read. The key list is generated from the framework sources, like `FRAMEWORK_ENTRIES`. For a community package, the same code is also reported when a `declare module "@gwenjs/schema"` block adds a `GwenProvides`, `GwenRuntimeHooks` or `GwenPluginRegistry` key that the `./extension` declaration of an installed base already declares. The base's `./extension` declaration is read as syntax, and the declaration files it references inside the base directory are followed. The message names the interface, the key and the base. One finding per key. When a `GwenProvides` key is also a framework key, the framework message is the one reported. An official package is not compared with its bases. A key the base does not declare is not reported. A base that cannot be resolved, or whose `package.json` cannot be parsed, adds no key. Fix. Augment `@gwenjs/schema` (`GwenProvides`, `GwenRuntimeHooks`) instead, and pick a service key of your own, for example `"<plugin>:<service>"`. A key an installed base already declares needs a key of your own: a service `"<plugin>:<service>"`, a hook `"<plugin>:<event>"`, or a registry key.

### CONFORMANCE:BASE_NOT_EXTENSIBLE {#conformance-base-not-extensible}

Cause. A package name kept from `gwen.extends` (a valid, unique package name other than this package, a framework package name included) cannot be resolved from `node_modules` (the package root and its ancestors), its installed `package.json` cannot be parsed, `exports` has no `"./extension"` entry, or it has no `gwen.hookNamespace`. A string and a condition object both count as an `"./extension"` entry. One finding per base per problem, on the `package.json` line of that element. A base that cannot be resolved or parsed produces that one finding and is not checked further. The check runs for both profiles. Fix. Install the base, give it a `package.json` that parses, export `"./extension"` as a string or a condition object, and set `gwen.hookNamespace`.

### CONFORMANCE:DEV_PIN {#conformance-dev-pin}

Cause. A framework package (a key of `FRAMEWORK_RANGES`) is listed in `devDependencies` with a spec that is not an exact version. An exact version is `major.minor.patch`, with an optional prerelease and build, such as `1.0.0-integration.20261123120000.gabc1234`. A range (`^`, `~`, `*`, `latest`, `>=`, `1.x`), a `workspace:` spec, a `file:` spec, or an `npm:` alias is not exact. A missing devDependency is not a finding. One finding per package, on the `package.json` line of the key. The check runs for profile `plugin` only. Fix. Pin the package in `devDependencies` to the exact version the tests run against.

### CONFORMANCE:DRAWING {#conformance-drawing}

Cause. `checkDrawing` of `@gwenjs/plugin-conformance/drawing` found that a renderer does not draw as `#gwen/visual` says, or that its page cannot be compared. One finding per case that differs from the reference, with the name of the case and the first pixel. Or one finding that says why nothing is compared: the page does not draw the drawing cases, its pictures did not load, the density is not 1 or 2 or is not that of the browser, the viewport is not `DRAWING_VIEWPORT`, or the screenshot or the reference cannot be read. Also `checkHud` of `@gwenjs/plugin-conformance/hud`, when a renderer does not show a text as `#gwen/hud` says, or when its page cannot be read: the page does not run `hudPage`, a step is unknown or never ready, or the density, the viewport or a screenshot is wrong. Also `checkClock` of `@gwenjs/plugin-conformance/clock`, when a clip on a page of `clockPage` does not show the cell of its game time, so it does not follow `engine.timeScale`, or when its page cannot be read: the page does not run `clockPage`, a case is unknown or never ends, or the density, the viewport or a screenshot is wrong. Also `checkBackdrop` of `@gwenjs/plugin-conformance/backdrop`, when a map or a picture of the scenery on a page of `backdropPage` is not drawn, ordered or styled as `#gwen/backdrop` says, in one viewport or in two, or a wrong map is not drawn as in production: a wrong pixel, an error given by the renderer, a page in development, a backdrop drawn before its picture is loaded, or no picture on a step that is not the first one; or when its page cannot be read: the page does not run `backdropPage`, the page does not ask for the picture of `early-set`, a step is unknown or never ready, nothing shows 5 s after the first step played, or the density, the viewport or a screenshot is wrong. Fix. For a case, compare your renderer with the rules of `#gwen/visual`, or of `#gwen/hud` for `checkHud`. For a case of `checkClock`, make the clip go on by the `dt` of each step, never by wall time, and draw its cell. For `the reference is wrong at`, the canvas of the browser or the suite is at fault, not your renderer. Else fix what the message says about the page.

### CONFORMANCE:ERROR_PREFIX_FOREIGN {#conformance-error-prefix-foreign}

Cause. A code literal of a non-test `src` file has a prefix other than `gwen.errorPrefix`. A literal is the first argument of `new <X>Error(...)`, with `<X>` not empty (`new Error(...)` is not read), written as a string or as a template without substitution, and shaped `PREFIX:CODE` (`^[A-Z][A-Z0-9_]*:[A-Z][A-Z0-9_]*$`). One finding per literal, on its file and line; the message names both prefixes, and a framework prefix such as `CORE` is foreign too. It is also reported on `package.json`, on the line of `gwen.errorPrefix`, when that value equals the `gwen.errorPrefix` of a base listed in `gwen.extends` that is installed and whose `package.json` parses, or when it is a key of `GWEN_ERROR_NAMESPACES` owned by another package: the message names both packages. The check runs only when `gwen.errorPrefix` is set, and for profile `plugin` only. A test file, a rethrow of a caught error and a comparison such as `err.code === "X:Y"` are not read. Fix. Write every code of the package as `<errorPrefix>:<CODE>`, and set `gwen.errorPrefix` to a prefix that no base and no framework package uses.

### CONFORMANCE:ERROR_PREFIX_INVALID {#conformance-error-prefix-invalid}

Cause. `gwen.errorPrefix` is not a string, is empty, or does not match `^[A-Z][A-Z0-9_]*$`. One finding on `package.json`, on the line of the key; the message shows the value as JSON. The literals of `src` are not read while the value is invalid. The check runs only when `gwen.errorPrefix` is set, and for profile `plugin` only. Fix. Set `gwen.errorPrefix` to an upper-case name of your own, for example `"TINT"`.

### CONFORMANCE:EXPORTS_INVALID {#conformance-exports-invalid}

Cause. A string `exports` target must start with `./` and be a file inside the package. A target that is not a string, an array, an object, or `null` is rejected. `null` is skipped. `exports` missing, not an object, or empty is rejected, and so is a mix of subpath keys and condition keys. In a condition object, `types` must be first. `./internal`, `./internal/…`, and a key that starts with `./internal*` are rejected. Profile `plugin` also requires `.` and `./module`. A subpath pattern (`*`) is not existence-checked. Fix. Point each string target at a `./` file inside the package, keep `exports` a non-empty object of one shape, put `types` first, remove internal subpaths, and add `.` and `./module` for a plugin.

### CONFORMANCE:EXTENSION_ENTRY {#conformance-extension-entry}

Cause. A community package imports a package listed verbatim in `gwen.extends`, and the specifier is not `<base>/extension`. A segment `internal` or `wasm` stays `IMPORT_INTERNAL`, including in a `dist` file. A segment `dist` or `src` stays `IMPORT_DEEP`. The package root and any other subpath, including `<base>/testing`, `<base>/module`, `<base>/extension/sub` and `<base>/extension.js`, are `EXTENSION_ENTRY`. A test file may import the root and `<base>/testing`. In `dist`, only an internal specifier is reported. The base is a package name, not a framework package and not a forbidden package. An official package keeps `IMPORT_FOREIGN_PLUGIN`. One finding per import line. Fix. Import only `<base>/extension` from a base.

### CONFORMANCE:EXTENSION_OFFICIAL {#conformance-extension-official}

Cause. An official package (its name starts with `@gwenjs/` and it is not a framework package) lists at least one valid, unique package name other than its own in `gwen.extends`. One finding, on the `package.json` line of the `gwen.extends` key. The message names the package and each listed base. A community package, a framework package, an absent `gwen.extends`, an empty array, and a value that is not an array are accepted. An entry that is not a string, a repeated name, the package's own name, and a value that is not a package name are left out of that message. The check runs for both profiles. Fix. Remove `gwen.extends`. An official package names only plugins of its own package and framework plugins: use `requires.services` or `requires.optional` on schema contracts.

### CONFORMANCE:EXTENSION_PEER {#conformance-extension-peer}

Cause. A package name kept from `gwen.extends` (a valid, unique package name other than this package) is absent from `peerDependencies`, is also listed in `dependencies` or `optionalDependencies`, has a peer range that is not a usable semver range, or has no exact `devDependencies` pin inside that range. An absent peer is reported on the line of the `gwen.extends` element. A `dependencies` or `optionalDependencies` entry is reported on the line of that key. An unusable range (`*`, `x`, `X`, `x.x.x`, `>=0.0.0` or `>=0.0.0-0` after normalisation, an empty spec, `latest`, or a `workspace:`, `file:`, `link:` or `npm:` spec) is reported on the line of the peer key, and the pin is not checked. A usable range with no exact pin is reported on the line of the `gwen.extends` element. A pin that is not an exact version, or that does not satisfy the range (prerelease included), is reported on the line of the `devDependencies` key. One finding per base per problem. A section that is not an object is skipped. The check runs for profile `plugin` only. Fix. Declare the base in `peerDependencies` on a usable semver range, keep it out of `dependencies` and `optionalDependencies`, and pin an exact version inside that range in `devDependencies`.

### CONFORMANCE:FREE_NAME {#conformance-free-name}

Cause. A built script that `exports` reaches reads a name that an entry of the framework exports, and neither declares nor imports it. A game applies its auto-imports to its own sources only, and `gwenLibrary()` adds none, so the player gets a `ReferenceError`. One finding per name of the package, at its first use, by file path then position. A name that only a module of a satellite gives, such as `useInput` of `@gwenjs/input`, is not seen. The check runs for the profiles `plugin` and `kit`, only when `exports` has no finding. Fix. Write the import the hint gives in the source, and build the package again. A name that only a test entry exports has no import to write: remove the read.

### CONFORMANCE:HOOK_DYNAMIC_NAME {#conformance-hook-dynamic-name}

Cause. The name passed to `emit`, `callHook`, `callHookParallel`, or `callHookWith` is not a string literal, a template literal without substitution, or an identifier that names a `const` string literal of the same file, so the check cannot read it. One finding per call. A call through an alias (`const fire = engine.hooks.callHook`) is not an emit site and is not checked. Fix. Pass a string literal, or a `const` initialised with one, as the hook name.

### CONFORMANCE:HOOK_FOREIGN_NAMESPACE {#conformance-hook-foreign-namespace}

Cause. A name declared with `defineHooks` or in a `GwenRuntimeHooks` augmentation of `@gwenjs/schema`, or a name passed to an emit call, does not start with `<hookNamespace>:`. `hookNamespace` is `gwen.hookNamespace` in `package.json`. The check is skipped when that value is missing or invalid. Fix. Rename the hook to `<hookNamespace>:<action>`.

### CONFORMANCE:HOOK_NAMESPACE_INVALID {#conformance-hook-namespace-invalid}

Cause. `gwen.hookNamespace` is not a string, does not match `^[a-z][a-z0-9-]*$`, is one of the reserved core namespaces (`engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`), or is a framework namespace (`viewport`, `camera`, `physics`, `physics3d`). It is also reported when it is missing and the package declares or emits a hook. The format and reserved checks are one finding on `package.json` line 1. It is also reported when the value equals the `gwen.hookNamespace` of a base listed in `gwen.extends` that is installed and whose `package.json` parses: one finding per such base, on the same line, and the message names both. A base that cannot be resolved or parsed is left out of this comparison. Fix. Set `gwen.hookNamespace` to a lowercase name of your own, for example `"myplug"`, and do not reuse the hookNamespace of a base.

### CONFORMANCE:HOOK_RESERVED {#conformance-hook-reserved}

Cause. An emit call (`emit`, `callHook`, `callHookParallel`, `callHookWith`) uses a name whose namespace is reserved by the core (`engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`) or owned by a framework package (`viewport`, `camera`, `physics`, `physics3d`). Fix. Listen to that hook with `useHook`, and emit a hook from your own namespace.

### CONFORMANCE:HOOK_UNDECLARED {#conformance-hook-undeclared}

Cause. An emit call uses a name in the package namespace that no file of the package declares, neither with `defineHooks` nor in a `GwenRuntimeHooks` augmentation of `@gwenjs/schema`. The check is skipped when `gwen.hookNamespace` is missing or invalid. `runPluginConformance` also returns this code when a plugin emits at runtime a name it did not declare with `defineHooks` or a `GwenRuntimeHooks` augmentation. The same name from one factory is one finding. Names in the `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, and `service` namespaces (`packages/schema/src/runtime-hooks.ts:234`) and the framework namespaces (`packages/schema/src/runtime-hooks.ts:251`) are ignored here, because the static check owns them. A runtime undeclared emit into a framework namespace is a static finding only. An unexpected throw of the hooks check is also reported under this code, because the dispatch wrapper uses each check's own code (`packages/plugin-conformance/src/runtime/run-checks.ts:121`). Fix. Declare the hook with `defineHooks`, or add it to a `GwenRuntimeHooks` augmentation.

### CONFORMANCE:IMPORT_DEEP {#conformance-import-deep}

Cause. An import reaches past the public entries: a specifier `@gwenjs/<package>/dist/…`, a `dist` or `src` segment of a community base listed verbatim in `gwen.extends` (`<base>/dist/…`, `<base>/src/…`), a subpath that is not an entry of a framework package (for example `@gwenjs/core/nope`), a relative specifier that resolves outside the package root, or an absolute path or a `file:` URL. One finding per import line. In a test file, a subpath of `@gwenjs/plugin-conformance` other than `/runtime` and `/vitest` is also reported. A `src` segment of an `@gwenjs/*` package is not this code. Fix. Import a public entry of the framework package, keep relative imports inside the package, and import `<base>/extension` from a listed base.

### CONFORMANCE:IMPORT_FORBIDDEN_ENTRY {#conformance-import-forbidden-entry}

Cause. An import of a framework entry that a plugin may not use here: `@gwenjs/app`, `@gwenjs/vite`, `@gwenjs/physics2d`, `@gwenjs/physics3d` or `@gwenjs/physics3d-fracture` (any subpath), or a test-only entry (`@gwenjs/core/testing`, `@gwenjs/core/node`, `@gwenjs/renderer-core/testing`) imported from `src`. A test file may import the test-only entries: a `*.test.*` or `*.spec.*` file, or a file under `tests/`, `test/` or `__tests__/`, or a `*.setup.*` file at the package root. A test file may also import the root of `@gwenjs/app` and of `@gwenjs/vite` when `devDependencies` lists that package, to run a real build; a subpath of either, `src`, and a package that only `peerDependencies` or `dependencies` lists keep this code. Fix. Move the import to a test file, add `@gwenjs/app` or `@gwenjs/vite` to `devDependencies`, or use a runtime entry of the framework.

### CONFORMANCE:IMPORT_FOREIGN_PLUGIN {#conformance-import-foreign-plugin}

Cause. An import names another plugin: an `@gwenjs/*` package that is not a framework package, or a package of `node_modules` (looked up from the package root and its ancestors) whose `package.json` has `gwen.type` `"plugin"` or lists `@gwenjs/core` in `peerDependencies` or `dependencies`. Profile `kit` accepts a plugin. A kit (`gwen.type` `"kit"`) is foreign too: importing one is this code, for profile `plugin` and for profile `kit`. A package that is not installed, or whose `package.json` cannot be parsed, is not a plugin. In a test file, `@gwenjs/plugin-conformance`, `@gwenjs/plugin-conformance/runtime`, `@gwenjs/plugin-conformance/vitest`, `@gwenjs/plugin-conformance/drawing`, `@gwenjs/plugin-conformance/drawing-page`, `@gwenjs/plugin-conformance/hud`, `@gwenjs/plugin-conformance/hud-page`, `@gwenjs/plugin-conformance/clock`, `@gwenjs/plugin-conformance/clock-page`, `@gwenjs/plugin-conformance/backdrop` and `@gwenjs/plugin-conformance/backdrop-page` are not reported. A community package (a name outside `@gwenjs/`) that lists `<base>` verbatim in `gwen.extends` does not report `<base>/extension` under this code: other specifiers of that base are `EXTENSION_ENTRY`, `IMPORT_INTERNAL` or `IMPORT_DEEP`. `<base>` is a package name, not a framework package and not a forbidden package. An entry that is not a package name, such as `@gwenjs/camera2d/sub`, is not a base, so this code still applies when the installed package is a plugin. An official package keeps this code for a listed base. Fix. Share state through a service or a framework package. A community extension imports only `<base>/extension`.

### CONFORMANCE:IMPORT_INTERNAL {#conformance-import-internal}

Cause. A specifier `@gwenjs/<package>/internal`, or one with a `wasm` segment (`@gwenjs/core/wasm/light`), in `src`, in a test file, or bundled into `dist` (`.js`, `.mjs`, `.cjs`, `.d.ts`, `.d.mts` and `.d.cts` files). The same segments of a community base listed verbatim in `gwen.extends` (`<base>/internal`, `<base>/wasm`) are reported the same way, including when the file sits in `dist`. Imports, `export … from`, `import("…")`, `require("…")`, `import x = require("…")` and `import("…")` types are read (a dynamic import whatever follows its first argument). One finding per import line. Fix. Use a public entry of the framework package, or `<base>/extension` from a listed base.

### CONFORMANCE:IMPORT_NOT_PUBLIC {#conformance-import-not-public}

Cause. A name imported from a framework entry is not in the public API of that entry: a named import, a re-export (`export { x } from`), a default import of an entry with no default export, or a property read on a namespace import (`ns.name`, `ns["name"]`, `ns.Type`). A property read is skipped where an enclosing function, block, `for` or `catch` rebinds the name of the namespace. The names come from `FRAMEWORK_ENTRIES`, which is generated from the `public-api.snap.json` files of the framework (values and types). One finding per name, on the line of the name. The same code is reported for a name imported from `<base>/extension`, where `<base>` is a community package listed verbatim in `gwen.extends` and the base is installed with a `package.json` that parses. The public names are the values and the types exported by the types file of `exports["./extension"]` (`types`, then `types.import`, then `import`). A type-only named import is checked like a value import. A base that cannot be resolved, or whose `package.json` cannot be parsed, is not reported under this code. A file under `dist` is not checked for these names. When that types file is not on disk, one finding on the specifier line says the specifier declares the path, which is not built. When the `./extension` target names no types file and no import file, one finding on the specifier line says so. Fix. Use a name that the public entry exports.

### CONFORMANCE:IMPORT_UNDECLARED {#conformance-import-undeclared}

Cause. A file imports a framework package that `package.json` does not declare: in `src`, in `peerDependencies`; in a test file, in `peerDependencies` or `devDependencies`. A package listed only in `dependencies` is not declared. One finding per import line. Profile `kit` reports the same for a plugin that the kit imports. Its check `kit-entries` reports it too, once per entry and package, when the built `.js` or `.d.ts` of an entry reach a package that neither `peerDependencies` nor `dependencies` lists. Fix. Add the package to `peerDependencies`. For `kit-entries`, `dependencies` is accepted too.

### CONFORMANCE:INVALID_SPEC {#conformance-invalid-spec}

Cause. `checkPluginPackage` received a `profile` that is not `"plugin"`, `"package"`, `"framework"` or `"kit"`, a bad or empty `lockfileBase`, no `pnpm-lock.yaml` at the ref or in the package root, a `lockfileVersion` other than 9.0, or a git that cannot start. A bad `profile` returns this one finding and runs no check. Each lockfile case is one finding from the `lockfile` check, and the other checks still run. `runPluginConformance` also returns this code and an empty `checks` list when the runtime spec is invalid or the built package cannot be loaded, and it does not throw. `factories` must list at least one factory, and each `export` must be a non-empty string. `packageName` must be a non-empty string equal to the `name` of `<root>/package.json`, where `root` defaults to the process working directory. `frames`, when set, must be an integer greater than or equal to 1. `variant`, when set, must be `"light"`, `"physics2d"`, or `"physics3d"`. The same code is returned when `<root>/package.json` is absent, cannot be read, or is not valid JSON; when `exports` is not an object; when `exports["."].import` (and `exports["./module"].import` when that subpath is present) is not a non-empty `./` string that resolves to a file under the package root; when that target is outside the root or under `src`; or when a factory `export` is not exported by the built entry. `spec.bases`, when set, must be a list of objects, and each entry must have a non-empty string `packageName` and `export`. The loader resolves each `spec.bases` package from the package root and its ancestors, reads `exports["."].import`, and requires that export to be a function. A package outside the transitive closure of `gwen.extends` is this code, and so is a name in `gwen.extends` that has no `spec.bases` entry. The message names `factories`, the export, both package names, `frames` and the minimum 1, the three variants, `bases`, the package, the root, `gwen.extends`, or `spec.bases`, as the case is. The loader reads the built root entry only and does not read `<root>/src`. A `frameworkProviders` factory that throws, or whose plugin name is not in `FRAMEWORK_PLUGIN_NAMES`, is this code and `checks` stays empty. A `fixture` that throws is this code too. The `frames` check reports it, so `checks` lists the checks that ran. Fix. Pass `"plugin"`, `"package"`, `"framework"` or `"kit"` as `profile`. For the lockfile, pass a ref that holds `pnpm-lock.yaml` at the package root, commit the lockfile, and use lockfile v9. For a runtime spec, list at least one factory, set `packageName` to the package name, point `exports["."].import` at the built entry, and pass a `spec.bases` entry for every name in `gwen.extends`.

### CONFORMANCE:KIT_ENTRY {#conformance-kit-entry}

Cause. Profile `kit` only: the check `kit-entries` follows the relative imports of each code entry of `exports` in the build, when `exports` has no finding. The entry `.` loads an optional peer by static imports all the way, reaches `#gwen/visual` or `#gwen/hud` in its `.js`, or names an optional peer in its `.d.ts` (`import type`, `import("x").T`, `export … from`, `/// <reference types>`). `./module` loads an optional peer with a static import. An entry other than `.` and `./module` needs two optional peers or more with static imports. `./module` brings a required package (not `@gwenjs/core`, `kit`, `schema` or `math`) that no other entry imports, by a static `<package>/module` import or by the `package` of a slot. For the slots, the check imports the built `./module` and calls `modules()` with the default options, never `load`; a `./module` that cannot be imported, or a `modules()` that throws, is a finding. An `import()` of an optional peer is accepted. One finding per entry and package or contract, on the file that has the import. A package made a required peer and imported by game code is allowed: it is a human choice the check does not judge. Fix. Load the peer with `import()`, move the import or the type out of the entry, or make the peer required. Move the code that needs a renderer to another entry, such as `./look`. Give each entry one optional peer. Make a package that only `./module` brings an optional peer, and bring it with `optionalModule()`.

### CONFORMANCE:KIT_NAME {#conformance-kit-name}

Cause. Profile `kit` only, from the check `kit-names`: a name that a game shares lacks the prefix `<gwen.hookNamespace>:`. Read in every script file of `src` that is not a test file: the string literal given to a `define*` function imported from `#gwen/*` or an `@gwenjs/*` package, as first argument or as the `name` of a first object, under an alias or a namespace import too; the `name` that the factory of `definePlugin` or `defineRendererService` returns; the key of `engine.provide`, or of `provide` on the first parameter of a `setup`; `name` and `provides` of `addPlugin`. `gwen.provides` is read too. The name of a plugin may be the namespace alone. `defineAsset`, `defineCollisions`, `defineGwenModule`, `definePhysicsModule` and `definePrefab` are not read. A name that is not a literal is not seen, nor are the action keys of `defineInputSchema`. With no `gwen.hookNamespace`, no hook and at least one name, it is one finding on `package.json`. Fix. Write the name that the hint gives, and use it everywhere the old one was used. Set `gwen.hookNamespace` in `package.json` when it is missing.

### CONFORMANCE:LOCKFILE_DRIFT {#conformance-lockfile-drift}

Cause. With `lockfileBase` set, a third-party package in `pnpm-lock.yaml` (a name that does not start with `@gwenjs/`) was added, removed, or resolved to a different set of versions than in that git ref. The version is the text of a `packages:` or `snapshots:` key after the name and before the first `(`. One finding per name, on the first key in the new file; a removed package is reported on `<ref>:pnpm-lock.yaml`. Fix. Commit the updated `pnpm-lock.yaml` and review the third-party change, or pin the package. A stack install must move only `@gwenjs` packages.

### CONFORMANCE:MANIFEST {#conformance-manifest}

Cause. Profile `plugin` does not set `gwen.type` to `"plugin"`, or profile `kit` to `"kit"`, `license` is empty or missing, no LICENSE file is at the root, or `package.json` is missing, unreadable, or not valid JSON. A malformed `gwen.extends` is the same code, whatever the profile: the value is not an array (line of the key), an entry is not a string (line of that entry), a package name is listed twice (line of the later entry), the package lists its own name (line of that entry), or an entry is not a package name (line of that entry). A package name is an optional `@scope/` plus one segment, with no further `/`, no space and no uppercase. An absent field and an empty array are not findings. A malformed `gwen.provides` or `gwen.requires` is the same code, whatever the profile: `provides` is not an array (line of the key), an entry is not a non-empty string (line of that entry), a name is listed twice (line of the later entry), `requires` is not an object (line of the key), `requires` has a key other than `plugins`, `services` and `optional` (line of that key), or one of those three keys is not an array of non-empty names. An absent field, an absent key and an empty list are not findings, and the other keys directly under `gwen` are not read. A drift between that field and the plugin is the same code: with `gwen.type` equal to `"plugin"`, the `manifest-contract` runtime check compares `gwen.provides`, `gwen.requires.plugins`, `gwen.requires.services` and `gwen.requires.optional` with the union over every factory of `spec.factories`, as sorted lists with no duplicate (an absent key is an empty list, and `requires.plugins` is compared by plugin name). One finding per differing key, on the line of that key, else of `gwen`; when the static check reports a problem in `gwen.provides` or `gwen.requires`, no key is compared. One finding per problem. Fix. Set `gwen.type` and a non-empty `license`, add `LICENSE`, `LICENSE.md`, or `LICENSE.txt`, and write valid JSON. Write `gwen.extends` as an array of package names, for example `["fixture-base"]`. Write `gwen.provides` as an array of service keys and `gwen.requires` as an object with the keys `plugins`, `services` and `optional`, each an array of names listed once. For a drift, set each differing key to the list the finding prints.

### CONFORMANCE:MODULE_TYPES {#conformance-module-types}

Cause. A module file that imports the built `./module` and returns a call of it, options included, cannot emit its declarations with the TypeScript API: the type of the call cannot be named, such as TS2883 for a type of another declaration file, or TS4023 for a type that `module.d.ts` declares and does not export. A kit that brings the plugin does not build. One finding per type, on the `./module` line of `exports`; the message names the type. The peers of the package and `@gwenjs/kit` are resolved from its `node_modules`. A module with no option passes. The check runs for profile `plugin` only, when `exports` has no finding. Fix. Export the named type from the `./module` entry.

### CONFORMANCE:NOT_COMPILED {#conformance-not-compiled}

Cause. A built script that `exports` reaches (static and dynamic relative imports, patterns and `#` aliases included) was not compiled by `gwenLibrary()`: a name, a `deps` or an async context is missing, so the game gets them in its own sources only. One finding per package, on the first such file by path, with its first definitions. A `let` or `var` system or layout, and a `define*` function called through a variable, are reported even when `gwenLibrary()` built them. It is also reported when a built file needs the rule and `@gwenjs/vite` cannot be loaded. The check runs for the profiles `plugin` and `kit`, only when `exports` has no finding. Fix. Build the package with `gwenLibrary()` of `@gwenjs/vite`, declare with `const`, and call each imported `define*` function itself. When `@gwenjs/vite` is missing, run `pnpm add -D @gwenjs/vite`.

### CONFORMANCE:PEER_RANGE {#conformance-peer-range}

Cause. A framework package (a key of `FRAMEWORK_RANGES`) is listed in `dependencies` or `optionalDependencies` (any spec), or its `peerDependencies` spec is not exactly the range in `FRAMEWORK_RANGES` (strict string equality, no semver parsing). The linked group uses `CORE_RANGE`. `@gwenjs/math` may sit in `dependencies` or `optionalDependencies` at any spec; its peer must still be its own range. A section that is not an object is skipped. A spec that is not a string is shown with `JSON.stringify`. A package outside `FRAMEWORK_RANGES` is ignored. One finding per key, on the `package.json` line of the key. The check runs for profile `plugin` only, including when `exports` has a finding. Fix. Declare the package in `peerDependencies` on its `FRAMEWORK_RANGES` range, and pin it exactly in `devDependencies`. Move it out of `dependencies`, except `@gwenjs/math`.

### CONFORMANCE:PEER_UNUSED {#conformance-peer-unused}

Cause. A framework package (an own key of `FRAMEWORK_RANGES`) or a base listed in `gwen.extends` is listed in `peerDependencies` and no non-test script file of `src` uses it. A use is a module specifier read by the import scan (`import`, `export … from`, `import type`, `export type … from`, `import("…")`, `require("…")`) or a `declare module "<package>"` whose name is a string. A subpath such as `@gwenjs/kit/plugin` counts as `@gwenjs/kit`, and `<base>/extension` counts as a use of the base. A `declare module` in a non-test script of `src`, or in a `.d.ts`, `.d.mts` or `.d.cts` file under `src`, counts. A test-only import does not. A package that is neither a framework package nor a listed base is not reported. `src` is read only when the package declares such a peer. One finding per peer, on the `package.json` line of the key. The check runs for profile `plugin` only. Fix. Remove the package from `peerDependencies`, or import it from `src`.

### CONFORMANCE:PRIVATE_EXPORT {#conformance-private-export}

Cause. A value exported by a subpath of `exports` (any subpath listed there, public or not) starts with `_`. Names that start with `__` are not read. One finding per value, on the built types file. Fix. Rename the value without the underscore, or stop exporting it.

### CONFORMANCE:PUBLINT {#conformance-publint}

Cause. `publint --strict` reports a message, and warnings count as errors. The finding repeats the publint text and points at the line of the field in `package.json`. It is also reported when publint cannot pack or parse the package. The check runs only when `exports` has no finding. Fix. Change the field as the message says.

### CONFORMANCE:README_EXPORT_MISSING {#conformance-readme-export-missing}

Cause. A name listed in `public-api.snap.json` (a value or a type, of any subpath) is not written in the package `README.md` as a whole identifier: `readyState` does not mention `ready`. One finding per distinct name, for the first subpath that lists it. The name `default` is never required. A missing `README.md` is one finding, `README.md is missing`; a `README.md` that exists and cannot be read (for example, a directory) is one finding, `README.md cannot be read (<code>)`. The check reads the snapshot after a write and runs only when `exports` has no finding. Fix. Document the name in `README.md`, or stop exporting it.

### CONFORMANCE:RUNTIME_COMPOSABLE_CONTEXT {#conformance-runtime-composable-context}

Cause. A function export of the built root entry whose name matches `use` or `on` followed by a capital letter does not throw, when called with no arguments, an error whose `code` is a value of `GwenContextErrorCodes` (`packages/kit/src/context-errors.ts:14`) and whose `composable` equals that export name (`packages/kit/src/context-errors.ts:103`). The comparison reads `code` and `composable`. It does not use `instanceof`. An entry with no such export passes. The message names the export, and names both names when `composable` is another name. Fix. Throw that error from the export, with `composable` set to its name.

### CONFORMANCE:RUNTIME_DEV_WARNING {#conformance-runtime-dev-warning}

Cause. The engine logger recorded an entry at level `warn` or `error` during the run (`packages/schema/src/logger-structured.ts:2`). The message names that entry. `debug` and `info` are not reported. The engine's frame-budget warning is not counted: it reads the wall clock. The engine copies a bus event onto the logger (`packages/core/src/engine/engine-error-policy.ts:408`) with the same message and `payload.code` set to the event code. That copy is not a second finding. Fix. Remove the `warn` or `error` call.

### CONFORMANCE:RUNTIME_EXTENSION {#conformance-runtime-extension}

Cause. The check runs only when `spec.bases` is a non-empty list. For each factory it opens one engine per rule, and one more per direct base for RX4 and RX5. A direct base is a loaded `spec.bases` package named in this package's own `gwen.extends`. The comparison reads `code` and the error fields. It does not use `instanceof`. `usePlugin` is not used for the rules that read a rejection. RX1: with providers only, `engine.use` rejects with the dependency error code, the unmet list holds `{ kind: "plugin", name }` for every direct base plugin, and `getStats().plugins` equals the value before. RX2: after the providers and the bases, `engine.use` resolves and `plugins` equals that baseline plus the extension. RX3: after `use` then `unuse`, `hookListeners` and `plugins` equal the value before `use`, each direct base's `<namespace>:extension` `registrations` equals the value before, the base `provides` keys stay injectable, and one more frame is quiet. A throw from `unuse`, or an error event emitted during `unuse`, is one finding and the message names the thrown text. Later rules still run. RX4: `unuse` of each direct base, while the extension is installed, rejects with `CORE:PLUGIN_IN_USE` and `dependents` contains the extension. RX5: for each direct base, the bases are installed in `spec.bases` order and the copy replaces that base at its position. The copy's `extensionApi.major` is one higher, and `engine.use` of the extension rejects with `CORE:PLUGIN_EXTENSION_API_MISMATCH`. A later base whose install rejects is skipped and is not a finding. A throw from the copy's install is one finding and does not leave the check. When the extension's object entry for that base has `minor` greater than 0, a second copy uses that `minor` minus 1. A base plugin with no `extensionApi` is one finding. A message starts with `RX1`, `RX2`, `RX3`, `RX4`, or `RX5`. Fix. Declare each direct base as `{ name, extensionApi }`, dispose its registrations in `teardown`, and unuse the extension before the base.

### CONFORMANCE:RUNTIME_EXTENSION_API {#conformance-runtime-extension-api}

Cause. The check runs only when `package.json` `exports` has `"./extension"`. A package with that export and no `gwen.hookNamespace` is one finding. A factory qualifies when it declares `extensionApi` or its `provides` list holds `<hookNamespace>:extension`. At least one factory must qualify. For each qualifying factory, `extensionApi` must be set, `provides` must hold that key, and after `engine.use` the service `extensionApi` deep-equals the plugin `extensionApi` and `registrations` is 0. The message starts with `RB1`. Fix. Set `gwen.hookNamespace`, declare `extensionApi`, provide `<hookNamespace>:extension` in `setup`, and start with `registrations` at 0.

### CONFORMANCE:RUNTIME_FRAME_EVENT {#conformance-runtime-frame-event}

Cause. `engine.errors` emitted an event at level `warning`, `error`, or `fatal` during the frames, and the code was not `CORE:QUERY_PER_ENTITY_PATH`. The message names the event code, the event message, and the frame. A fatal event faults the engine, so the next `advance` throws (`packages/core/src/engine/engine-loop.ts:178`). That throw stays inside the check, and the event is the finding. The frame is the 1-based index of that `engine:update`: the third frame is 3. `engine.frameCount` during the hook is still the previous count, because `frameCompleted` runs after the hook (`packages/core/src/engine/engine-loop.ts:385`, `packages/core/src/engine/engine-loop.ts:427`, `packages/core/src/engine/engine-stats.ts:73`). Fix. Stop emitting that event, or lower its level below `warning`.

### CONFORMANCE:RUNTIME_MODULE {#conformance-runtime-module}

Cause. The check runs only when `package.json` `exports` has `"./module"`. A `./module` that fails to import, or whose default export is not an object, is one finding. The default export's `meta.name` is read the way `validateGwenModule` reads it (`packages/kit/src/define-module.ts:69`) and must equal the package name. `setup` is called with the module `defaults`, or `{}`, and a recording kit (`packages/schema/src/module.ts:193`): `addPlugin` records, `addAutoImports`, `addVitePlugin`, `extendViteConfig`, and `hook` are inert, and `options` is `{}`. A `setup` that throws is one finding, and the message names the check and the thrown text. Each recorded value must be a plain object (`packages/app/src/app.ts:427`) with string `src` equal to the package name (`packages/app/src/app.ts:428`), no function value (`packages/app/src/app.ts:351`), and string `export` naming one entry of `spec.factories`. A plugin instance (`name` and `setup`) is one finding. The message names the package and the observed value. When the recorded declaration has its own `name` key, that value must equal the plugin name of the factory named by `export`, and a difference is one finding. The read is untyped: a `name` key that is absent is not compared (`packages/schema/src/module.ts:162`). `provides` is not compared by this check. A `requires` key on the declaration is compared under `RUNTIME_REQUIRES`. Fix. Set `meta.name` to the package name, pass `addPlugin` a declaration `{ src, export }` for a factory of this package, and set `name` to that factory's plugin name when the key is present.

### CONFORMANCE:RUNTIME_OPTIONS {#conformance-runtime-options}

Cause. A factory sets `invalidOptions`. `frameworkProviders` are installed first. `engine.use` must reject with `CORE:PLUGIN_OPTIONS_INVALID`. An install that resolves is one finding. A rejection with another code is one finding, and the message names that code and the thrown text. A throw while the factory is built with those options is one finding. The message names the export and the thrown text. The check does not run when `invalidOptions` is absent. Fix. Reject those options from `definePlugin`'s `options.validate` before `setup`.

### CONFORMANCE:RUNTIME_PER_ENTITY_PATH {#conformance-runtime-per-entity-path}

Cause. A frame emitted `CORE:QUERY_PER_ENTITY_PATH` (`packages/core/src/engine/engine-errors.ts:344`). The message names `context.api` and `context.phase`, for example `Query.each` and `engine:update` (`packages/core/src/engine/engine-internals.ts:154`). This code is dev-only: `warnPerEntityPath` does nothing when `__GWEN_DEV__` is false (`packages/core/src/engine/engine-internals.ts:143`). A system hook triggers the warning (`packages/core/src/context/scope.ts:125`, `packages/core/src/engine/engine-internals.ts:146`). So does a plugin's own `engine:before-update`, `engine:update` or `engine:after-update` hook, when `setup` sets it with `engine.hooks.hook` on its `engine` argument (`packages/core/src/engine/plugin-registry.ts:733`), or with `useHook` before its first `await` (`packages/core/src/hooks/use-hook.ts:85`, `packages/core/src/context/scope.ts:130`). A handler that such a hook calls synchronously logs too, because it runs inside that hook. A hook set on the real engine with `useEngine().hooks.hook`, a `useHook` call after the first `await` in `setup`, an actor hook and `engine:render` are not reported. A system the package exports as a normal factory is covered. The same event is not also reported as `RUNTIME_FRAME_EVENT`. Fix. Iterate the query by chunk (`for (const chunk of query)`).

### CONFORMANCE:RUNTIME_PROVIDES {#conformance-runtime-provides}

Cause. `frameworkProviders` are installed, then `engine.use`, on one engine per factory. A provide rejection, including a duplicate service, is one finding. The message includes the engine's provide error code. A dependency rejection is not this code. A plugin that provides every declared key passes, and so does a plugin with no `provides`. Fix. Provide every declared key in `setup`, and declare every key you provide.

### CONFORMANCE:RUNTIME_REENTRY {#conformance-runtime-reentry}

Cause. `use`, then `unuse`, then `use` again does not resolve. The message includes the text thrown by that second `use`. When the first `use` rejects, this check stays silent. Fix. Make `setup` succeed on a second install after `unuse`.

### CONFORMANCE:RUNTIME_REMOVE_LEAK {#conformance-runtime-remove-leak}

Cause. After `unuse(name)`, a `provides` key is still injectable, or `hookListeners` or `plugins` is not the baseline read after `frameworkProviders` and before `use` (`packages/core/src/engine/gwen-engine.ts:571`). The message for extra listeners is `plugin "<name>" left 2 hook listeners after unuse (baseline 14, after 16)`. A listener registered on the real engine (`useEngine()` during `setup`, `packages/core/src/engine/plugin-registry.ts:310`) is not removed: only a hook registered through the setup proxy is tracked (`packages/core/src/engine/plugin-registry.ts:727`, `packages/core/src/engine/hook-tracker.ts:27`). A `provide` on that same real engine is not removed (`packages/core/src/engine/gwen-engine.ts:238`). A plugin that installs a system from `setup` is reported here and by `RUNTIME_REQUIRES`: the system is itself a plugin (`packages/core/src/system/runtime/define-system.ts:266`) and `unuse` of the parent leaves it (`packages/camera-core/src/camera-core-plugin.ts:70`, `packages/core/src/engine/plugin-registry.ts:445`). One more frame is advanced at `1/60`. A bus event at `warning`, `error`, or `fatal`, or a logger entry at `warn` or `error`, from `unuse` through that frame is a finding. A logger copy of a bus event is not a second finding (`packages/core/src/engine/engine-error-policy.ts:407`). Fix. Register hooks and `provide` on the `engine` argument of `setup`, and export a system as its own factory.

### CONFORMANCE:RUNTIME_REQUIRES {#conformance-runtime-requires}

Cause. `frameworkProviders` are installed, then a sibling factory of this package when `requires.plugins` names it, then `engine.use`. The installed plugins must be that baseline plus the plugin name. Any other installed name is a hidden install, and the message lists the installed plugins. A `use` rejection that is not the engine dependency code and not a provide code is one finding, and the message carries the engine code, when there is one, and the thrown text. When that dependency error names no entry this check still allows, the check stays silent. A community plugin (`official` false, or a `packageName` outside `@gwenjs/` when `official` is absent) ignores `requires.plugins` names that are neither of this package nor framework names. An official plugin may name another factory of the same package. An official plugin that names anything else is one finding. A plugin that installs its own system from `setup` is reported: `CameraCorePlugin` does this with `CameraSystem` (`packages/camera-core/src/camera-core-plugin.ts:70`, `packages/camera-core/src/camera-system.ts:36`), and that system is itself a plugin (`packages/core/src/system/runtime/define-system.ts:266`). An official plugin counts a `requires.plugins` object entry `{ name, extensionApi }` by `name`, the same way it counts a string. `requirement-form` runs only when `spec.bases` is non-empty. A string entry that names a base plugin is one finding, and the message says object form. A package listed in `gwen.extends` with no `requires.plugins` entry that names it is one finding, and the message names that package. When a module declaration has its own `requires` key, that value must equal the instance `requires` by a structural comparison that ignores key order, and a difference is one finding. A `requires` key that is absent is not compared. Fix. Declare the hard requirement, pass framework plugins in `frameworkProviders`, export a system as its own factory, and name a base with `{ name, extensionApi }`.

### CONFORMANCE:RUNTIME_SHAPE {#conformance-runtime-shape}

Cause. The export is not a function, the factory throws, the return is not a plugin, or the return has an own key that is not in `GWEN_PLUGIN_KEYS` (read from `@gwenjs/schema`). The message names the package and the export, and names the key when one is outside that list, for example `onUpdate`. One finding per offending factory. Other checks stay silent for that export. Fix. Export a function that returns a plugin, and remove that key. A frame hook belongs on a system or an actor, not on the plugin object.

### CONFORMANCE:RUNTIME_TEARDOWN {#conformance-runtime-teardown}

Cause. After `engine.stop()` (`packages/core/src/engine/gwen-engine.ts:248`), `hookListeners` is above the baseline from before `use`, a plugin name was added past that baseline, or a `provides` key is still injectable. An extra plugin name is one finding, and the message lists the baseline and the plugins after `stop`. `stop` runs `teardownAll` (`packages/core/src/engine/gwen-engine.ts:277`, `packages/core/src/engine/plugin-registry.ts:461`) and then `clearHooks` (`packages/core/src/engine/gwen-engine.ts:278`, `packages/core/src/engine/hook-tracker.ts:36`), including plugins installed as `frameworkProviders`, so the count can be lower than that baseline. It does not call `removeAllHooks` (`packages/core/src/engine/hook-dispatch.ts:254`). A listener or `provide` on the real engine from `useEngine()` therefore stays (`packages/core/src/engine/gwen-engine.ts:238`). `getStats()` stays readable after `stop` (`packages/core/src/engine/gwen-engine.ts:571`). Fix. Register hooks and `provide` on the `engine` argument of `setup`.

### CONFORMANCE:RUNTIME_TWO_ENGINES {#conformance-runtime-two-engines}

Cause. Two engines each install a new factory instance, and `tryInject` returns the same object for a `provides` key, or `unuse` on the first engine drops a key or the plugin of the second engine. The second engine then advances one frame. A shared service message names the key. A plugin that did not stay uses `lost "<name>" on the other engine`, and that message does not name a service key. When the first `use` rejects, this check stays silent. A hook that throws on that frame is one finding (`CORE:PLUGIN_RUNTIME_ERROR`), and the message includes the thrown text. Other events on that frame stay with the frames check. A logger copy of that event is not a second finding (`packages/core/src/engine/engine-error-policy.ts:407`). Fix. Create the service inside `setup`, so each engine holds its own object.

### CONFORMANCE:SIDE_EFFECTS {#conformance-side-effects}

Cause. `sideEffects` of `package.json` is not `false` or a list of files, or a real bundle disproves it. For each code entry of `exports`, a file that only imports the entry is bundled with the Vite of the package's `vitest`; `#gwen/*` and other packages stay external. The bundle may keep code of the listed files only (globs included), and no code of the package with `false`. One finding per entry, naming it. It is also reported when the entry cannot be bundled. `false` lets a bundler drop an import even when the package is not pure: the check reads the bundle and claims no more. The check runs for profiles `plugin` and `kit`, when `exports` has no finding. Profile `kit` also refuses a kept `define*`: each code entry but `./module` is bundled a second time without trusting `sideEffects`, and each call of a `define*` of `#gwen/*` or `@gwenjs/*` that runs on import and stays is one finding per entry and call, in a listed file too; `defineGwenModule` is not one. The bundle decides, not the annotation: an annotated call that the bundler drops passes, one that another effect keeps does not. A call written inside a function is not read, even when a top-level call runs that function. Fix. Set `sideEffects` to `false`, or to the files that must run on import, and move other top-level effects into functions. For a kept `define*`, write `/* @__PURE__ */` before the call: listing the file does not excuse it.

### CONFORMANCE:SNAPSHOT_MISMATCH {#conformance-snapshot-mismatch}

Cause. `public-api.snap.json` disagrees with the built types of `exports`: a value, a type or a subpath is in one and not in the other, or the file is missing, is not valid JSON, or has an invalid shape. The file lists, per subpath, the sorted `values` and `types`, in the gwen format. A subpath whose module entry is not built (its `types` file, else its `types.import` file, else its `import` file) is one finding. A subpath whose target names none of these files (for example `{ "default": "./dist/x.js" }`, a nested condition, or an array) is one finding too: `subpath "." declares no types or import file`. A `null` target blocks the subpath and is skipped. A target that is not a module entry (a `.wasm`, a `.css`) or a pattern (`./x/*`) is never required. The check reads the package and writes nothing, unless `--write` (CLI) or `write: true` (`checkPluginPackage`, `checkSnapshot`) is given: the file is then rewritten from the build before it is compared, in the gwen layout (2-space JSON, final newline, names sorted), and it is left untouched when it already holds the same names. The keys keep the order of the old file, a new subpath follows in `exports` order, and a subpath no longer in `exports` is dropped; with no old file the keys are in `exports` order. The file is replaced through a temp file, so a failed write keeps the old one; a write that fails is one finding, `public-api.snap.json cannot be written (<code>)`. A subpath whose target is not a module entry keeps its old entry. Nothing is written, and the findings are those of a read, while a subpath is not built or declares no types or import file, while `exports` names no subpath, or while the snapshot exists and cannot be read. `PRIVATE_EXPORT` is still reported after a write. In `checkPluginPackage`, it runs only when `exports` has no finding; `checkSnapshot` does not run the `exports` check. A snapshot file that exists but cannot be read (for example, a directory) is reported as `cannot be read (<code>)`, not as missing, with or without `--write`. Fix. Build the package, then run `gwen-conformance check --write` to update `public-api.snap.json`, or change the export.

### CONFORMANCE:TEST_MOCKS_FRAMEWORK {#conformance-test-mocks-framework}

Cause. A test file calls `mock` or `doMock` of `vi` with an `@gwenjs/` package other than the package itself, or `vitest.config.*` or `vite.config.*` at the package root has a `resolve.alias` or `test.alias` entry whose key is such a specifier (a string, a computed string, or a regular expression that starts with `@gwenjs/`; object and array forms are read). Test files are `*.test.*` and `*.spec.*` files, files under `tests`, `test` or `__tests__`, and `*.setup.*` files at the package root. Fix. Use the real package. To get an engine, boot one with `createRealEngine` from `@gwenjs/core/testing`, and remove the alias.
<!-- errors-table:end CONFORMANCE -->
