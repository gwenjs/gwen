/** Stub: the side, the hit and the listeners of a touch. */

import type { ActorDefinition } from "#gwen/actor";
import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { PhysicsGroup } from "../collision-groups.js";
import type { Dim } from "../types.js";

export type Side<D extends Dim> = string;

export interface Hit<Part extends string | undefined, D extends Dim> {
  readonly part: string;
  readonly otherPart: string;
  readonly entity: EntityId;
  readonly group: PhysicsGroup;
  readonly side: Side<D>;
  readonly normal: Readonly<Vec3>;
  readonly point: Readonly<Vec3>;
  readonly velocity: Readonly<Vec3>;
  readonly speed: number;
  readonly sensor: boolean;
}

export type ActorTarget<API> = Pick<ActorDefinition<never, API>, "_instances" | "__api__">;

export interface TouchEvents<Part extends string | undefined, D extends Dim> {
  onTouch(target: PhysicsGroup, fn: (other: EntityId, hit: Hit<Part, D>) => void): void;
  onTouch<API>(target: ActorTarget<API>, fn: (other: EntityId, hit: Hit<Part, D>) => void): void;
  onLeave(target: PhysicsGroup, fn: (other: EntityId) => void): void;
  onLeave<API>(target: ActorTarget<API>, fn: (other: EntityId) => void): void;
}
