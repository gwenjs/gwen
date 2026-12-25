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
import { createSensorTracker } from "./sensor-tracker.js";
import type { PhysicsSensorTracker } from "./sensor-tracker.js";
import { touchTables, type Touches } from "./touches.js";
import type { CollisionContact, Dim } from "./types.js";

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
 * When the resolved contact list is empty, the plugin calls neither
 * `physics:collision`, nor `onContact`, nor `onContacts`. Sensor transitions of
 * that frame still run. Otherwise the order continues with `physics:collision`,
 * `onContact`, `onContacts`, then the `onEnter` / `onExit` of actor colliders.
 * A rejected `physics:collision` or `physics:sensor:changed` handler is reported.
 * A `started` that names a dormant entity is dropped, never queued, and so is the `stopped` of that
 * pair: the pair is detected again after the wake if it still touches. A `stopped` of a pair that
 * was delivered passes, asleep or not. A `started` whose owner changed before its delivery is
 * dropped the same way, when the adapter has `steppedEntity`.
 * A removed collider resolves to the owner it had. Two destroyed entities get no end.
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
 *   The third argument is that plugin instance's sensor tracker.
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
        const tracker = createSensorTracker();
        const created = makeAdapter(engine, config, { sensors: tracker.sensors });
        const pool: InternalCollisionEvent[] = [];
        const dropped = createDroppedPairs();
        let stepped = false;
        // Destroyed entities: before the next step, and before the last one.
        let destroyed = new Set<EntityId>();
        let ending = new Set<EntityId>();
        engine.provide(serviceKey, created.api);
        engine.hooks.hook("entity:destroy", (entityId) => {
          tracker.forget(entityId);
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
          for (let index = 0; index < written; index += 1) {
            const event = pool[index];
            if (event === undefined) continue;
            noteSide(event.slotA, event.aColliderId, event.started, event.aRemoved);
            noteSide(event.slotB, event.bColliderId, event.started, event.bRemoved);
          }
          const touches = touchTables().peek(engine);
          touches?.begin();
          const contacts: CollisionContact[] = [];
          for (let index = 0; index < written; index += 1) {
            const event = pool[index];
            if (event === undefined) continue;
            const entityA = created.resolveEntity(event.slotA, event.aRemoved, !event.started);
            const entityB = created.resolveEntity(event.slotB, event.bRemoved, !event.started);
            if (entityA === undefined || entityB === undefined) {
              if (event.started) {
                const a = entityA ?? created.steppedEntity?.(event.slotA);
                const b = entityB ?? created.steppedEntity?.(event.slotB);
                if (a !== undefined && b !== undefined) dropped.add(a, b);
              }
              if (touches !== undefined) noteChunk(touches, event, entityA, entityB);
              continue;
            }
            // Both destroyed before the step: nobody is left to tell.
            if (ending.has(entityA) && ending.has(entityB)) continue;
            // A body asleep (a dormant entity) starts nothing: the pair is found again after the wake.
            // The `stopped` of a pair whose `started` was dropped goes too; one that was heard passes.
            if (event.started && (dormant(entityA) || dormant(entityB))) {
              dropped.add(entityA, entityB);
              continue;
            }
            // Before `dropped.take`, which counts per entity pair and could take the end of another
            // collider. The table counts per collider, and ignores an end with no start kept.
            touches?.note(entityA, event.aColliderId, entityB, event.started);
            touches?.note(entityB, event.bColliderId, entityA, event.started);
            if (!event.started && dropped.take(entityA, entityB)) continue;
            const contact: CollisionContact = {
              entityA,
              entityB,
              started: event.started,
            };
            if (event.aColliderId !== undefined) contact.aColliderId = event.aColliderId;
            if (event.bColliderId !== undefined) contact.bColliderId = event.bColliderId;
            contacts.push(contact);
          }
          // An end that `dropped` took is no contact, and may still have queued an exit.
          if (contacts.length === 0) return void touches?.flush();
          reportRejectedHook(
            engine,
            name,
            "physics:collision",
            engine.hooks.callHook("physics:collision", contacts),
          );
          const contactRegistry = createContactRegistry().peek(engine);
          if (contactRegistry !== undefined) {
            for (const contact of contacts) contactRegistry.emit(contact);
          }
          created.onContacts?.(contacts);
          touches?.flush();
        });
        adapters.set(host, created);

        /** An engine with no bridge has no dormant entity. */
        function dormant(id: EntityId): boolean | undefined {
          const bridge = engine.tryInject("wasm:bridge");
          return bridge?.isEntityDormant(entityIndex(id), entityGeneration(id));
        }

        /** A side with no entity, now or at the last step, is a tilemap chunk. */
        function noteChunk(
          touches: Touches,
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
          const applied = tracker.apply(entityId, sensorId, started);
          if (!applied.changed) return;
          const sensorRegistry = createSensorRegistry().peek(engine);
          if (applied.state.isActive) sensorRegistry?.emit(sensorId, entityId, "enter");
          else sensorRegistry?.emit(sensorId, entityId, "exit");
          reportRejectedHook(
            engine,
            name,
            "physics:sensor:changed",
            engine.hooks.callHook("physics:sensor:changed", entityId, sensorId, applied.state),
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
