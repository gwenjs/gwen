/**
 * Collision groups: one typed table that says which groups touch.
 */

import { GwenError } from "@gwenjs/schema";
import { PhysicsErrorCodes } from "./errors.generated.js";

const brand: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsGroup");

/** Dev only, on each group: its whole table, as text. */
export const tableId: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsTable");

/** A membership and a filter are 32 bits wide. */
const MAX_GROUPS = 32;

/** One group of a {@link defineCollisions} table. Only that function makes one. */
export interface PhysicsGroup {
  readonly name: string;
  /** The bit of the group, unsigned. */
  readonly membership: number;
  /** The bits of the groups it touches, unsigned. */
  readonly filter: number;
  readonly [brand]: true;
  readonly [tableId]?: string;
}

function invalidGroups(what: string, hint: string | undefined): GwenError {
  return new GwenError(PhysicsErrorCodes.INVALID_COLLISION_GROUPS, what, {
    composable: "defineCollisions",
    hint,
  });
}

/**
 * Builds the masks of a table of groups. Each key is a group, its list names the groups it touches.
 * One side of a link is enough. A group touches itself only when it lists itself.
 *
 * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for more than 32 groups, or for a listed
 * name that is not a key of the table.
 *
 * @example
 * ```ts
 * export const Groups = defineCollisions({ player: ["ground"], ground: [] });
 * ```
 */
export function defineCollisions<const T extends Readonly<Record<string, readonly string[]>>>(
  table: T & { readonly [K in keyof T]: readonly (keyof T & string)[] },
): { readonly [K in keyof T]: PhysicsGroup };
/* @__NO_SIDE_EFFECTS__ */
export function defineCollisions(
  table: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, PhysicsGroup>> {
  const groups = Object.entries(table).map(([name, links], index) => ({
    name,
    links,
    index,
    filter: 0,
  }));
  if (groups.length > MAX_GROUPS) {
    throw invalidGroups(
      `The table has ${groups.length} groups, the maximum is ${MAX_GROUPS}.`,
      __GWEN_DEV__ ? "Merge the groups that touch the same groups." : undefined,
    );
  }
  const byName = new Map(groups.map((group) => [group.name, group]));
  for (const group of groups) {
    for (const link of group.links) {
      const other = byName.get(link);
      if (other === undefined) {
        const known = groups.map(({ name }) => `"${name}"`).join(", ");
        throw invalidGroups(
          `Group "${group.name}" lists "${link}", which is not a group. Known groups: ${known}.`,
          __GWEN_DEV__ ? `Add "${link}" as a key of the table, or fix the name.` : undefined,
        );
      }
      group.filter |= 1 << other.index;
      other.filter |= 1 << group.index;
    }
  }
  // Names, order and links: two tables with the same ones are one, after a hot reload too.
  const dev = __GWEN_DEV__
    ? { [tableId]: JSON.stringify(groups.map(({ name, filter }) => [name, filter])) }
    : undefined;
  return Object.fromEntries(
    groups.map(({ name, index, filter }) => {
      // The solver tests both sides with AND. A group with no link takes the bit after its own,
      // modulo 32: two groups stay apart, and a collider with no group still matches both.
      const touched = filter || 1 << ((index + 1) % MAX_GROUPS);
      const group: PhysicsGroup = {
        name,
        membership: (1 << index) >>> 0,
        filter: touched >>> 0,
        [brand]: true,
        ...dev,
      };
      return [name, Object.freeze(group)];
    }),
  );
}
