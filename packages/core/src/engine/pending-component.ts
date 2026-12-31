/**
 * Public reads of an entity and of a component as the ops an open chunk loop holds back will leave
 * them.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import type { ComponentDefinition, ComponentSchema, InferComponent } from "../schema.js";
import type { EntityId } from "../types/entity.js";
import { componentRegistryFor } from "./engine-component-registry.js";
import { entityStoreOf, type WaitingRow } from "./engine-entities.js";

/** `deserialize` fills every field of the schema, the fields `InferComponent<D>` describes. */
function isRowOf<D extends ComponentDefinition<ComponentSchema>>(
  def: D,
  row: unknown,
): row is Readonly<InferComponent<D>> {
  return typeof row === "object" && row !== null && Object.keys(def.schema).every((k) => k in row);
}

/** What a read of the row will give once `waiting` is written: a cold write, in a buffer of its own. */
function written(waiting: WaitingRow): Record<string, unknown> {
  const { layout, values, strings } = waiting;
  const view = new DataView(new ArrayBuffer(layout.byteLength));
  layout.serialize(values, view, strings);
  const row = layout.deserialize(view, strings);
  if (__GWEN_DEV__) {
    for (const value of Object.values(row)) Object.freeze(value);
    Object.freeze(row);
  }
  return row;
}

/**
 * What `engine.getComponent(id, def)` will answer once the ops waiting now are applied.
 *
 * While a chunk loop is open the engine holds back `destroyEntity`, `removeComponent` and the add
 * of a component the entity does not have, or whose removal is waiting. An add of a component the
 * entity already has applies at once. `getComponent` and `hasComponent` do not see what waits. This
 * counts it: the values of a waiting add, with its defaults, and `undefined` for a row that is or
 * will be gone. With nothing waiting on the row it is `getComponent`. What the factory of a waiting
 * actor will do is not counted.
 *
 * The result is a snapshot: writing in it changes nothing. Read it again after another write.
 *
 * @param engine - The engine that owns the entity.
 * @param id - The entity to read.
 * @param def - The component to read.
 * @returns The row, or `undefined` when the entity is or will be without it.
 * @throws GwenError `CORE:INVALID_ENTITY_ID` when `id` is not a bigint, also for a component the
 *   engine never registered (`getComponent` answers `undefined` for that one).
 * @throws GwenError `CORE:ENGINE_DISPOSED` once the engine has stopped.
 *
 * @example
 * ```ts
 * for (const chunk of useQuery([Spawner])) {
 *   const id = engine.createEntity();
 *   engine.addComponent(id, Health, { current: 5 });
 *   engine.getComponent(id, Health); // undefined
 *   getComponentAfterPendingOps(engine, id, Health)?.current; // 5
 * }
 * ```
 */
export function getComponentAfterPendingOps<D extends ComponentDefinition<ComponentSchema>>(
  engine: GwenPluginEngine,
  id: EntityId,
  def: D,
): Readonly<InferComponent<D>> | undefined {
  const store = entityStoreOf(engine);
  const waiting = store === undefined ? "stored" : store.rowAfterPendingOps(id, def);
  if (waiting === "stored") return engine.getComponent(id, def);
  if (waiting === undefined) return undefined;
  const row = written(waiting);
  return isRowOf(def, row) ? row : undefined;
}

/**
 * Whether the entity `id` is alive once the creates and destroys waiting now are applied.
 *
 * While a chunk loop is open the engine holds back `createEntity` and `destroyEntity`, so
 * `engine.isAlive` answers `false` for an entity made there and `true` for one destroyed there.
 * This counts both. With nothing waiting it is `engine.isAlive`.
 *
 * Use it to tell a destroyed entity from a live one that has lost a component:
 * {@link getComponentAfterPendingOps} answers `undefined` for both.
 *
 * @param engine - The engine that owns the entity.
 * @param id - The entity to read.
 * @returns `false` for a destroyed entity and for an id whose slot was reused.
 * @throws GwenError `CORE:INVALID_ENTITY_ID` when `id` is not a bigint.
 * @throws GwenError `CORE:ENGINE_DISPOSED` once the engine has stopped (`engine.isAlive` still
 *   answers then).
 *
 * @example
 * ```ts
 * for (const chunk of useQuery([Target])) {
 *   const id = engine.createEntity();
 *   engine.isAlive(id); // false
 *   isAliveAfterPendingOps(engine, id); // true
 * }
 * ```
 */
export function isAliveAfterPendingOps(engine: GwenPluginEngine, id: EntityId): boolean {
  const store = entityStoreOf(engine);
  if (store === undefined) return engine.isAlive(id);
  // A stopped engine throws here, as it does in the sister function.
  componentRegistryFor(engine);
  return store.aliveAfterPendingOps(id);
}
