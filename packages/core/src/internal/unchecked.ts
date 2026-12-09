import type { GwenPlugin, GwenPluginName } from "@gwenjs/schema";

/**
 * Removes and returns the last element of an array the caller knows is not empty.
 *
 * Same contract as `uncheckedAt` of `@gwenjs/kit`: a plain inlinable function, no branch, no allocation.
 *
 * @param array - Array holding at least one element.
 * @returns The removed element, typed without `undefined`.
 * @internal
 */
export function popUnchecked<T>(array: T[]): T {
  return array.pop() as T; // boundary: caller proved the array is not empty
}

/**
 * Reads `map.get(key)` for a key the caller already proved present.
 *
 * @param map - Map holding `key`.
 * @param key - Key checked with `map.has(key)` by the caller.
 * @returns The stored value, typed without `undefined`.
 * @internal
 */
export function getUnchecked<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  return map.get(key) as V; // boundary: caller proved the key is present
}

/**
 * The actor plugin name a pool requires.
 *
 * That name is chosen at runtime, so it is not a key of `GwenPluginRegistry`.
 * The pool's requirement is still that plugin.
 *
 * @param plugin - Actor plugin the pool follows.
 * @returns That plugin's `name`.
 * @internal
 */
export function ownedPluginName(plugin: GwenPlugin): GwenPluginName {
  return plugin.name as GwenPluginName; // boundary: the pool requires this actor plugin's runtime name
}
