import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import type { EntityId } from "../../engine/engine-api";
import type { ActorInstance, ActorPlugin } from "./types";
import { createEngineLocal } from "../../engine/engine-local";
import { ContextSlot } from "../../engine/context-slot";
import { GwenScope } from "../../context/scope.js";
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

/** The ids each `useActor` handle of a scene scope owns, by actor name. */
const sceneOwned = new WeakMap<GwenScope, Map<string, Set<EntityId>>>();
/** A hot swap: the scope of the same scene that takes over what an old scene scope owns. */
const sceneHeirs = new WeakMap<GwenScope, GwenScope>();

/** Record the ids a `useActor` handle of the scene scope `scope` owns. The first handle of an actor is kept. */
export function recordSceneOwned(scope: GwenScope, actor: string, owned: Set<EntityId>): void {
  let byActor = sceneOwned.get(scope);
  if (byActor === undefined) sceneOwned.set(scope, (byActor = new Map()));
  if (!byActor.has(actor)) byActor.set(actor, owned);
}

/** A hot swap of one scene: `to` takes over what the handles of `from` own. @internal */
export function linkSceneHeir(from: GwenScope, to: GwenScope): void {
  sceneHeirs.set(from, to);
}

/** The ids the handle of `actor` owns in the scope that took over `scope`, if any. */
export function sceneHeirOwned(scope: GwenScope, actor: string): Set<EntityId> | undefined {
  const heir = sceneHeirs.get(scope);
  return heir === undefined ? undefined : sceneOwned.get(heir)?.get(actor);
}

export interface ActorTables {
  actors: Map<EntityId, ActorPlugin<unknown>>;
  instances: Map<EntityId, ActorInstance<unknown>>;
  owners: Map<EntityId, EntityId>;
  poolRelease: Map<EntityId, (id: EntityId) => void>;
  /** Dev only: the ids each live `useActor` handle owns, so a test can read how big the sets stay. */
  ownedSets: Set<ReadonlySet<EntityId>>;
}

const actorTables = createEngineLocal<ActorTables>(() => ({
  actors: new Map(),
  instances: new Map(),
  owners: new Map(),
  poolRelease: new Map(),
  ownedSets: new Set(),
}));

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
 * export function useSprite(src: string): SpriteHandle {
 *   const id = useEntityId()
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
 * A system, a call with no engine, and a call after the factory has returned all
 * get `undefined`. This never throws.
 *
 * @returns The active actor's entity ID, or `undefined` outside a `defineActor()` factory.
 */
export function tryUseEntityId(): EntityId | undefined {
  return _actorCtx.get()?.entityId;
}
