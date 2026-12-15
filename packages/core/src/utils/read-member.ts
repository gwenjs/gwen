/**
 * Read `target[key]` for a value of unknown shape, without a cast and without `in`.
 *
 * An object or a function is read in place, so a Proxy whose `get` trap serves the key is read
 * like any other object. A primitive is boxed and reads `undefined` for a key it lacks. `null`
 * and `undefined` throw the `TypeError` of a direct read (`Cannot read properties of null
 * (reading '...')`).
 *
 * @internal
 */
export function readMember(target: unknown, key: string | symbol): unknown {
  if (isReadable(target)) return target[key];
  if (target === null || target === undefined) {
    const shown = target === null ? "null" : "undefined";
    throw new TypeError(`Cannot read properties of ${shown} (reading '${String(key)}')`);
  }
  return Object(target)[key];
}

function isReadable(value: unknown): value is Record<string | symbol, unknown> {
  return typeof value === "function" || (typeof value === "object" && value !== null);
}
