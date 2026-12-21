// @generated
/** The name is not `namespace:action` (`reason` `"format"`), or `emit` / a plugin `engine.hooks.callHook*` used a reserved namespace (`reason` `"reserved"`): `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`. */
export const HOOK_NAME_INVALID = "CORE:HOOK_NAME_INVALID";
/** `introspection.entities(page)` got a request outside its bounds: `page` is not an object, `offset` is not a safe integer of 0 or more, or `limit` is not a safe integer from 1 to `limits.maxPageSize` (default 1000). The message names the field, the value received and the page cap. The request is never clamped. */
export const INTROSPECTION_PAGE_INVALID = "CORE:INTROSPECTION_PAGE_INVALID";
/** Dev builds only. `lookup.columns` of `useComponentLookup` was read after the entity storage changed since the last `locate` that found a row: a component was gained or lost (this includes spawning with components and destroying an entity that has some), or an entity was put to sleep or woken. A component of any type counts, not only the one you look up. The cursor still points at views taken before that change. While a chunk loop is open a queued change does not count; once the loop closes it is applied, and `columns` is stale until the next `locate`. A wasm memory growth with no such change is not detected: call `locate` again after anything that can grow memory. */
export const COMPONENT_LOOKUP_STALE = "CORE:COMPONENT_LOOKUP_STALE";
/** The call is outside `defineSystem()`, `defineActor()`, `defineScene()`, `plugin setup()`, or `engine.run()`. */
export const OUTSIDE_ENGINE_CONTEXT = "CORE:OUTSIDE_ENGINE_CONTEXT";
/** `transform_history_commit` or `transform3d_history_commit` could not allocate its two history buffers on the first commit. Their size grows with `maxEntities`; the size overflowed or the memory reservation failed. The message is `history buffers cannot be allocated`. Nothing is stored. Through a WASM surface the error is a `GwenWasmError`. */
export const HISTORY_BUFFERS_UNAVAILABLE = "CORE:HISTORY_BUFFERS_UNAVAILABLE";
/** The call is outside `defineActor()`, `plugin setup()`, or `withCleanup()`. */
export const OUTSIDE_CLEANUP_CONTEXT = "CORE:OUTSIDE_CLEANUP_CONTEXT";
/** The `transform:2d` or `transform:3d` reader rejected a call. `GwenTransformRefError.reason` names the case: `dead-entity` (`track` of an entity that is not alive), `foreign-engine` (`read` of a ref tracked on another engine, or by the other reader), or `engine-stopped` (`track` after the engine stopped). */
export const TRANSFORM_REF_INVALID = "CORE:TRANSFORM_REF_INVALID";
/** `computeSchemaLayout` found a numeric field whose `read` or `write` is not an accessor of its type: one of `getInt32`, `getUint32`, `getFloat32`, `getFloat64` for `read`, and its twin `setInt32`, `setUint32`, `setFloat32`, `setFloat64` for `write`. The message names the field and the accessor. It is thrown when the layout is computed, before any value is written. */
export const SCHEMA_DESCRIPTOR_UNKNOWN = "CORE:SCHEMA_DESCRIPTOR_UNKNOWN";
export const INVALID_CHUNK_SIZE = "CORE:INVALID_CHUNK_SIZE";
export const INVALID_ENTITY_ID = "CORE:INVALID_ENTITY_ID";
export const LAYOUT_DISPOSE_FAILED = "CORE:LAYOUT_DISPOSE_FAILED";
export const LAYOUT_HANDLE_NOT_SPAWNED = "CORE:LAYOUT_HANDLE_NOT_SPAWNED";
export const LAYOUT_LOAD_FAILED = "CORE:LAYOUT_LOAD_FAILED";
export const ACTOR_POOL_EXHAUSTED = "CORE:ACTOR_POOL_EXHAUSTED";
export const INVALID_COMPONENT_SCHEMA = "CORE:INVALID_COMPONENT_SCHEMA";
export const DEFINITION_INCOMPLETE = "CORE:DEFINITION_INCOMPLETE";
export const INVALID_COMPONENT_TYPE = "CORE:INVALID_COMPONENT_TYPE";
export const SCENE_PRELOAD_FAILED = "CORE:SCENE_PRELOAD_FAILED";
export const FRAME_LOOP_ERROR = "CORE:FRAME_LOOP_ERROR";
export const PLUGIN_SETUP_ERROR = "CORE:PLUGIN_SETUP_ERROR";
export const PLUGIN_RUNTIME_ERROR = "CORE:PLUGIN_RUNTIME_ERROR";
export const WASM_LOAD_ERROR = "CORE:WASM_LOAD_ERROR";
export const WASM_TIMEOUT = "CORE:WASM_TIMEOUT";
export const WASM_PANIC = "CORE:WASM_PANIC";
export const QUERY_CAPACITY_EXCEEDED = "CORE:QUERY_CAPACITY_EXCEEDED";
export const ENTITY_LIMIT_REACHED = "CORE:ENTITY_LIMIT_REACHED";
export const COMPONENT_TYPE_LIMIT_REACHED = "CORE:COMPONENT_TYPE_LIMIT_REACHED";
export const COMPONENT_TYPE_IN_USE = "CORE:COMPONENT_TYPE_IN_USE";
export const INVALID_PARENT = "CORE:INVALID_PARENT";
export const INVALID_MAX_ENTITIES = "CORE:INVALID_MAX_ENTITIES";
export const BUFFER_LENGTH_MISMATCH = "CORE:BUFFER_LENGTH_MISMATCH";
export const WASM_MODULE_REGION_TOO_SMALL = "CORE:WASM_MODULE_REGION_TOO_SMALL";
export const WASM_MODULE_REGION_INVALID = "CORE:WASM_MODULE_REGION_INVALID";
export const INVALID_SHARED_BUFFER = "CORE:INVALID_SHARED_BUFFER";
export const ENTITY_NOT_ALIVE = "CORE:ENTITY_NOT_ALIVE";
export const COMPONENT_WRITE_REJECTED = "CORE:COMPONENT_WRITE_REJECTED";
export const UNCAUGHT_ERROR = "CORE:UNCAUGHT_ERROR";
export const UNHANDLED_REJECTION = "CORE:UNHANDLED_REJECTION";
export const ERROR_HANDLER_FAILED = "CORE:ERROR_HANDLER_FAILED";
export const MEMORY_VIEW_INVALID = "CORE:MEMORY_VIEW_INVALID";
export const MEMORY_VIEW_DETACHED = "CORE:MEMORY_VIEW_DETACHED";
export const WASM_NOT_INITIALIZED = "CORE:WASM_NOT_INITIALIZED";
export const WASM_VARIANT_MISMATCH = "CORE:WASM_VARIANT_MISMATCH";
export const SHARED_BUFFER_ALLOC_FAILED = "CORE:SHARED_BUFFER_ALLOC_FAILED";
export const SHARED_MEMORY_INVALID_SIZE = "CORE:SHARED_MEMORY_INVALID_SIZE";
export const SHARED_MEMORY_EXHAUSTED = "CORE:SHARED_MEMORY_EXHAUSTED";
export const SHARED_MEMORY_SENTINEL_OVERWRITE = "CORE:SHARED_MEMORY_SENTINEL_OVERWRITE";
export const WASM_MODULE_ABI_MISMATCH = "CORE:WASM_MODULE_ABI_MISMATCH";
export const ADVANCE_REENTRANT = "CORE:ADVANCE_REENTRANT";
export const INVALID_STATE_TRANSITION = "CORE:INVALID_STATE_TRANSITION";
export const WASM_MODULE_NO_MEMORY = "CORE:WASM_MODULE_NO_MEMORY";
export const WASM_REGION_NOT_FOUND = "CORE:WASM_REGION_NOT_FOUND";
export const WASM_CHANNEL_NOT_FOUND = "CORE:WASM_CHANNEL_NOT_FOUND";
export const WASM_MODULE_NOT_FOUND = "CORE:WASM_MODULE_NOT_FOUND";
export const COMPONENT_LAYOUT_INVALID = "CORE:COMPONENT_LAYOUT_INVALID";
export const ARCHETYPE_LIMIT_REACHED = "CORE:ARCHETYPE_LIMIT_REACHED";
export const QUERY_INVALID = "CORE:QUERY_INVALID";
export const QUERY_PER_ENTITY_PATH = "CORE:QUERY_PER_ENTITY_PATH";
export const STORAGE_INCONSISTENT = "CORE:STORAGE_INCONSISTENT";
export const INVALID_CONFIG = "CORE:INVALID_CONFIG";
export const PLUGIN_NOT_FOUND = "CORE:PLUGIN_NOT_FOUND";
export const PLUGIN_DEPENDENCY_MISSING = "CORE:PLUGIN_DEPENDENCY_MISSING";
export const PLUGIN_INVALID_SHAPE = "CORE:PLUGIN_INVALID_SHAPE";
export const PLUGIN_IN_USE = "CORE:PLUGIN_IN_USE";
export const PLUGIN_EXTENSION_API_MISMATCH = "CORE:PLUGIN_EXTENSION_API_MISMATCH";
export const PLUGIN_OPTIONS_INVALID = "CORE:PLUGIN_OPTIONS_INVALID";
export const PLUGIN_PROVIDE_DUPLICATE = "CORE:PLUGIN_PROVIDE_DUPLICATE";
export const PLUGIN_PROVIDE_UNDECLARED = "CORE:PLUGIN_PROVIDE_UNDECLARED";
export const PLUGIN_PROVIDE_MISSING = "CORE:PLUGIN_PROVIDE_MISSING";
export const TWEEN_POOL_EXHAUSTED = "CORE:TWEEN_POOL_EXHAUSTED";
export const WASM_GLUE_MISMATCH = "CORE:WASM_GLUE_MISMATCH";
export const WASM_ABI_MISMATCH = "CORE:WASM_ABI_MISMATCH";
export const ENGINE_DISPOSED = "CORE:ENGINE_DISPOSED";
export const WASM_CAPACITY_EXHAUSTED = "CORE:WASM_CAPACITY_EXHAUSTED";
export const INVALID_ENGINE = "CORE:INVALID_ENGINE";
export const ENGINE_LOCAL_REENTRANT = "CORE:ENGINE_LOCAL_REENTRANT";
/** A navigation named a scene that is not registered. */
export const SCENE_UNKNOWN = "CORE:SCENE_UNKNOWN";
/** `replace` (or a guard redirect) targeted a scene declared with `overlay`. */
export const SCENE_REPLACE_OVERLAY = "CORE:SCENE_REPLACE_OVERLAY";
/** A navigation asked inside `onEnter` or `onExit` was awaited there. It runs after that handler ends, so the await would never end. */
export const SCENE_NAV_AWAIT_IN_HANDLER = "CORE:SCENE_NAV_AWAIT_IN_HANDLER";
/** A scene sets both `keepAlive` and `overlay`. */
export const SCENE_KEEPALIVE_OVERLAY = "CORE:SCENE_KEEPALIVE_OVERLAY";
/** `canEnter` guards redirected more than 8 times in one navigation. */
export const SCENE_GUARD_LOOP = "CORE:SCENE_GUARD_LOOP";
/** `spawn()` or `spawnOnce()` of a `useActor()` handle, `acquire()` of a pool, `load()` of a layout, or a `useLayout()` that loads at once, was called while a scene factory ran. The actors of a scene are installed after its factory ran. The message names the scene. */
export const SCENE_SPAWN_IN_FACTORY = "CORE:SCENE_SPAWN_IN_FACTORY";
/** A feature was used while its build flag is off. */
export const FEATURE_DISABLED = "CORE:FEATURE_DISABLED";
