import { GwenContextError, GwenContextErrorCodes } from "../../engine/context";
import { useEngine } from "../../engine/engine-local";
import { ContextSlot } from "../../engine/context-slot";
import type { EntityId } from "../../engine/engine-api";
import { warnPerEntityPath } from "../../engine/engine-internals";
import type { InferComponent } from "../../schema";
import { hasKey } from "../../utils/guards";
import type { ComponentDef } from "./define-system";

import type {
  GwenEngineHooksFacet,
  GwenEngineEcsFacet,
  GwenEngineStatsFacet,
} from "../../engine/types/engine";

type EngineParts16 = GwenEngineHooksFacet & GwenEngineEcsFacet & GwenEngineStatsFacet;

/** The entity and engine of the actor whose factory is running. */
export interface CurrentActor {
  readonly entityId: EntityId;
  readonly engine: EngineParts16;
}

/**
 * Slot read by `useComponent(def)`. `defineActor` writes it around the factory,
 * next to its own actor slot, so the system layer does not import the actor layer.
 * @internal
 */
export const _currentActor = /* @__PURE__ */ new ContextSlot<CurrentActor>();

/** Mutable handle for one component on one entity: field reads, field writes and `$set`. */
export type ComponentHandle<D extends ComponentDef> = InferComponent<D> & {
  $set(patch: Partial<InferComponent<D>>): void;
};

function componentHandle<D extends ComponentDef>(
  entityId: EntityId,
  def: D,
  engine: EngineParts16,
): ComponentHandle<D> {
  warnPerEntityPath(engine, "useComponent");
  const target = {} as ComponentHandle<D>; // boundary: Proxy target: the handle has no own keys, every read and write goes through the traps
  return new Proxy(target, {
    get(_target, prop: string | symbol): unknown {
      if (prop === "$set") {
        return (values: Partial<InferComponent<D>>) => {
          engine.addComponent(entityId, def, values);
        };
      }
      if (typeof prop !== "string") return undefined;
      const comp = engine.getComponent(entityId, def);
      if (comp === undefined || !hasKey(comp, prop)) return undefined;
      return comp[prop];
    },

    set(_target, prop: string | symbol, value: unknown): boolean {
      if (typeof prop !== "string") return false;
      const patch: Partial<InferComponent<D>> = {};
      Object.defineProperty(patch, prop, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      engine.addComponent(entityId, def, patch);
      return true;
    },
  });
}

/**
 * Returns a mutable handle for the current actor's component.
 *
 * Call it synchronously inside a `defineActor()` factory. The entity and engine
 * are captured at call time, so `onUpdate` callbacks use the handle without an
 * active context. Called during an update phase (an actor spawned from a system
 * update hook or a plugin's own update hook), it logs `CORE:QUERY_PER_ENTITY_PATH`
 * once per engine.
 *
 * Reading a field returns the current value from ECS storage. Writing a field
 * calls `addComponent` and allocates one patch object. `handle.$set({ ... })`
 * writes several fields in one call.
 *
 * @param def - The component definition.
 * @returns A mutable handle backed by ECS storage, plus a `$set` helper.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an actor factory.
 *
 * @example
 * ```ts
 * const Actor = defineActor(PosPrefab, () => {
 *   const pos = useComponent(Position)
 *   onUpdate((dt) => {
 *     pos.$set({ x: pos.x + 100 * dt, y: pos.y + 50 * dt })
 *   })
 * })
 * ```
 */
export function useComponent<D extends ComponentDef>(def: D): ComponentHandle<D>;
/**
 * Returns a mutable handle for one component on any entity, from a system, an actor,
 * or a plugin's own update hook.
 *
 * It reads one entity at a time. During `onBeforeUpdate`, `onUpdate`, and
 * `onAfterUpdate`, or a plugin's own update hook, it logs `CORE:QUERY_PER_ENTITY_PATH`
 * once per engine. In a hot loop, iterate the query by chunk (`for (const chunk of query)`).
 *
 * Reading a field returns the current value from ECS storage. Writing a field
 * calls `addComponent` and allocates one patch object. `handle.$set({ ... })`
 * writes several fields in one call.
 *
 * @param entityId - The entity to read or write.
 * @param def - The component definition.
 * @param engine - Engine that owns the entity. Defaults to the active engine.
 * @returns A mutable handle backed by ECS storage, plus a `$set` helper.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` if no engine context is active and `engine` is omitted.
 *
 * @example
 * ```ts
 * const pos = useComponent(id, Position)
 * pos.$set({ x: pos.x + 1, y: pos.y })
 * ```
 */
export function useComponent<D extends ComponentDef>(
  entityId: EntityId,
  def: D,
  engine?: EngineParts16,
): ComponentHandle<D>;
export function useComponent<D extends ComponentDef>(
  ...args: [def: D] | [entityId: EntityId, def: D, engine?: EngineParts16 | undefined]
): ComponentHandle<D> {
  if (args.length === 1) {
    const current = _currentActor.get();
    if (current === null) {
      throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "useComponent");
    }
    return componentHandle(current.entityId, args[0], current.engine);
  }
  return componentHandle(args[0], args[1], args[2] ?? useEngine("useComponent"));
}
