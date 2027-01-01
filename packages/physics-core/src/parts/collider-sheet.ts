/** The parts and the sheet of the colliders of an actor, in both dimensions. Types only. */

import type {
  BoxColliderOptions,
  CapsuleColliderOptions,
  Dim,
  SphereColliderOptions,
} from "../types.js";

/** Names a part cannot take: members of what `useColliders` will return. */
export type ReservedPartName = "onTouch" | "onLeave" | "touching" | "flipX" | "fits" | "follow";

interface PartState {
  /** `false`: the part starts off. @default true */
  readonly enabled?: boolean;
}

type BoxPart<D extends Dim> = BoxColliderOptions<D> &
  PartState & { readonly radius?: never; readonly height?: never };

type SpherePart<D extends Dim> = SphereColliderOptions<D> &
  PartState & {
    readonly w?: never;
    readonly h?: never;
    readonly d?: never;
    readonly height?: never;
  };

type CapsulePart<D extends Dim> = CapsuleColliderOptions<D> &
  PartState & { readonly w?: never; readonly h?: never; readonly d?: never };

/** One entry of a sheet. Its shape is read from its fields: mixing them is a type error. */
export type ColliderPart<D extends Dim> = BoxPart<D> | SpherePart<D> | CapsulePart<D>;

/** The parts of a sheet, by name. A {@link ReservedPartName} takes no part. */
export type ColliderParts<Name extends string, D extends Dim> = {
  readonly [K in Name]: K extends ReservedPartName ? never : ColliderPart<D>;
};

/** Named colliders, as plain data. */
export interface ColliderSheet<Name extends string, D extends Dim> {
  readonly parts: ColliderParts<Name, D>;
  /** The names in the order of the sheet. */
  readonly order: readonly Name[];
}
