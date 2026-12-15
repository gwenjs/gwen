/** Calls `fn` as a method of `self` with `args`; every parameter is `unknown` on purpose. */
export function callUntyped(fn: unknown, self: unknown, args: readonly unknown[]): unknown;
