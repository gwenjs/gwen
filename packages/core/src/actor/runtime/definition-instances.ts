import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { fullEngineContext } from "../../engine/engine-local.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import type { GwenEngineInstanceFacet } from "../../engine/types/engine";
import type { EntityId } from "../../engine/engine-api";
import type { ActorInstance } from "./types";

/**
 * `ActorDefinition._instances` view.
 * Each engine has its own bucket. The same entity id on two engines does not collide.
 */
export class DefinitionInstances<API> extends Map<EntityId, ActorInstance<API>> {
  constructor(
    private readonly buckets: WeakMap<GwenEngineInstanceFacet, Map<EntityId, ActorInstance<API>>>,
    private readonly engines: Set<GwenEngineInstanceFacet>,
  ) {
    super();
  }

  /**
   * Current engine only. One installed engine is used when none is current.
   *
   * @throws {GwenContextError} When no engine is current and the actor is
   *   installed on two or more engines: the read would have no owner.
   */
  private bucket(): Map<EntityId, ActorInstance<API>> | undefined {
    const current = fullEngineContext.tryUse();
    if (current) return this.buckets.get(unwrapEngine(current));
    if (this.engines.size > 1) {
      throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT, "Actor.spawn", {
        hint: __GWEN_DEV__
          ? "An actor installed on several engines was read with no engine current.\n" +
            "  read it inside engine.run(), or through a useActor() handle.\n" +
            "  A useActor() handle's count() and getAll() follow this rule too: call them inside engine.run()."
          : undefined,
      });
    }
    for (const engine of this.engines) return this.buckets.get(engine);
    return undefined;
  }

  private lookup(id: EntityId): ActorInstance<API> | undefined {
    return this.bucket()?.get(id);
  }

  override get(id: EntityId): ActorInstance<API> | undefined {
    return this.lookup(id);
  }

  override has(id: EntityId): boolean {
    return this.lookup(id) !== undefined;
  }

  override get size(): number {
    return this.bucket()?.size ?? 0;
  }

  override delete(id: EntityId): boolean {
    return this.bucket()?.delete(id) ?? false;
  }

  override set(id: EntityId, value: ActorInstance<API>): this {
    this.bucket()?.set(id, value);
    return this;
  }

  override clear(): void {
    this.bucket()?.clear();
  }

  override forEach(
    callback: (
      value: ActorInstance<API>,
      key: EntityId,
      map: Map<EntityId, ActorInstance<API>>,
    ) => void,
    thisArg?: unknown,
  ): void {
    const bucket = this.bucket();
    if (!bucket) return;
    for (const [key, value] of bucket) callback.call(thisArg, value, key, this);
  }

  override [Symbol.iterator](): MapIterator<[EntityId, ActorInstance<API>]> {
    return this.entries();
  }

  override *keys(): MapIterator<EntityId> {
    const bucket = this.bucket();
    if (bucket) yield* bucket.keys();
  }

  override *values(): MapIterator<ActorInstance<API>> {
    const bucket = this.bucket();
    if (bucket) yield* bucket.values();
  }

  override *entries(): MapIterator<[EntityId, ActorInstance<API>]> {
    const bucket = this.bucket();
    if (bucket) yield* bucket.entries();
  }
}
