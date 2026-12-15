/**
 * Read `target[key]` for a value of unknown shape, without a cast and without `in`.
 *
 * An object or a function is read in place, so a Proxy whose `get` trap serves the key is read
 * like any other object. A primitive is boxed and reads `undefined` for a key it lacks. `null`
 * and `undefined` are read directly, so the engine raises its own `TypeError` (`Cannot read
 * properties of null (reading '...')`).
 *
 * @internal
 */
export function readMember(target: unknown, key: string | symbol): unknown {
  if (isReadable(target)) return target[key];
  if (target === null || target === undefined) return anyThis.call(target, key);
  return Object(target)[key];
}

function isReadable(value: unknown): value is Record<string | symbol, unknown> {
  return typeof value === "function" || (typeof value === "object" && value !== null);
}

/**
 * Strict-mode `this` stays `null` or `undefined`: the read below throws the native `TypeError`.
 * `Function.call` takes any `this`, so the caller needs no cast.
 */
function readOnThis(this: Record<string | symbol, unknown>, key: string | symbol): unknown {
  return this[key];
}

/** `readOnThis` seen as a plain `Function`: its `call` takes any `this`. */
const anyThis: Function = readOnThis;
