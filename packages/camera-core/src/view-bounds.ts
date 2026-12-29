/** @file What an orthographic camera shows along one axis, and the clamp of its bounds. */

/** The world units that `pixels` screen pixels show at `zoom`. */
export function viewSize(pixels: number, zoom: number): number {
  return pixels / zoom;
}

/**
 * `value` held in [`min`, `max`] with the `size` world units of a view around it. A view not
 * smaller than its bounds stays at their middle. A size that is not positive and finite holds
 * `value` itself.
 */
export function holdAxis(value: number, min: number, max: number, size: number): number {
  if (size > 0 && size < Infinity) {
    if (max - min <= size) return (min + max) / 2;
    return Math.max(min + size / 2, Math.min(max - size / 2, value));
  }
  return Math.max(min, Math.min(max, value));
}
