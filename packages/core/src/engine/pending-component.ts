/**
 * Public read of a component as the ops an open chunk loop holds back will leave it.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import type { ComponentDefinition, ComponentSchema, InferComponent } from "../schema.js";
import type { EntityId } from "../types/entity.js";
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
 * While a chunk loop is open the engine holds back `addComponent`, `removeComponent` and
 * `destroyEntity`, so `getComponent` and `hasComponent` still answer the rows as they were. This
 * counts what is held back: the values of a waiting add, with its defaults, and `undefined` for a
 * row that is or will be gone. With nothing waiting on the row it is `getComponent`.
 *
 * The result is a snapshot: writing in it changes nothing. Read it again after another write.
 *
 * @param engine - The engine that owns the entity.
 * @param id - The entity to read.
 * @param def - The component to read.
 * @returns The row, or `undefined` when the entity is or will be without it.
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
