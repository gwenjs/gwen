// Plain JS on purpose: a JS consumer reaches the public API with untyped data, and the
// typed API must still accept it or refuse it with its own error. TypeScript would reject
// these calls.

/** Calls a plugin factory with one argument of any shape. */
export function callPluginWith(factory, value) {
  return factory(value);
}
