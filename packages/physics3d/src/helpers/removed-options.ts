/**
 * The `layer` and `mask` plain JS can leave on `options`, for the warning of the build. Dev only:
 * production gets nothing.
 */
export function removedOptions(options: object): object {
  const left = {};
  if (__GWEN_DEV__) {
    if ("layer" in options) Object.assign(left, { layer: options.layer });
    if ("mask" in options) Object.assign(left, { mask: options.mask });
  }
  return left;
}

/** The `density` plain JS can leave on the `options` of a heightfield, for its warning. Dev only. */
export function givenDensity(options: object): object {
  const left = {};
  if (__GWEN_DEV__) {
    if ("density" in options) Object.assign(left, { density: options.density });
  }
  return left;
}
