/** @file Zone states kept past their scene instance: one table per engine, keyed `<scene>/<zone>`. */

/** A zone state, boxed so an `undefined` state is told from none. */
export type KeptState = { readonly value: unknown };

const tables = new WeakMap<object, Map<string, KeptState>>();

/** The states `useZones({ persist: true })` keeps for `engine`. They die with the engine. */
export function keptStates(engine: object): Map<string, KeptState> {
  let table = tables.get(engine);
  if (table === undefined) tables.set(engine, (table = new Map()));
  return table;
}
