/** One actor's body and colliders, in any order, built in one call after the factory. */
import { onDestroy, onDisable, onEnable, onFactoryEnd, onReset, useEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";
import { entityGeneration, entityIndex, type EntityId } from "@gwenjs/schema";
import type { PhysicsGroup } from "./collision-groups.js";
import type { MaterialValues } from "./materials.js";
import { touchTables, type Touch } from "./touches.js";

export type ColliderMaterial = Partial<Pick<MaterialValues, "friction" | "restitution">>;
export type ColliderSurface = ColliderMaterial & { readonly isSensor?: boolean };

/**
 * After `remove()`, or once the actor is gone, a change does nothing, `enabled` is `false`,
 * `touching` is 0 and no listener runs. A released actor hears nothing until its next life.
 */
export interface BodyCollider {
  /** The id that collision and sensor events report: the index of the collider in the actor. */
  readonly colliderId: number;
  readonly isSensor: boolean;
  enabled: boolean;
  setMaterial(material: ColliderMaterial): void;
  /**
   * Replaces the group of the collider, and its own `layer` and `mask`. In dev, a group of a
   * second table throws `PHYSICS:SECOND_COLLISION_TABLE` and the collider keeps the old one.
   */
  setGroup(group: PhysicsGroup): void;
  remove(): void;
  /** How many others touch it now, after the last step. All the tilemap chunks count as one. */
  readonly touching: number;
  /** `fn` runs when `other`, never a tilemap chunk, starts to touch this collider. */
  onEnter(fn: (other: EntityId) => void): void;
  /** `fn` runs when `other` touches it no more. */
  onExit(fn: (other: EntityId) => void): void;
}

/** The world calls of one dimension, for one engine. An `id` is the index in the actor. */
export interface ActorBodyEncoder<B, C> {
  /**
   * No `body`: a static one. An `undefined` collider keeps its index and adds nothing.
   * `atNode`: a later build, which starts at the pose of the actor's node and not at a start pose
   * of `body`. An encoder may still keep a pose that holds for every build: the 2D one does for a
   * kinematic body.
   */
  build(
    entityId: EntityId,
    body: B | undefined,
    colliders: readonly (C | undefined)[],
    atNode: boolean,
  ): void;
  /** Adds one collider to the built body. A throw adds nothing. */
  add(entityId: EntityId, id: number, collider: C, body: B | undefined): void;
  remove(entityId: EntityId, id: number): void;
  setEnabled(entityId: EntityId, id: number, enabled: boolean): void;
  setMaterial(entityId: EntityId, id: number, collider: C): void;
  /** Dev: throws for a group of a second table. Writes the group only when `inWorld`. */
  setGroup(entityId: EntityId, id: number, collider: C, inWorld: boolean): void;
  /** Removes the body and its colliders. An entity with no body is left as it is. */
  removeBody(entityId: EntityId): void;
  /** Throws the coded error of the dimension: two body composables, named in call order. */
  refuseSecondBody(first: string, second: string): never;
  /** A pool reuse keeps the body of `entityId`; a use in a dormant factory builds it, then freezes. */
  keeps?(entityId: EntityId): boolean;
  /**
   * The index of the next collider: `from`, else a later one that no other collider of the body
   * of `entityId` holds. An index passed over stays `undefined`.
   */
  freeIndex?(entityId: EntityId, from: number): number;
  /** Dev only: a call other than `add` of the record put a collider on the body of `entityId`. */
  hasOtherCollider?(entityId: EntityId): boolean;
  /** Dev only: the factory of `actor` ended with a body composable and no collider. */
  warnNoCollider(actor: string): void;
}

/**
 * The body of one actor over its lives. A pool release leaves it to the freeze of core. The next
 * life takes it back when the encoder `keeps` it, else builds a new one at the node, enabled, with
 * the colliders as the last life left them: the factory does not run again. An `onReset` registered before the actor's first physics composable
 * runs before that new life: the body is still the released one there.
 */
export interface ActorBody<B, C> {
  /**
   * The body of the actor, from the body composable named `composable`. An actor holds one: a
   * second call, by the same composable too, throws `BODY_ALREADY_EXISTS` of the dimension, with
   * both names. A body may have no collider: a dev build then warns once per actor name and engine.
   */
  declare(body: B, composable: string): void;
  add(collider: C): BodyCollider;
  /**
   * Builds now, with what is declared so far. In a factory, only a use of the body calls it.
   * Disabled, released or dormant: does nothing, so a use then reads `active`.
   */
  build(): void;
  /** False while disabled, from a release to the next life, while dormant and once gone. */
  readonly active: boolean;
  /**
   * Removes the body until `enable()` or the next life: one called in `onReset` holds for that
   * life, one called in `onRelease` does nothing. Released or dormant: does nothing.
   */
  disable(): void;
  /** Builds the body again, at the node, with every collider and its changes. */
  enable(): void;
}

/** Make it once per engine. It returns the record of the current actor, in a factory only. */
export function createActorBodies<B, C extends ColliderSurface>(
  encoder: ActorBodyEncoder<B, C>,
): () => ActorBody<B, C> {
  const records = new Map<EntityId, ActorBody<B, C>>();
  /** Actor names already told that their body has no collider. */
  const warned = new Set<string>();
  return () => {
    const entityId = useEntityId("createActorBodies");
    const known = records.get(entityId);
    if (known !== undefined) return known;
    const engine = useEngine("createActorBodies");
    const bridge = engine.tryInject("wasm:bridge");
    const touches = touchTables().get(engine);
    const dormant = (): boolean =>
      (factoryEnded || !encoder.keeps) &&
      bridge?.isEntityDormant(entityIndex(entityId), entityGeneration(entityId)) === true;
    let body: B | undefined;
    let declaredBy: string | undefined;
    // Read here: no actor is current at the end of the factory.
    const actor = __GWEN_DEV__ ? (getCurrentScope()?.meta.name ?? "") : "";
    /** The world holds a body, frozen or not. A `past` one is of the last life. */
    let built = false;
    let past = false;
    let atNode = false;
    let factoryEnded = false;
    let bodyOff = false;
    let released = false;
    let gone = false;
    let stopWake: (() => void) | undefined;
    const alive = (): boolean => !gone && !released && !dormant();
    /** A collider change reaches the world only when no later build replaces the body. */
    const inWorld = (): boolean =>
      built && ((!past && !released) || encoder.keeps?.(entityId) === true);
    const drop = (): void => {
      if (built) encoder.removeBody(entityId);
      built = false;
      past = false;
    };
    const colliders: (C | undefined)[] = [];
    const disabled = new Set<number>();
    const liveOf = (id: number): C | undefined => (gone ? undefined : colliders[id]);
    /** What `contact.otherGroup` reads for collider `id`. */
    const note = (id: number): void => {
      const held: (ColliderSurface & { readonly group?: PhysicsGroup }) | undefined = colliders[id];
      touches.group(entityId, id, held?.group);
    };
    const handleOf = (id: number, isSensor: boolean, touch: Touch): BodyCollider => ({
      colliderId: id,
      isSensor,
      get enabled() {
        return liveOf(id) !== undefined && !disabled.has(id);
      },
      set enabled(enabled) {
        if (liveOf(id) === undefined) return;
        if (inWorld()) encoder.setEnabled(entityId, id, enabled);
        if (enabled) disabled.delete(id);
        else disabled.add(id);
      },
      setMaterial(material) {
        const current = liveOf(id);
        if (current === undefined) return;
        const next = { ...current, ...material };
        if (inWorld()) encoder.setMaterial(entityId, id, next);
        colliders[id] = next;
      },
      setGroup(group) {
        const current = liveOf(id);
        if (current === undefined) return;
        // With no `layer` and `mask` left beside the group, no later build warns about them.
        const next = { ...current, group, layer: undefined, mask: undefined };
        encoder.setGroup(entityId, id, next, inWorld());
        colliders[id] = next;
        note(id);
      },
      remove() {
        if (liveOf(id) === undefined) return;
        if (inWorld()) encoder.remove(entityId, id);
        colliders[id] = undefined;
        note(id);
      },
      get touching() {
        return touch.live() ? touch.bodies + (touch.chunks && 1) : 0;
      },
      onEnter: (fn) => void touch.enter.push(fn),
      onExit: (fn) => void touch.exit.push(fn),
    });
    const record: ActorBody<B, C> = {
      declare(declared, composable) {
        if (declaredBy !== undefined) encoder.refuseSecondBody(declaredBy, composable);
        declaredBy = composable;
        body = declared;
      },
      add(collider) {
        const id = encoder.freeIndex?.(entityId, colliders.length) ?? colliders.length;
        if (inWorld()) encoder.add(entityId, id, collider, body);
        while (colliders.length < id) colliders.push(undefined);
        colliders.push(collider);
        note(id);
        const touch = touches.open(entityId, id, () => !released && liveOf(id) !== undefined);
        return handleOf(id, collider.isSensor === true, touch);
      },
      get active() {
        return !bodyOff && alive();
      },
      disable() {
        if (bodyOff || !alive()) return;
        bodyOff = true;
        drop();
      },
      enable() {
        if (!bodyOff || !alive()) return;
        bodyOff = false;
        // In the factory, its end builds.
        if (!factoryEnded) return;
        atNode = true;
        record.build();
      },
      build() {
        if ((built && !past) || bodyOff || !alive()) return;
        if (built && encoder.keeps?.(entityId)) return void (past = false);
        drop();
        encoder.build(entityId, body, colliders, atNode);
        // `forEach` passes over no `undefined`: the id of a removed one may serve the service.
        colliders.forEach((collider, id) => collider && note(id));
        built = true;
        atNode = true;
        for (const id of disabled) {
          if (colliders[id] !== undefined) encoder.setEnabled(entityId, id, false);
        }
      },
    };
    records.set(entityId, record);
    onFactoryEnd(() => {
      factoryEnded = true;
      if (__GWEN_DEV__) {
        const bare = body !== undefined && colliders.length === 0 && !warned.has(actor);
        if (bare && !encoder.hasOtherCollider?.(entityId)) {
          warned.add(actor);
          encoder.warnNoCollider(actor);
        }
      }
      if (!dormant()) return record.build();
      // Set again, the dormant flag freezes the body a use built, with the shapes of the service.
      if (built) bridge?.setEntityDormant(entityIndex(entityId), entityGeneration(entityId), true);
      // A hot swap of a dormant actor: a sleeping scene wakes it with no actor callback.
      stopWake = engine.hooks.hook("scene:wake", (_scene, woke) => {
        if (woke.has(entityId)) record.build();
      });
    });
    onDisable(() => {
      released = true;
    });
    onReset(() => {
      released = false;
      bodyOff = false;
      past = built;
      atNode = true;
    });
    onEnable(() => record.build());
    onDestroy(() => {
      gone = true;
      stopWake?.();
      records.delete(entityId);
      touches.forget(entityId);
      drop();
    });
    return record;
  };
}
