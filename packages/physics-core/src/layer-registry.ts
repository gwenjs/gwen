/**
 * The bits of the groups of one collider and of one query.
 */

import { GwenError } from "@gwenjs/schema";
import { tableId, type PhysicsGroup } from "./collision-groups.js";
import { PhysicsErrorCodes } from "./errors.generated.js";
import type { GroupSelector } from "./types.js";

/** What the options of one collider say about who it touches. */
export interface ColliderBits {
  readonly group?: PhysicsGroup | undefined;
}

/** Mask with every bit set. */
export const EVERY_BIT = 0xffffffff;

/** Dev only: a world holds one table, that of the first group used in it. */
function checkTable(first: PhysicsGroup, group: PhysicsGroup): void {
  if (first[tableId] === group[tableId]) return;
  throw new GwenError(
    PhysicsErrorCodes.SECOND_COLLISION_TABLE,
    `Group "${group.name}" and group "${first.name}" come from two tables, and a ` +
      `world holds one. Keep one table. After an edit of the table, reload the page.`,
    { composable: "defineCollisions" },
  );
}

/** What a query is given in place of a group. */
function refuse(what: string): never {
  throw new GwenError(PhysicsErrorCodes.INVALID_COLLISION_GROUPS, what, {
    composable: "defineCollisions",
    hint: __GWEN_DEV__ ? "Use a group of `defineCollisions`." : undefined,
  });
}

/** `true` for a group. Plain JS can give a query anything. */
function isGroup(value: unknown): value is PhysicsGroup {
  return typeof value === "object" && value !== null && "membership" in value;
}

/**
 * Reads the bits of groups. One per plugin, so one per world.
 */
export class CollisionBits {
  // Dev only, and `declare`: a production build has no such field.
  /** The first group used: its table is the one of this world. */
  declare private first?: PhysicsGroup;
  declare private warned?: boolean;

  /**
   * The membership and the filter of one collider, in both dimensions: those of its `group`,
   * every bit with none. Dev only: a `layer` or a `mask` left by plain JS warns, once.
   *
   * @throws {GwenError} Dev only: `PHYSICS:SECOND_COLLISION_TABLE` for a group of another table
   * than the first one used here.
   */
  bitsOf(
    options: ColliderBits,
    owner: { readonly log: { warn(message: string): void } },
  ): [membership: number, filter: number] {
    if (__GWEN_DEV__) {
      if (
        !this.warned &&
        (("layer" in options && options.layer !== undefined) ||
          ("mask" in options && options.mask !== undefined))
      ) {
        this.warned = true;
        owner.log.warn(
          "[PHYSICS:LAYER_OPTION_REMOVED] A collider has a `layer` or a `mask`, which has no " +
            "effect any more. Remove it and use `group` of `defineCollisions`.",
        );
      }
    }
    const { group } = options;
    if (group === undefined) return [EVERY_BIT, EVERY_BIT];
    if (__GWEN_DEV__) checkTable((this.first ??= group), group);
    return [group.membership, group.filter];
  }

  /**
   * The mask of one side of a query. Unset is every bit, an empty list is
   * `emptyList`. A group is its `membership`, and a list is OR-ed.
   *
   * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for anything else, an unset item of a
   * list included.
   * @throws {GwenError} Dev only: `PHYSICS:SECOND_COLLISION_TABLE` for a group of another table
   * than the first one used here.
   */
  queryBits(sel: GroupSelector | undefined, emptyList: number): number {
    if (sel === undefined) return EVERY_BIT;
    if (Array.isArray(sel) && sel.length === 0) return emptyList;
    if (!Array.isArray(sel)) return this.membershipOf(sel);
    let mask = 0;
    // `for of` visits a hole too, as `undefined`.
    for (const item of sel) mask |= this.membershipOf(item);
    return mask >>> 0;
  }

  private membershipOf(sel: unknown): number {
    if (isGroup(sel)) {
      if (__GWEN_DEV__) checkTable((this.first ??= sel), sel);
      return sel.membership;
    }
    const object = typeof sel === "object" && sel !== null;
    const given = typeof sel === "string" ? `"${sel}"` : object ? "an object" : String(sel);
    refuse(`The \`groups\` of a query hold ${given}, which is not a group.`);
  }
}
