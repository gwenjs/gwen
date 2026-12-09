/**
 * Reads `array[index]` where the caller's loop bound or length check already covers the index.
 *
 * `noUncheckedIndexedAccess` types every indexed read as `T | undefined`. In a hot loop the
 * guard `i < array.length` is the proof, and a non-null assertion would hide the read while a
 * new branch would add work. This plain function inlines to the read itself: no branch, no
 * allocation.
 *
 * @param array - Array or typed array being read.
 * @param index - Index the caller's check covers. A read past the end still gives `undefined`.
 * @returns The element at `index`, typed without `undefined`.
 */
export function uncheckedAt<T>(array: ArrayLike<T>, index: number): T {
  return array[index] as T; // boundary: the caller reads under its own loop bound or length check; a short typed array reads undefined here as it did under the former assertion
}
