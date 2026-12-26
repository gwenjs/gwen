/**
 * Shared physics plugin. A dimension package supplies the adapter.
 */

import { asFullEngine, reportRejectedHook } from "#gwen/core";
import type { GwenEngine } from "#gwen/core";
import { tryUseEngine } from "@gwenjs/kit";
import { definePlugin } from "@gwenjs/kit/plugin";
import { entityGeneration, entityIndex, type EntityId } from "@gwenjs/schema";
import type { GwenConfigIssue, GwenPluginServiceKey, GwenProvides } from "@gwenjs/schema";
import type { PhysicsAdapter } from "./adapter.js";
import { createDroppedPairs } from "./dropped-pairs.js";
import { readCollisionEvents } from "./events.js";
import type { InternalCollisionEvent } from "./events.js";
import { clearEngineContacts, createContactRegistry, createSensorRegistry } from "./registries.js";
import { touchTables, type PhysicsSensorTracker } from "./touches.js";
import type { CollisionContact, Dim, SensorState } from "./types.js";

/** A pool entry of the dispatch. A kept contact has its two entities written on it. */
type PooledEvent = InternalCollisionEvent & { entityA?: EntityId; entityB?: EntityId };

/**
 * Builds a plugin that steps one {@link PhysicsAdapter} on the engine that installs it.
 *
 * `setup` calls `makeAdapter`, stores `api` under `serviceKey`, and registers
 * `entity:destroy`, `engine:before-update` and `engine:update`
 * on that same engine. `beginFrame`, when the adapter has one, runs on every
 * `engine:before-update`. `step` runs only when `dt > 0`.
 * `engine:update` reads `eventView` only after a step ran in the same frame: no step, no
 * dispatch, and the queued events stay for the next step. No view, or a count of 0, emits nothing.
 * Otherwise sensor transitions run first. Inside one transition the registry
 * callbacks (`onSensorEnter` / `onSensorExit`) run, then `physics:sensor:changed`.
 * At the first transition of a frame the plugin asks, with `callHookWith`, if that hook has a
 * listener, and with one calls it with `callHook`: a `beforeEach` / `afterEach` spy sees that
 * transition twice. With no listener and no `onSensorEnter` / `onSensorExit` callback on the
 * engine, the later transitions of the frame call nothing.
 * When the resolved contact list is empty, the plugin calls neither
 * `physics:collision`, nor `onContact`, nor `onContacts`, nor `onContactsLazy`. Sensor
 * transitions of that frame still run. Otherwise the order continues with `physics:collision`,
 * `onContact`, `onContacts`, `onContactsLazy`, then the `onEnter` / `onExit` of actor colliders.
 * The list is built only for a listener of `physics:collision`, an `onContact` callback,
 * `onContacts` or a call of the `onContactsLazy` reader, once per frame. The plugin asks with
 * `callHookWith` if the hook has a listener: a `beforeEach` / `afterEach` spy sees that call,
 * with an empty frozen list. With a listener the spy then sees the `callHook` call too, with
 * the contacts.
 * A rejected `physics:collision` or `physics:sensor:changed` handler is reported.
 * A `started` that names a dormant entity is dropped, never queued, and so is the `stopped` of that
 * pair: the pair is detected again after the wake if it still touches. A `stopped` of a pair that
 * was delivered passes, asleep or not. A `started` whose owner changed before its delivery is
 * dropped the same way, when the adapter has `steppedEntity`.
 * A removed collider resolves to the owner it had. Two destroyed entities get no end.
 * `setup` starts the engine from no sensor count.
 * `entity:destroy` forgets that entity's sensor counts, drops sensor callbacks
 * and contact callbacks bound to that owner, and does not fire an exit. Its dropped pairs are
 * forgotten after the dispatch of the next step, which ends its colliders.
 * `teardown` clears that engine's contact and sensor callbacks, then calls `dispose`.
 * One plugin object installed on two engines keeps one adapter per engine.
 * Stopping one engine disposes only that engine's adapter.
 * A second call, or a call with no current engine, does not clear callbacks registered
 * after the first, and does not call `dispose` again.
 * A throw from `makeAdapter` is the error `engine.use` rejects with.
 *
 * @typeParam D - Physics dimension.
 * @typeParam K - Service key the plugin provides.
 * @typeParam Api - Value stored under `K`.
 * @typeParam O - Resolved options passed to `makeAdapter`.
 * @param name - Plugin name. `engine.unuse` takes this string.
 * @param serviceKey - Key of `engine.provide` and of `provides`.
 * @param makeAdapter - Builds the adapter for one engine and one resolved config.
 *   The third argument holds the sensor counts of that engine.
 * @param declaration - Defaults, and an optional check of the resolved options.
 * @returns A factory. Each call returns a new plugin instance.
 */
