/**
 * @file `useChildren()` — actor ownership composable.
 *
 * Registers owned child actors on the current actor. Children are automatically
 * despawned (or released if pooled) when the parent is despawned or released.
 *
 * @example
 * ```ts
 * export const PlayerActor = defineActor(PlayerPrefab, () => {
 *   const children = useChildren()
 *
 *   onStart(() => {
 *     children.add(WeaponActor, { props: { damage: 10 } })
 *   })
 * })
 * ```
 */

import type { ActorDefinition, PlaceHandle } from "./types";
import { pendingSafeApi } from "./instance-api";
import type { EntityId } from "../../engine/engine-api";
import { isAliveAfterPendingOps } from "../../engine/engine-entities";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context";
import { ActorErrorCodes } from "../../errors.generated";
import { GwenActorError } from "../../core/error-classes/actor";
import { _getActorContext } from "./define-actor";
import { _moveEntity } from "./place";
import { _applyTransformOpts } from "./place-write";
import { warnFlatZ } from "./flat-z-warning";
import type { PlaceOptions } from "./place";
import { hasPlacer, spawnActorAt } from "./spawn-tuple";
import { assertScopeOpen, watchScope } from "./handle-scope";
import { hasEnded } from "./end-actor";
import { actorTablesFor, type ActorTables } from "./define-actor";

// ─── Public types ─────────────────────────────────────────────────────────────

/**
 * Handle returned by `useChildren()`. Manages the ownership of child actors
 * spawned or adopted by the current actor.
 */
export interface ChildrenHandle {
  /**
   * Spawn an actor definition and take ownership of the resulting instance.
   * The child is despawned (or released if pooled) when the parent is despawned
   * or released back to its pool.
   *
   * The placement is written before the child factory, so the factory reads it. `at` and
   * `rotation` beat the `set.at` pose of the prefab `init`, field by field.
   *
   * @param def - The actor definition to spawn.
   * @param opts - Optional placement options (position, rotation, scale, parent transform, props).
   * @returns A typed PlaceHandle for the spawned child.
   * @throws The error of a placement that failed (for example `CORE:INVALID_PARENT`). No child is
   * created: no factory and no `onDestroy` run. A plugin not built by `defineActor` is placed after
   * its spawn: it is despawned first, and a failure of that despawn is logged, not thrown.
   * @throws {GwenActorError} CORE:ACTOR_SPAWN_AFTER_SCOPE_END (`reason` "disposed" or "asleep") when the scope that made the handle was disposed or sleeps. Nothing is created.
   */
  add<Props, API>(def: ActorDefinition<Props, API>, opts?: PlaceOptions<Props>): PlaceHandle<API>;

  /**
   * Take ownership of an already-spawned actor handle.
   * If the handle is already owned by another parent, ownership is transferred
   * and a dev warning is emitted.
   *
   * @param handle - An existing PlaceHandle to adopt.
   * @throws {GwenActorError} If adopting would create a circular ownership chain.
   */
  adopt<API>(handle: PlaceHandle<API>): void;

  /**
   * Release ownership of a child without destroying it.
   * The child continues to live independently after the parent is despawned.
   *
   * @param handle - The child handle to detach.
   */
  detach<API>(handle: PlaceHandle<API>): void;

  /**
   * Read-only view of all currently owned child handles.
   */
  readonly all: ReadonlySet<PlaceHandle<unknown>>;
}

// ─── Circular ownership detection ─────────────────────────────────────────────

/**
 * Returns true if `candidate` is an ancestor of `of` in the live ownership chain.
 * Only traverses live entities (present in `_instanceRegistry`) to avoid false
 * positives from stale entries across engine lifetimes.
 */
function _isAncestor(tables: ActorTables, candidate: EntityId, of: EntityId): boolean {
  let current: EntityId | undefined = of;
  while (current !== undefined) {
    // Only follow the ownership link if the current entity is actually alive.
    if (!tables.instances.has(current)) break;
    const ownerId = tables.owners.get(current);
    if (ownerId === candidate) return true;
    current = ownerId;
  }
  return false;
}

// ─── useChildren ──────────────────────────────────────────────────────────────

/**
 * Register an ownership scope for the current actor.
 * Children added via the returned handle are automatically despawned or released
 * when this actor is despawned or released back to its pool.
 *
 * Must be called inside a `defineActor()` factory. Throws `GwenContextError`
 * (`CORE:OUTSIDE_ACTOR_CONTEXT`) if called outside an actor context.
 *
 * @returns A ChildrenHandle to manage owned children.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an actor factory.
 *
 * @example
 * ```ts
 * export const PlayerActor = defineActor(PlayerPrefab, () => {
 *   const children = useChildren()
 *
 *   onStart(() => {
 *     // Spawn + own in one call
 *     const weapon = children.add(WeaponActor, { props: { damage: 10 } })
 *
 *     // Adopt an existing actor (e.g. picked up from the ground)
 *     children.adopt(droppedWeaponHandle)
 *
 *     // Detach without destroying (e.g. player drops the weapon)
 *     children.detach(weapon)
 *   })
 * })
 * ```
 */
