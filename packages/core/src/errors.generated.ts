// @generated
import { CoreErrorCodes } from "@gwenjs/schema";
export { CoreErrorCodes };

export const ActorErrorCodes = {
  /** An actor api was read inside an open chunk loop before its factory ran. An actor spawned in an open chunk loop runs its factory and `onStart` when the outermost loop closes. Until then these readers throw, and the message names the actor: the `api` of a `placeActor` or `useChildren().add` handle, a public method called through `useActor`, `useActor(Def).getAll()` and `[...useActor(Def)]`, and `useActorQuery`. `useActor(Def).get()` returns `undefined` instead. While the outermost loop runs the deferred factories, `getAll()`, the iterator and `useActorQuery` skip an instance whose factory has not returned: a deferred factory or an `onStart` does not throw there, it does not list its own instance or a later sibling. */
  SPAWN_PENDING: "CORE:ACTOR_SPAWN_PENDING",
  PLUGIN_NOT_READY: "CORE:ACTOR_PLUGIN_NOT_READY",
  NO_LIVE_INSTANCE: "CORE:ACTOR_NO_LIVE_INSTANCE",
  CIRCULAR_OWNERSHIP: "CORE:ACTOR_CIRCULAR_OWNERSHIP",
  /** `spawn()` / `spawnOnce()` of a `useActor()` handle, `acquire()` of a pool, `spawn()` of a `usePrefab()` handle, `useChildren().add()` or `load()` of a layout was called after the scope that made the handle (or every scope that asked for the pool) was disposed (`reason` `"disposed"`), or while it is asleep under another scene (`reason` `"asleep"`). The message names the scope. For a pool, the refusal comes only when no scope that asked for it is live: one awake owner is enough. `init` does not run; nothing is created. */
  SPAWN_AFTER_SCOPE_END: "CORE:ACTOR_SPAWN_AFTER_SCOPE_END",
} as const;

export const SpawnErrorCodes = {
  /** `set(Component, patch)` or `set.row(Component)` inside a prefab `init` got a component the prefab does not hold. The types refuse it; untyped JavaScript or a cast reaches the check. At a spawn, the message names the component and the components the prefab holds, and nothing is created. In a pool reuse, `init` wrote a component the slot no longer has, because a previous life removed it: the message names the first one in prefab order, nothing is written and the slot is kept. */
  PREFAB_SET_UNKNOWN_COMPONENT: "CORE:PREFAB_SET_UNKNOWN_COMPONENT",
  /** A prefab `init` returned a promise (dev builds), or its `set` was called after `init` returned (all builds). `init` runs before the entity exists and must be synchronous. Nothing is created for the promise case. */
  PREFAB_INIT_ASYNC: "CORE:PREFAB_INIT_ASYNC",
  /** A prefab `init` called `set.at3d(x, y, z)` where no 3D pose can be written: on a `physics2d` engine, which has no 3D transform, or, for now, in a pool reuse or a hot swap on any engine (the message names `physics2d` there too). `init` throws: a spawn creates nothing, a pool reuse writes nothing and keeps the slot, a hot swap does not add the gained component. */
  SPAWN_POSE_3D_UNAVAILABLE: "CORE:SPAWN_POSE_3D_UNAVAILABLE",
} as const;

export const ENGINE_CODES = [CoreErrorCodes.HISTORY_BUFFERS_UNAVAILABLE, CoreErrorCodes.QUERY_CAPACITY_EXCEEDED, CoreErrorCodes.ENTITY_LIMIT_REACHED, CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED, CoreErrorCodes.COMPONENT_TYPE_IN_USE, CoreErrorCodes.INVALID_PARENT, CoreErrorCodes.INVALID_MAX_ENTITIES, CoreErrorCodes.BUFFER_LENGTH_MISMATCH, CoreErrorCodes.INVALID_SHARED_BUFFER, CoreErrorCodes.ENTITY_NOT_ALIVE, CoreErrorCodes.COMPONENT_WRITE_REJECTED, CoreErrorCodes.COMPONENT_LAYOUT_INVALID, CoreErrorCodes.ARCHETYPE_LIMIT_REACHED, CoreErrorCodes.QUERY_INVALID, CoreErrorCodes.STORAGE_INCONSISTENT] as const;
