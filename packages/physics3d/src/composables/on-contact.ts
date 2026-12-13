/**
 * @file Contact test seams of the 3D plugin. `onContact` is the one of `@gwenjs/physics-core`.
 *
 * Callbacks live on the current engine. Engine A never receives engine B's contacts.
 */
import { useEngine } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { createContactRegistry } from "@gwenjs/physics-core";
import type { CollisionContact } from "../types/events";

export { onContact } from "@gwenjs/physics-core";

/**
 * Dispatch a contact event to all registered callbacks.
 *
 * Test and bench seam (`packages/physics3d/bench/timing-gate.test.ts:80`).
 * The plugin does not call it. Kept until the follow-up that deletes the
 * `_dispatch*` seams of both physics packages.
 *
 * @param event - The contact event to dispatch.
 * @internal
 */
export function _dispatchContactEvent(event: CollisionContact): void {
  createContactRegistry().peek(useEngine("Physics3DPlugin"))?.emit(event);
}

/**
 * Remove all registered contact callbacks.
 *
 * Test and bench seam (`packages/physics3d/bench/timing-gate.test.ts:70`).
 * Kept until the follow-up that deletes the `_dispatch*` seams of both
 * physics packages.
 *
 * @internal
 */
export function _clearContactCallbacks(): void {
  const registry = createContactRegistry().peek(useEngine("Physics3DPlugin"));
  if (registry === undefined) return;
  registry.entries.length = 0;
}

/** Drop every contact callback owned by `engine`. */
export function clearEngineContacts(engine: GwenPluginEngine): void {
  const registry = createContactRegistry().peek(engine);
  if (registry === undefined) return;
  registry.entries.length = 0;
}
