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
