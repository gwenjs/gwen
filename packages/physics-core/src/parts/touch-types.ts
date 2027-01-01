/** The side, the hit and the listeners of a touch, in both dimensions. Types only. */

import type { ActorDefinition } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import type { PhysicsGroup } from "../collision-groups.js";
import type { Dim, DimVec } from "../types.js";

/** The side of my part that the other is on. 2D: in the world. 3D: in the frame of my body, front = +Z. */
export type Side<D extends Dim> = D extends "3d"
  ? "top" | "bottom" | "left" | "right" | "front" | "back"
  : "top" | "bottom" | "left" | "right";

/** One touch, seen from me. */
export interface Hit<Part extends string | undefined, D extends Dim> {
  /** My part. `undefined` for a simple collider, which has no name. */
  readonly part: Part;
  /** Their part, when they have a sheet. */
  readonly otherPart: string | undefined;
  /** `undefined`: a tile. */
  readonly entity: EntityId | undefined;
  readonly group: PhysicsGroup | undefined;
  readonly side: Side<D>;
  /** Unit vector in the world, toward me. */
  readonly normal: Readonly<DimVec<D>>;
  readonly point: Readonly<DimVec<D>>;
  /** Their velocity minus mine at `point`, world units per second. */
  readonly velocity: Readonly<DimVec<D>>;
  /** How fast the two closed in along `normal`, world units per second, 0 or more. */
  readonly speed: number;
  /** A sensor is in the pair: `side`, `normal` and `point` are approximate. */
  readonly sensor: boolean;
}

/** An actor as a target: a callback gets its public API. */
export type ActorTarget<API> = Pick<ActorDefinition<never, API>, "_instances" | "__api__">;

/** The listeners of the touches of a collider, or of a sheet. A group target may meet a tile. */
export interface TouchEvents<Part extends string | undefined, D extends Dim> {
  onTouch(target: PhysicsGroup, fn: (other: EntityId | undefined, hit: Hit<Part, D>) => void): void;
  onTouch<API>(target: ActorTarget<API>, fn: (other: API, hit: Hit<Part, D>) => void): void;
  onLeave(target: PhysicsGroup, fn: (other: EntityId | undefined) => void): void;
  onLeave<API>(target: ActorTarget<API>, fn: (other: API) => void): void;
}
