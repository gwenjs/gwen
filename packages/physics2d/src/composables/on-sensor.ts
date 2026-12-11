/**
 * @file Sensor test seams of the 2D plugin. `onSensorEnter` and `onSensorExit` are the ones
 * of `@gwenjs/physics-core`.
 */
import { useEngine } from "@gwenjs/core";
import type { GwenEngine } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/schema";
import { createSensorRegistry } from "@gwenjs/physics-core";

export { onSensorEnter, onSensorExit } from "@gwenjs/physics-core";

type SensorCallback = (entityId: EntityId) => void;

/** @internal Called by tests for sensor enter events on this engine. */
export function _dispatchSensorEnter(sensorId: number, entityId: EntityId): void {
  createSensorRegistry().peek(useEngine("Physics2DPlugin"))?.emit(sensorId, entityId, "enter");
}

/** @internal Called by tests for sensor exit events on this engine. */
export function _dispatchSensorExit(sensorId: number, entityId: EntityId): void {
  createSensorRegistry().peek(useEngine("Physics2DPlugin"))?.emit(sensorId, entityId, "exit");
}

/**
 * Remove callbacks for one sensor.
 * A number clears callbacks registered outside an actor.
 * An entity id plus `sensorId` clears that entity only.
 * The registry defers a removal requested during `emit`.
 */
export function _clearSensorCallbacks(sensorOrEntity: number | EntityId, sensorId?: number): void {
  const registry = createSensorRegistry().peek(useEngine("Physics2DPlugin"));
  if (registry === undefined) return;
  if (typeof sensorOrEntity === "number") {
    const callbacks: SensorCallback[] = [];
    for (const entry of registry.entries) {
      if (entry.sensorId !== sensorOrEntity || entry.ownerEntityId !== undefined) continue;
      callbacks.push(entry.cb);
    }
    registry.remove(callbacks);
    return;
  }
  if (sensorId === undefined) return;
  registry.removeOwned(sensorOrEntity, sensorId);
}

/** @internal Drop every sensor callback owned by `engine`. */
export function clearEngineSensors(engine: GwenEngine): void {
  const entries = createSensorRegistry().peek(engine)?.entries;
  if (entries !== undefined) entries.length = 0;
}
