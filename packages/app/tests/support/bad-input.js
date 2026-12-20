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

/** Calls `kit.useFeature(value)` with a value of any shape. */
export function useFeatureUnchecked(kit, value) {
  kit.useFeature(value);
}

/**
 * A module whose `features` is any value, as a JS module author may write it. `setup` defaults
 * to a function that does nothing.
 */
export function moduleWithFeaturesUnchecked(name, features, setup = () => {}) {
  return { meta: { name }, features, setup };
}

/** A user config whose `modules` is any value, as a JS `gwen.config` may write it. */
export function configWithModulesUnchecked(modules) {
  return { modules, localModulesDir: false };
}
