// Plain JS on purpose: a JS consumer reaches the public API with untyped data, and the
// typed API must refuse it with its own error. TypeScript would reject these calls.

/** Calls `kit.addPlugin(value)` with a value of any shape. */
export function addPluginUnchecked(kit, value) {
  kit.addPlugin(value);
}

/** Calls `kit.addSourceTransform(value)` with a value of any shape. */
export function addSourceTransformUnchecked(kit, value) {
  kit.addSourceTransform(value);
}

/** Removes the `polluted` key a prototype-pollution probe may leave on `Object.prototype`. */
export function removePrototypePollution() {
  delete Object.prototype.polluted;
}
