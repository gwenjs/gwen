/**
 * The JS-level boundary that receives untyped data: calls `fn` as a method of `self` with `args`.
 * A test of a runtime guard goes through it to hand the guard a value its type refuses.
 *
 * @param {unknown} fn - The function to call. A non-function throws a TypeError.
 * @param {unknown} self - The `this` of the call.
 * @param {readonly unknown[]} args - The arguments, as they are.
 * @returns {unknown} What `fn` returned.
 */
export function callUntyped(fn, self, args) {
  return fn.apply(self, args);
}
