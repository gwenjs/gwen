/**
 * The types of the 2D queries: `castRay`, `castShape` and their composables.
 */
import type { Vec2 } from "@gwenjs/math";
import type { GroupSelector } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

/** Options of `castRay`. */
export interface CastRayOpts {
  /** Start of the ray. */
  origin: Vec2;
  /** Direction of the ray. It does not have to be a unit vector. */
  direction: Vec2;
  /**
   * Longest distance in world units.
   * @default 100 metres, that is `100 * pixelsPerMeter`
   */
  maxDist?: number | undefined;
  /**
   * The layers the ray sees: a group, a mask, a layer name or a list. A collider is seen when one
   * of its own layers, or its group, is in it.
   * @default every layer
   */
  groups?: GroupSelector | undefined;
  /** An entity whose body the ray passes through. A dead one, or one with no body, skips nothing. */
  ignore?: EntityId | undefined;
  /**
   * `true`: a ray that starts inside a shape hits it at distance 0, with a normal of 0.
   * `false`: it hits the far side.
   * @default true
   */
  solid?: boolean | undefined;
}

/** The shape of a query, with the sizes of the 2D collider composables, in world units. */
export type QueryShape =
  | { type: "box"; w: number; h: number }
  | { type: "sphere"; radius: number }
  /** `height` is the TOTAL height: under `2 * radius` the shape is a ball. */
  | { type: "capsule"; radius: number; height: number };

/** Options of `castShape`: those of `castRay` but `solid`, plus the shape. */
export interface CastShapeOpts extends Omit<CastRayOpts, "solid"> {
  /** The shape that moves from `origin` along `direction`. */
  shape: QueryShape;
  /**
   * Turn of the shape, in radians.
   * @default 0
   */
  angle?: number | undefined;
}

/** The answer of one cast. `castRay` and `castShape` return it, and fill the one you give them. */
export interface RaycastResult {
  /** `true` when the ray hit a collider. Every other field is reset on a miss. */
  hit: boolean;
  /**
   * The entity hit. `undefined` on a miss, on a tilemap chunk, which is no entity, and on a body
   * added since the last step.
   */
  entity: EntityId | undefined;
  /** The `colliderId` of the collider hit, `undefined` when it has none or on a miss. */
  colliderId: number | undefined;
  /** Distance from the origin to the hit, in world units. */
  distance: number;
  /** Outward normal of the surface hit. `(0, 0)` when the ray starts inside a solid shape. */
  normal: Vec2;
  /** The point hit, in world units. */
  point: Vec2;
}

/** Options of `useRaycast`: those of `castRay`, with `origin` as a function. */
export interface RaycastOpts extends Omit<CastRayOpts, "origin"> {
  /** Start of the ray, read at each cast. Default: the world origin. */
  origin?: (() => Vec2) | undefined;
}

/** A {@link RaycastResult} that only the physics writes, in the same vectors at each step. */
export interface RaycastHandle {
  readonly hit: boolean;
  readonly entity: EntityId | undefined;
  readonly colliderId: number | undefined;
  readonly distance: number;
  readonly normal: Readonly<Vec2>;
  readonly point: Readonly<Vec2>;
}

/** The handle `useRaycast` returns. */
export interface UseRaycastHandle extends RaycastHandle {
  /** Stops the ray: the handle reads a miss from then on. Safe to call twice. */
  dispose(): void;
}

/** Options of `useShapeCast`: those of `castShape`, with `origin` and `angle` as functions. */
export interface ShapeCastOpts extends Omit<CastShapeOpts, "origin" | "angle"> {
  /** Start of the shape, read at each cast. Default: the world origin. */
  origin?: (() => Vec2) | undefined;
  /** Turn of the shape, in radians, read at each cast. Default: 0. */
  angle?: (() => number) | undefined;
}

/** The handle `useShapeCast` returns. */
export interface UseShapeCastHandle extends RaycastHandle {
  /** Stops the sweep: the handle reads a miss from then on. Safe to call twice. */
  dispose(): void;
}

/** Options of `useOverlap`, with `origin` and `angle` as functions. */
export interface OverlapOpts {
  /** The shape of the area. */
  shape: QueryShape;
  /** Centre of the shape, read at each step. */
  origin: () => Vec2;
  /** Turn of the shape, in radians, read at each step. Default: 0. */
  angle?: (() => number) | undefined;
  /**
   * The layers the overlap sees: a group, a mask, a layer name or a list.
   * @default every layer
   */
  groups?: GroupSelector | undefined;
  /** An entity that is not listed. A dead one, or one with no body, skips nothing. */
  ignore?: EntityId | undefined;
  /**
   * Most entities listed, a whole number from 0. More than 16 is 16.
   * @default 16
   */
  maxResults?: number | undefined;
}

/** The handle `useOverlap` returns. */
export interface UseOverlapHandle {
  /** The length of `entities`. */
  readonly count: number;
  /** The entities of the area, each once, in no specified order. One array, reused at each step. */
  readonly entities: readonly EntityId[];
  /** Stops the overlap: the list is empty from then on. Safe to call twice. */
  dispose(): void;
}
