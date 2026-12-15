/**
 * Type guards for values read at a runtime boundary. None of them reads a member by a name it
 * receives: a guard only says what a value is, then the caller reads literal keys.
 */

/**
 * True when `k` is a key of `o`. Narrows `k`, so `o[k]` is typed and a Proxy trap on `o` still runs.
 * @internal
 */
export function hasKey<T extends object>(o: T, k: PropertyKey): k is keyof T {
  return k in o;
}

/**
 * True for a non-null object. The caller then reads literal keys such as `value.name`.
 * A function is not a record here: use {@link isObjectLike} when a function is a valid value.
 * @internal
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * True for a non-null object or a function. The caller then reads literal keys.
 * @internal
 */
export function isObjectLike(value: unknown): value is Record<string, unknown> {
  return isRecord(value) || typeof value === "function";
}
