// @generated
import { CoreErrorCodes } from "@gwenjs/schema";
export { CoreErrorCodes };

export const ActorErrorCodes = {
  /** An actor api was read inside an open chunk loop before its factory ran. An actor spawned in an open chunk loop runs its factory and `onStart` when the outermost loop closes. Until then these readers throw, and the message names the actor: the `api` of a `placeActor` or `useChildren().add` handle, a public method called through `useActor`, `useActor(Def).getAll()` and `[...useActor(Def)]`, and `useActorQuery`. `useActor(Def).get()` returns `undefined` instead. While the outermost loop runs the deferred factories, `getAll()`, the iterator and `useActorQuery` skip an instance whose factory has not returned: a deferred factory or an `onStart` does not throw there, it does not list its own instance or a later sibling. */
  SPAWN_PENDING: "CORE:ACTOR_SPAWN_PENDING",
  PLUGIN_NOT_READY: "CORE:ACTOR_PLUGIN_NOT_READY",
  NO_LIVE_INSTANCE: "CORE:ACTOR_NO_LIVE_INSTANCE",
  CIRCULAR_OWNERSHIP: "CORE:ACTOR_CIRCULAR_OWNERSHIP",
} as const;

export const ENGINE_CODES = [CoreErrorCodes.HISTORY_BUFFERS_UNAVAILABLE, CoreErrorCodes.QUERY_CAPACITY_EXCEEDED, CoreErrorCodes.ENTITY_LIMIT_REACHED, CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED, CoreErrorCodes.COMPONENT_TYPE_IN_USE, CoreErrorCodes.INVALID_PARENT, CoreErrorCodes.INVALID_MAX_ENTITIES, CoreErrorCodes.BUFFER_LENGTH_MISMATCH, CoreErrorCodes.INVALID_SHARED_BUFFER, CoreErrorCodes.ENTITY_NOT_ALIVE, CoreErrorCodes.COMPONENT_WRITE_REJECTED, CoreErrorCodes.COMPONENT_LAYOUT_INVALID, CoreErrorCodes.ARCHETYPE_LIMIT_REACHED, CoreErrorCodes.QUERY_INVALID, CoreErrorCodes.STORAGE_INCONSISTENT] as const;
