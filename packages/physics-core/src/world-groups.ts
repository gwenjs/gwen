/** The bits of a world, 2D or 3D. */

import { GwenError } from "@gwenjs/schema";
import { devKey, listed, MAX_GROUPS, type PhysicsGroup } from "./collision-groups.js";
import { PhysicsErrorCodes } from "./errors.generated.js";
import {
  EVERY_BIT,
  queryMask,
  warnRemovedOptions,
  type ColliderBits,
  type ColliderOwner,
} from "./layer-registry.js";
import type { GroupSelector } from "./types.js";

/**
 * Each group takes a bit at its first use in a world, whatever its table. One per plugin, so one
 * per world. A refused call takes no bit.
 */
export class WorldGroups {
  declare private warned?: boolean;
  /** By group, or in dev by what a hot reload keeps of it. */
  private readonly bits = new Map<{ readonly name: string }, number>();

  /**
   * The membership and the filter of one collider: its `group` and those it lists, or every bit.
   * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for the 33rd group of the world.
   */
  bitsOf(options: ColliderBits, owner: ColliderOwner): [membership: number, filter: number] {
    if (__GWEN_DEV__) this.warned ||= warnRemovedOptions(options, owner);
    const { group } = options;
    if (group === undefined) return [EVERY_BIT, EVERY_BIT];
    return this.whole(() => {
      const membership = this.bitOf(group);
      let filter = 0;
      for (const link of group[listed]) filter |= this.bitOf(link);
      return [membership, filter >>> 0];
    });
  }

  /** What {@link freeAfter} takes, read before a call that can be refused. */
  get taken(): number {
    return this.bits.size;
  }

  /** Runs one call of the game. If it throws, the bits it took are free again. */
  whole<T>(call: () => T): T {
    const taken = this.bits.size;
    try {
      return call();
    } catch (error) {
      this.freeAfter(taken);
      throw error;
    }
  }

  /**
   * The mask of one side of a query: unset is every bit, `[]` is `emptyList`.
   * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for a non-group or the 33rd group.
   */
  queryBits(sel: GroupSelector | undefined, emptyList: number): number {
    const taken = this.bits.size;
    try {
      return queryMask(sel, emptyList, this.bitOf);
    } catch (error) {
      this.freeAfter(taken);
      throw error;
    }
  }

  /** The bit of a group, the next free one at its first use. A query makes no function. */
  private readonly bitOf = (group: PhysicsGroup): number => {
    const key = __GWEN_DEV__ ? (group[devKey] ?? group) : group;
    let bit = this.bits.get(key);
    if (bit === undefined) {
      if (this.bits.size === MAX_GROUPS) {
        const names = [...this.bits.keys()].map(({ name }) => name);
        throw new GwenError(
          PhysicsErrorCodes.INVALID_COLLISION_GROUPS,
          `Group "${group.name}" is one more than the ${MAX_GROUPS} groups of a world: ${names.join(", ")}.`,
          { composable: "defineCollisions" },
        );
      }
      bit = (1 << this.bits.size) >>> 0;
      this.bits.set(key, bit);
    }
    return bit;
  };

  /** Frees the bits taken since `taken` was read: the call was refused. */
  freeAfter(taken: number): void {
    for (const key of [...this.bits.keys()].slice(taken)) this.bits.delete(key);
  }
}
