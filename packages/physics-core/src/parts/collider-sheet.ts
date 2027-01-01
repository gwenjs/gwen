/** Stub: the parts and the sheet of the colliders. */

import type {
  BoxColliderOptions,
  CapsuleColliderOptions,
  Dim,
  SphereColliderOptions,
} from "../types.js";

export type ReservedPartName = never;

export type ColliderPart<D extends Dim> =
  | BoxColliderOptions<D>
  | SphereColliderOptions<D>
  | CapsuleColliderOptions<D>;

export type ColliderParts<Name extends string, D extends Dim> = {
  readonly [K in Name]: ColliderPart<D>;
};

export interface ColliderSheet<Name extends string, D extends Dim> {
  readonly parts: ColliderParts<string, D>;
  readonly order: readonly string[];
}
