/**
 * @file Sensor test seams of the 3D plugin. `onSensorEnter` and `onSensorExit` are the ones
 * of `@gwenjs/physics-core`.
 *
 * Callbacks live on the current engine's shared sensor registry.
 */
import { useEngine } from "@gwenjs/core";
import type { GwenEngine } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/schema";
import { createSensorRegistry } from "@gwenjs/physics-core";
import type { SensorRegistry } from "@gwenjs/physics-core";

export { onSensorEnter, onSensorExit } from "@gwenjs/physics-core";

/**
 * Dispatch a sensor-enter event to all callbacks registered for `sensorId`.
 *
 * Test seam (`packages/physics3d/tests/composables/on-sensor.test.ts:35`).
 * The plugin does not call it. Kept until the follow-up that deletes the
 * `_dispatch*` seams of both physics packages.
 *
 * @param sensorId - The collider ID of the sensor that was entered.
 * @param entityId - Packed slot index of the entity that entered.
 * @internal
 */
export function _dispatchSensorEnter(sensorId: number, entityId: EntityId): void {
  sensorRegistry()?.emit(sensorId, entityId, "enter");
}

/**
 * Dispatch a sensor-exit event to all callbacks registered for `sensorId`.
 *
 * @param sensorId - The collider ID of the sensor that was exited.
 * @param entityId - Packed slot index of the entity that exited.
 * @internal
 */
export function _dispatchSensorExit(sensorId: number, entityId: EntityId): void {
  sensorRegistry()?.emit(sensorId, entityId, "exit");
}

/**
 * Remove callbacks for one sensor.
 * A number clears callbacks registered outside an actor.
 * A bigint plus `sensorId` clears that entity only.
 * No arguments clears every callback on this engine.
 */
export function _clearSensorCallbacks(sensorOrEntity?: number | EntityId, sensorId?: number): void {
  const registry = sensorRegistry();
  if (registry === undefined) return;
  if (sensorOrEntity === undefined) {
    registry.entries.length = 0;
    return;
  }
  if (typeof sensorOrEntity === "number") {
    const callbacks: Array<(entityId: EntityId) => void> = [];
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

/** Drop every sensor callback owned by `engine`. */
export function clearEngineSensors(engine: GwenEngine): void {
  const registry = createSensorRegistry().peek(engine);
  if (registry === undefined) return;
  registry.entries.length = 0;
}

function sensorRegistry(): SensorRegistry | undefined {
  return createSensorRegistry().peek(useEngine("Physics3DPlugin"));
}