export function createPhysicsPlugin<
  D extends Dim,
  const K extends GwenPluginServiceKey,
  Api extends GwenProvides[K],
  O extends object,
>(
  name: string,
  serviceKey: K,
  makeAdapter: (
    engine: GwenEngine,
    config: Readonly<O>,
    ctx: { readonly sensors: PhysicsSensorTracker },
  ) => PhysicsAdapter<D, Api>,
  declaration: {
    readonly defaults: O;
    readonly validate?: (resolved: Readonly<O>) => readonly GwenConfigIssue[];
  },
) {
  const validate = declaration.validate;
  const options: {
    defaults: O;
    validate?: (resolved: Readonly<O>) => readonly GwenConfigIssue[];
  } = { defaults: declaration.defaults };
  if (validate !== undefined) options.validate = validate;

  return definePlugin({ provides: [serviceKey], options }, (config) => {
    const adapters = new WeakMap<GwenEngine, PhysicsAdapter<D, Api>>();
    const releases = new WeakMap<GwenEngine, () => void>();
    return {
      name,
      setup(engine: GwenEngine) {
        const slot = tryUseEngine();
        const host = slot === undefined ? engine : asFullEngine(slot);
        const release = (): void => {
          clearEngineContacts(host);
        };
        releases.set(host, release);
        const touches = touchTables().get(engine);
        // A plugin used again starts from no count.
        touches.counts.clear();
        const created = makeAdapter(engine, config, { sensors: touches.sensors });
        const pool: PooledEvent[] = [];
        const dropped = createDroppedPairs();
        let stepped = false;
        // The contacts of the last dispatch: the first `count` pool entries that were kept.
        const records: PooledEvent[] = [];
        let count = 0;
        // Their public list, once something asked for it.
        let list: CollisionContact[] | undefined;
        /** The public list of this step, built at the first call. */
        const read = (): CollisionContact[] => {
          if (list !== undefined) return list;
          list = [];
          for (let index = 0; index < count; index += 1) {
            const record = records[index];
            if (record?.entityA === undefined || record.entityB === undefined) continue;
            const { started, aColliderId, bColliderId } = record;
            const contact: CollisionContact = {
              entityA: record.entityA,
              entityB: record.entityB,
              started,
            };
            if (aColliderId !== undefined) contact.aColliderId = aColliderId;
            if (bColliderId !== undefined) contact.bColliderId = bColliderId;
            list.push(contact);
          }
          return list;
        };
        // `callHookWith` shows if a hook has a listener: then `callHook` runs them, as always.
        // These callers are made once, not at each step.
        const none: ReadonlyArray<CollisionContact> = Object.freeze([]);
        const callCollision = (listeners: { readonly length: number }): unknown =>
          listeners.length > 0 ? engine.hooks.callHook("physics:collision", read()) : undefined;
        // For `physics:sensor:changed`, asked at the first transition of a step.
        let heard: boolean | undefined;
        const callSensor = (
          listeners: { readonly length: number },
          args: [EntityId, number, SensorState],
        ): unknown => {
          heard = listeners.length > 0;
          return heard ? engine.hooks.callHook("physics:sensor:changed", ...args) : undefined;
        };
        // Destroyed entities: before the next step, and before the last one.
        let destroyed = new Set<EntityId>();
        let ending = new Set<EntityId>();
        engine.provide(serviceKey, created.api);
        engine.hooks.hook("entity:destroy", (entityId) => {
          touches.counts.delete(entityId);
          destroyed.add(entityId);
          createSensorRegistry().peek(engine)?.removeOwned(entityId);
          createContactRegistry().peek(engine)?.removeEntity(entityId);
          created.onEntityDestroy(entityId);
        });
        engine.hooks.hook("engine:before-update", (dt) => {
          created.beginFrame?.(dt);
          stepped = dt > 0;
          if (!stepped) return;
          // The last step's events are dispatched: its removed pairs have ended.
          for (const entityId of ending) dropped.forget(entityId);
          if (ending.size > 0) ending.clear();
          const spent = ending;
          ending = destroyed;
          destroyed = spent;
          created.step(dt);
        });
        engine.hooks.hook("engine:update", () => {
          if (!stepped) return;
          const packed = created.eventView();
          if (packed === undefined) return;
          while (pool.length < packed.count) {
            pool.push({ slotA: 0, slotB: 0, started: false });
          }
          const written = readCollisionEvents(packed.view, packed.count, pool, created.eventLayout);
          heard = undefined;
          for (let index = 0; index < written; index += 1) {
            const event = pool[index];
            if (event === undefined) continue;
            noteSide(event.slotA, event.aColliderId, event.started, event.aRemoved);
            noteSide(event.slotB, event.bColliderId, event.started, event.bRemoved);
          }
          touches.begin();
          count = 0;
          list = undefined;
          for (let index = 0; index < written; index += 1) {
            const event = pool[index];
            if (event === undefined) continue;
            const entityA = created.resolveEntity(event.slotA, event.aRemoved, !event.started);
            const entityB = created.resolveEntity(event.slotB, event.bRemoved, !event.started);
            if (entityA === undefined || entityB === undefined) {
              if (event.started) {
                const a = entityA ?? created.steppedEntity?.(event.slotA);
                const b = entityB ?? created.steppedEntity?.(event.slotB);
                if (a !== undefined && b !== undefined) dropped.add(a, b, event);
              }
              noteChunk(event, entityA, entityB);
              continue;
            }
            // Both destroyed before the step: nobody is left to tell.
            if (ending.has(entityA) && ending.has(entityB)) continue;
            // A body asleep (a dormant entity) starts nothing: the pair is found again after the wake.
            // The `stopped` of a pair whose `started` was dropped goes too; one that was heard passes.
            if (event.started) {
              if (dormant(entityA) || dormant(entityB)) {
                dropped.add(entityA, entityB, event);
                continue;
              }
            } else if (dropped.take(entityA, entityB, event)) {
              continue;
            }
            touches.note(entityA, event.aColliderId, entityB, event.started);
            touches.note(entityB, event.bColliderId, entityA, event.started);
            event.entityA = entityA;
            event.entityB = entityB;
            records[count++] = event;
          }
          if (count === 0) return;
          report(
            "physics:collision",
            engine.hooks.callHookWith(callCollision, "physics:collision", [none]),
          );
          // Asked after the hook: it may have added the first `onContact`.
          const listening = createContactRegistry().peek(engine);
          if (listening?.entries.length) {
            for (const contact of read()) listening.emit(contact);
          }
          created.onContacts?.(read());
          created.onContactsLazy?.(read);
          touches.flush();
        });
        adapters.set(host, created);

        /** A sync hook has nothing to report: no call, `reportRejectedHook` allocates on entry. */
        function report(hook: string, result: unknown): void {
          if (result !== undefined) reportRejectedHook(engine, name, hook, result);
        }

        /** An engine with no bridge has no dormant entity. */
        function dormant(id: EntityId): boolean | undefined {
          const bridge = engine.tryInject("wasm:bridge");
          return bridge?.isEntityDormant(entityIndex(id), entityGeneration(id));
        }

        /** A side with no entity, now or at the last step, is a tilemap chunk. */
        function noteChunk(
          event: InternalCollisionEvent,
          entityA: EntityId | undefined,
          entityB: EntityId | undefined,
        ): void {
          const entity = entityA ?? entityB;
          const aIsChunk = entityA === undefined;
          const slot = aIsChunk ? event.slotA : event.slotB;
          // An owner at the last step is a changed owner, not a chunk.
          if (entity === undefined || created.steppedEntity?.(slot) !== undefined) return;
          const own = aIsChunk ? event.bColliderId : event.aColliderId;
          if (!event.started || !dormant(entity)) touches.note(entity, own, slot, event.started);
        }

        function noteSide(
          slot: number,
          reportedId: number | undefined,
          started: boolean,
          removed: boolean | undefined,
        ): void {
          const sensorId = created.resolveSensorId(slot, reportedId);
          if (sensorId === undefined) return;
          const entityId = created.resolveEntity(slot, removed, !started);
          if (entityId === undefined) return;
          const state = touches.sensors.update(entityId, sensorId, started);
          if (state === undefined) return;
          const sensorRegistry = createSensorRegistry().peek(engine);
          // Nobody to tell: past the first transition of a step, no copy and no call.
          if (heard === false && !sensorRegistry?.entries.length) return;
          const told = { ...state };
          sensorRegistry?.emit(sensorId, entityId, told.isActive ? "enter" : "exit");
          report(
            "physics:sensor:changed",
            heard
              ? engine.hooks.callHook("physics:sensor:changed", entityId, sensorId, told)
              : engine.hooks.callHookWith(callSensor, "physics:sensor:changed", [
                  entityId,
                  sensorId,
                  told,
                ]),
          );
        }
      },
      teardown() {
        const slot = tryUseEngine();
        if (slot === undefined) return;
        const host = asFullEngine(slot);
        const release = releases.get(host);
        const current = adapters.get(host);
        releases.delete(host);
        adapters.delete(host);
        release?.();
        current?.dispose();
      },
    };
  });
}
