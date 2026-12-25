/**
 * The polygon and polyline colliders of the actor body. The shared writer imports nothing of this
 * file, so a game that declares neither does not ship it. Rust alone refuses bad points.
 */
import type { ColliderOptions } from "../types/index";
import type { Collider2D } from "./actor-body";
import { COLLIDER_A, COLLIDER_B, COLLIDER_KIND } from "./body-record";

/**
 * `points` are in world units from the body, moved by `offsetX` and `offsetY`. A polygon is convex
 * and closed by itself; a polyline is open and weighs nothing.
 */
export type PointsOptions = Omit<ColliderOptions, "colliderId"> & {
  readonly points: readonly { readonly x: number; readonly y: number }[];
};

/** `kind` is the collider kind of the record layout. The points are copied here. */
function overPoints(
  shape: "polygon" | "polyline",
  kind: number,
  { points, ...common }: PointsOptions,
): Collider2D {
  const own = points.map(({ x, y }) => ({ x, y }));
  const values = own.flatMap(({ x, y }) => [x, y]);
  return {
    ...common,
    shape,
    points: own,
    tail: {
      length: values.length,
      write(words, floats, base, start) {
        words[base + COLLIDER_KIND] = kind;
        words[base + COLLIDER_A] = start;
        words[base + COLLIDER_B] = own.length;
        floats.set(values, start);
      },
    },
  };
}

export const polygonCollider = (options: PointsOptions): Collider2D =>
  overPoints("polygon", 3, options);

export const polylineCollider = (options: PointsOptions): Collider2D =>
  overPoints("polyline", 4, options);
