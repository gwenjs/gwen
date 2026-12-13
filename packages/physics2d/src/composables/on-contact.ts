/**
 * @file Contact test seams of the 2D plugin. `onContact` is the one of `@gwenjs/physics-core`.
 */
import { useEngine } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import type { EntityId } from "@gwenjs/schema";
import {
  clearEngineContacts as clearCoreEngineContacts,
  createContactRegistry,
} from "@gwenjs/physics-core";
import type { CollisionContact } from "../types/index";

export { onContact } from "@gwenjs/physics-core";

/**
 * @internal Called by tests to emit one contact into the shared registry.
 * The registry defers a removal requested during `emit`.
 */
export function _dispatchContactEvent(event: CollisionContact): void {
  createContactRegistry().peek(useEngine("Physics2DPlugin"))?.emit(event);
}

/** @internal Remove this engine's contact callbacks for one entity. */
export function _clearContactCallbacks(entityId: EntityId): void {
  const engine = useEngine("Physics2DPlugin");
  const registry = createContactRegistry().peek(engine);
  if (registry === undefined) return;
  registry.removeEntity(entityId);
}

/** @internal Drop contact and sensor callbacks owned by `engine`. */
export function clearEngineContacts(engine: GwenPluginEngine): void {
  clearCoreEngineContacts(engine);
}