export function useChildren(): ChildrenHandle {
  const ctx = _getActorContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "useChildren");
  }

  const { instance, engine } = ctx;
  const tables = actorTablesFor(engine);
  if (!instance._children) instance._children = new Set();
  const owned: Set<EntityId> = instance._children;
  const parentId: EntityId = instance.entityId;
  const watch = watchScope();

  const _handles = new Map<EntityId, PlaceHandle<unknown>>();

  function _registerOwnership(childId: EntityId, handle: PlaceHandle<unknown>): void {
    // An actor that has ended owns nothing more.
    if (hasEnded(instance)) return;
    const existingOwnerId = tables.owners.get(childId);
    if (existingOwnerId !== undefined && existingOwnerId !== parentId) {
      if (__GWEN_DEV__) {
        engine.logger
          .child("gwen:children")
          .warn(
            `Actor ${String(childId)} adopted — ownership transferred from parent ${String(existingOwnerId)}`,
          );
      }
      const prevOwnerInstance = tables.instances.get(existingOwnerId);
      prevOwnerInstance?._children?.delete(childId);
    }
    owned.add(childId);
    tables.owners.set(childId, parentId);
    _handles.set(childId, handle);
  }

  return {
    add<Props, API>(
      def: ActorDefinition<Props, API>,
      opts: PlaceOptions<Props> = {},
    ): PlaceHandle<API> {
      assertScopeOpen(watch, "useChildren().add");
      const place =
        opts.at !== undefined ||
        opts.rotation !== undefined ||
        opts.scale !== undefined ||
        opts.parent !== undefined
          ? opts
          : undefined;
      // A plugin with no placer is placed after its spawn.
      const late = place !== undefined && !hasPlacer(def._plugin);
      const endedBefore = hasEnded(instance);
      const entityId = spawnActorAt(def._plugin, opts.props, place);

      if (late) {
        // Not owned yet: a placement that throws despawns the child here.
        try {
          _applyTransformOpts(engine, engine.getPlacementBridge(), entityId, opts);
        } catch (error) {
          // A failure of the rollback is logged, so the caller still gets the placement error.
          try {
            def._plugin.despawn(entityId);
          } catch (rollbackError) {
            engine.logger
              .child("gwen:children")
              .error("children.add rollback threw", { error: String(rollbackError) });
          }
          throw error;
        }
        if (__GWEN_DEV__) warnFlatZ(engine, def.__actorName__, opts);
      }

      // A parent that ended while the child started takes it along.
      if (!endedBefore && hasEnded(instance)) def._plugin.despawn(entityId);

      const inst = def._instances.get(entityId);
      const handle: PlaceHandle<API> = {
        entityId,
        // Read through the instance: a factory deferred by an open chunk loop sets it at the loop end.
        get api() {
          return pendingSafeApi(inst, def.__actorName__, "useChildren().add");
        },
        moveTo(pos) {
          _moveEntity(engine, engine.getPlacementBridge(), entityId, pos);
        },
        despawn() {
          def._plugin.despawn(entityId);
        },
      };
      // A child that ended while it started is not owned. A plugin with no placer lists none.
      if (inst !== undefined || !hasPlacer(def._plugin)) _registerOwnership(entityId, handle);
      return handle;
    },

    adopt<API>(handle: PlaceHandle<API>): void {
      if (handle === null || handle === undefined) {
        throw new GwenActorError(
          ActorErrorCodes.CIRCULAR_OWNERSHIP,
          `Actor ${String(parentId)} cannot adopt a null or undefined handle.`,
          { composable: "useChildren().adopt" },
        );
      }

      const childId = handle.entityId;

      if (childId === parentId || _isAncestor(tables, childId, parentId)) {
        throw new GwenActorError(
          ActorErrorCodes.CIRCULAR_OWNERSHIP,
          `Actor ${String(childId)} is an ancestor of ${String(parentId)}.`,
          { composable: "useChildren().adopt" },
        );
      }

      _registerOwnership(childId, handle);
    },

    detach<API>(handle: PlaceHandle<API>): void {
      const childId = handle.entityId;
      if (!owned.has(childId)) {
        // Silent only for a child its pool took back: listed, alive, held by no parent.
        const taken = _handles.delete(childId) && !tables.owners.has(childId);
        if (taken && isAliveAfterPendingOps(engine, childId)) return;
        if (__GWEN_DEV__) {
          engine.logger
            .child("gwen:children")
            .warn(
              `[gwen:children] Attempted to detach actor ${String(childId)} that is not owned by this parent.`,
            );
        }
        return;
      }
      owned.delete(childId);
      tables.owners.delete(childId);
      _handles.delete(childId);
    },

    get all(): ReadonlySet<PlaceHandle<unknown>> {
      return new Set(_handles.values());
    },
  };
}
