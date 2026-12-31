import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import type { EntityId } from "../../engine/engine-api";
import type { ActorInstance, ActorPlugin } from "./types";
import { createEngineLocal } from "../../engine/engine-local";
import { ContextSlot } from "../../engine/context-slot";
import { GwenScope } from "../../context/scope.js";
import { endActorsOnDestroy } from "./end-actor";
import type { GwenPluginEngine } from "@gwenjs/schema";
import type { ActorContext } from "./define-actor";

/**
 * Slot containing the active actor context, or `null` when no factory is running.
 * Updated atomically via {@link ContextSlot.run}.
 * @internal
 */
export const _actorCtx = /* @__PURE__ */ new ContextSlot<ActorContext>();

/**
 * Maps ActorInstance to its GwenScope for cleanup during despawn.
 * @internal
 */
export const _actorScopes = new WeakMap<ActorInstance<unknown>, GwenScope>();

/** `useSelf()` asking its pool. `false` once that installation is removed. @internal */
export type SelfRelease = (id: EntityId) => boolean;

/** Set by a pool around one spawn, which takes it first: a nested spawn is not pooled. @internal */
export const _spawningPool: { release?: SelfRelease | undefined } = {};

/** The pool of each pooled instance, known from its factory on. @internal */
export const _poolOf = /* @__PURE__ */ new WeakMap<object, SelfRelease>();

export interface ActorTables {
  actors: Map<EntityId, ActorPlugin<unknown>>;
  instances: Map<EntityId, ActorInstance<unknown>>;
  owners: Map<EntityId, EntityId>;
  poolRelease: Map<EntityId, (id: EntityId) => void>;
  /**
   * By entity index, how many times a pool took the slot back: a holder of an id reads it to tell
   * one pool life from the next. `null` until a pool is installed.
   */
  poolLives: Uint32Array | null;
  /** True in the pass after the last end pass: a `despawn` runs no `onDestroy` and no `onCleanup`. */
  cutting: boolean;
  /** Dev only: the ids each live `useActor` or `usePrefab` handle owns, so a test can read how big the sets stay. */
  ownedSets: Set<ReadonlySet<EntityId>>;
}

const actorTables = createEngineLocal<ActorTables>((engine) => {
  const tables: ActorTables = {
    actors: new Map(),
    instances: new Map(),
    owners: new Map(),
    poolRelease: new Map(),
    poolLives: null,
    cutting: false,
    ownedSets: new Set(),
  };
  endActorsOnDestroy(engine, tables);
  return tables;
});

/** Actor lookup tables for one engine. Entity ids are not unique across engines. */
export function actorTablesFor(engine: GwenPluginEngine): ActorTables {
  return actorTables.get(engine);
}

/**
 * Id and name of the actor that owns `entityId` on `engine`.
 * `undefined` when no instance is stored. `peek` does not create a table,
 * so a stopped engine returns `undefined`. An empty `meta.name` falls back
 * to the scope id, the same rule as `targetFromScopeMeta`.
 * @internal
 */
export function actorIdentityFor(
  engine: GwenPluginEngine,
  entityId: EntityId,
): { readonly id: string; readonly name: string } | undefined {
  const instance = actorTables.peek(engine)?.instances.get(entityId);
  const scope = instance === undefined ? undefined : _actorScopes.get(instance);
  if (scope === undefined) return undefined;
  const { id, name } = scope.meta;
  return { id, name: name !== undefined && name.length > 0 ? name : id };
}

// ─── Actor context helpers ────────────────────────────────────────────────────

/**
 * Returns the entity ID of the actor currently being spawned.
 *
 * @param composable - Public name reported when no actor factory is current.
 * @returns The active actor's entity ID as a `EntityId`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor is current.
 * @internal
 */
export function _getActorEntityId(composable: string): EntityId {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, composable);
  }
  return ctx.entityId;
}

/**
 * Returns the ECS entity ID of the actor currently being set up.
 *
 * Call this inside a `defineActor()` factory (or inside a composable called
 * from one) to obtain the `EntityId` identifier that uniquely names this actor
 * instance in the ECS world. The value is stable for the entire lifetime of
 * the actor — from spawn to despawn.
 *
 * ### When to use
 *
 * Use `useEntityId()` when a composable needs to key a per-instance resource
 * to the specific actor being spawned. The canonical example is a renderer
 * composable that must allocate a unique slot:
 *
 * ```ts
 * // Composable for a renderer plugin
 * interface Sprite {
 *   destroy(): void
 * }
 *
 * export function useSprite(src: string): Sprite {
 *   const id = useEntityId('useSprite')
 *   const service = useService('renderer:canvas')
 *   const sprite = service.allocateSprite(String(id), src)
 *   onCleanup(() => sprite.destroy())
 *   return sprite
 * }
 * ```
 *
 * For singleton actors (HUD, score display…) a plain static string key is
 * simpler and preferred:
 *
 * ```ts
 * // ✅ Singleton — static key is clearest
 * export const HudActor = defineActor(HudPrefab, () => {
 *   const hud = useHTML('hud', 'score')
 * })
 *
 * // ✅ Multiple instances — entity ID guarantees a unique slot per actor
 * export const EnemyActor = defineActor(EnemyPrefab, () => {
 *   const id = useEntityId()
 *   const label = useHTML('ui', String(id))
 * })
 * ```
 *
 * ### Context requirement
 *
 * `useEntityId()` must be called during the **setup phase** of a
 * `defineActor()` factory — i.e., at the top level of the factory function,
 * not inside `onStart`, `onUpdate`, or other callbacks. Violating this throws
 * at runtime.
 *
 * @param composable - Public name reported when no actor factory is current.
 *   Defaults to `useEntityId`.
 * @returns The `EntityId` entity ID for the actor being set up.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when called outside a `defineActor()` factory.
 *   The error names `composable`.
 */
export function useEntityId(composable?: string): EntityId {
  return _getActorEntityId(composable ?? "useEntityId");
}

/**
 * The entity id of the actor whose factory is running, or `undefined` when none is.
 * A system, a call with no engine, and a call after the factory has returned get
 * `undefined`. The `enter` and `exit` of a `useStates()` state still get the id.
 * This never throws.
 *
 * @returns The active actor's entity ID, or `undefined` with no actor running.
 */
export function tryUseEntityId(): EntityId | undefined {
  return _actorCtx.get()?.entityId;
}
