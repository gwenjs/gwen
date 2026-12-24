/** One actor's body and colliders, in any order, built in one call after the factory. */
import { onDestroy, onFactoryEnd, useEntityId } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import type { MaterialValues } from "./materials.js";

export type ColliderMaterial = Partial<Pick<MaterialValues, "friction" | "restitution">>;
export type ColliderSurface = ColliderMaterial & { readonly isSensor?: boolean };

/** After `remove()`, or once the actor is gone, a change does nothing and `enabled` is `false`. */
export interface BodyCollider {
  readonly isSensor: boolean;
  enabled: boolean;
  setMaterial(material: ColliderMaterial): void;
  remove(): void;
}

/** The world calls of one dimension, for one engine. An `id` is the index in the actor. */
export interface ActorBodyEncoder<B, C> {
  /** No `body`: a static one. An `undefined` collider keeps its index and adds nothing. */
  build(entityId: EntityId, body: B | undefined, colliders: readonly (C | undefined)[]): void;
  /** Adds one collider to the built body. A throw adds nothing. */
  add(entityId: EntityId, id: number, collider: C, body: B | undefined): void;
  remove(entityId: EntityId, id: number): void;
  setEnabled(entityId: EntityId, id: number, enabled: boolean): void;
  setMaterial(entityId: EntityId, id: number, collider: C): void;
}

export interface ActorBody<B, C> {
  declare(body: B): void;
  add(collider: C): BodyCollider;
  /** Builds now, with what is declared so far. In a factory, only a use of the body calls it. */
  build(): void;
}

/** Make it once per engine. It returns the record of the current actor, in a factory only. */
export function createActorBodies<B, C extends ColliderSurface>(
  encoder: ActorBodyEncoder<B, C>,
): () => ActorBody<B, C> {
  const records = new Map<EntityId, ActorBody<B, C>>();
  return () => {
    const entityId = useEntityId("createActorBodies");
    const known = records.get(entityId);
    if (known !== undefined) return known;
    let body: B | undefined;
    let built = false;
    let gone = false;
    const colliders: (C | undefined)[] = [];
    const disabled = new Set<number>();
    const liveOf = (id: number): C | undefined => (gone ? undefined : colliders[id]);
    const handleOf = (id: number, isSensor: boolean): BodyCollider => ({
      isSensor,
      get enabled() {
        return liveOf(id) !== undefined && !disabled.has(id);
      },
      set enabled(enabled) {
        if (liveOf(id) === undefined) return;
        if (built) encoder.setEnabled(entityId, id, enabled);
        if (enabled) disabled.delete(id);
        else disabled.add(id);
      },
      setMaterial(material) {
        const current = liveOf(id);
        if (current === undefined) return;
        const next = { ...current, ...material };
        if (built) encoder.setMaterial(entityId, id, next);
        colliders[id] = next;
      },
      remove() {
        if (liveOf(id) === undefined) return;
        if (built) encoder.remove(entityId, id);
        colliders[id] = undefined;
      },
    });
    const record: ActorBody<B, C> = {
      declare(declared) {
        body = declared;
      },
      add(collider) {
        const id = colliders.length;
        if (built) encoder.add(entityId, id, collider, body);
        colliders.push(collider);
        return handleOf(id, collider.isSensor === true);
      },
      build() {
        if (built || gone) return;
        encoder.build(entityId, body, colliders);
        built = true;
        for (const id of disabled) {
          if (colliders[id] !== undefined) encoder.setEnabled(entityId, id, false);
        }
      },
    };
    records.set(entityId, record);
    onFactoryEnd(() => record.build());
    onDestroy(() => {
      gone = true;
      records.delete(entityId);
    });
    return record;
  };
}
