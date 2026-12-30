/**
 * The bits of the groups of one collider and of one query.
 */

import { GwenError } from "@gwenjs/schema";
import { listed, type PhysicsGroup } from "./collision-groups.js";
import { PhysicsErrorCodes } from "./errors.generated.js";
import type { GroupSelector } from "./types.js";

/** What the options of one collider say about who it touches. */
export interface ColliderBits {
  readonly group?: PhysicsGroup | undefined;
}

/** Who a warning is logged for. */
export interface ColliderOwner {
  readonly log: { warn(message: string): void };
}

/** Mask with every bit set. */
export const EVERY_BIT = 0xffffffff;

/** What a query is given in place of a group. */
function refuse(what: string): never {
  throw new GwenError(PhysicsErrorCodes.INVALID_COLLISION_GROUPS, what, {
    composable: "defineCollisions",
    hint: __GWEN_DEV__ ? "Use a group of `defineCollisions`." : undefined,
  });
}

/** `true` for a group. Plain JS can give a query anything. */
function isGroup(value: unknown): value is PhysicsGroup {
  return typeof value === "object" && value !== null && listed in value;
}

/** Dev only: warns of a `layer` or a `mask` left by plain JS. `true` when it did. */
export function warnRemovedOptions(options: ColliderBits, owner: ColliderOwner): boolean {
  if (
    !(
      ("layer" in options && options.layer !== undefined) ||
      ("mask" in options && options.mask !== undefined)
    )
  ) {
    return false;
  }
  owner.log.warn(
    "[PHYSICS:LAYER_OPTION_REMOVED] A collider has a `layer` or a `mask`, which has no " +
      "effect any more. Remove it and use `group` of `defineCollisions`.",
  );
  return true;
}

/** The bit of one item of a query: what `bitOf` says of a group, a refusal of anything else. */
function queried(item: unknown, bitOf: (group: PhysicsGroup) => number): number {
  if (isGroup(item)) return bitOf(item);
  const object = typeof item === "object" && item !== null;
  const given = typeof item === "string" ? `"${item}"` : object ? "an object" : String(item);
  refuse(`The \`groups\` of a query hold ${given}, which is not a group.`);
}

/**
 * The mask of one side of a query. Unset is every bit, an empty list is
 * `emptyList`. A group is its bit, and a list is OR-ed.
 */
export function queryMask(
  sel: GroupSelector | undefined,
  emptyList: number,
  bitOf: (group: PhysicsGroup) => number,
): number {
  if (sel === undefined) return EVERY_BIT;
  if (Array.isArray(sel) && sel.length === 0) return emptyList;
  if (!Array.isArray(sel)) return queried(sel, bitOf);
  let mask = 0;
  // `for of` visits a hole too, as `undefined`.
  for (const item of sel) mask |= queried(item, bitOf);
  return mask >>> 0;
}
