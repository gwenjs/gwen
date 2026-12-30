/**
 * Collision groups: typed tables that say which groups touch.
 */

import { GwenError } from "@gwenjs/schema";
import { PhysicsErrorCodes } from "./errors.generated.js";

/** On each group: the groups its list names, and those of {@link linkGroups}. */
export const listed: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsLinks");

/** On each group: its membership and filter inside its table. Read by `CollisionBits`, as `tableId`. */
export const masks: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsGroup");

/** Dev only, on each group: its whole table, as text. */
export const tableId: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsTable");

/** Dev only, on each group: what a world knows it by, the same after a hot reload. */
export const devKey: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsDevKey");

/** A membership and a filter are 32 bits wide. */
export const MAX_GROUPS = 32;

/** One group of a {@link defineCollisions} table. Only that function makes one. */
export interface PhysicsGroup {
  readonly name: string;
  readonly [listed]: PhysicsGroup[];
  readonly [masks]: readonly [membership: number, filter: number];
  readonly [tableId]?: string;
  readonly [devKey]?: { readonly name: string };
}

function invalidGroups(what: string, hint: string | undefined): GwenError {
  return new GwenError(PhysicsErrorCodes.INVALID_COLLISION_GROUPS, what, {
    composable: "defineCollisions",
    hint,
  });
}

/** Dev only: the tables of each run of a file, and one object for each file, call and name. */
const calls = /* @__PURE__ */ new Map<string, number>();
const reloaded = /* @__PURE__ */ new Map<string, { readonly name: string }>();

/** The url of a frame: `at f (url:1:2)` in V8, `f@url:1:2` in Firefox and Safari. */
const FRAME = /(?:\(|@|at (?:async )?)((?:[a-z][a-z-]*:\/\/|\/|[A-Za-z]:\\).*?):\d+:\d+\)?$/;

/**
 * Dev only: the file that calls `defineCollisions` and the rank of the call in this run of it.
 * A hot reload runs the file again under another query. `undefined` when the stack names no file.
 */
function callSite(stack = ""): string | undefined {
  const url = stack
    .split("\n")
    .find((line) => /:\d+:\d+\)?$/.test(line))
    ?.match(FRAME)?.[1];
  if (url === undefined) return undefined;
  const rank = calls.get(url) ?? 0;
  calls.set(url, rank + 1);
  return `${url.replace(/\?.*$/, "")}#${rank}`;
}

/** Dev only: the {@link devKey} of the group `name` of the call at `site`. */
function reloadKey(site: string | undefined, name: string) {
  if (site === undefined) return undefined;
  const key = reloaded.get(`${site}:${name}`) ?? { name };
  reloaded.set(`${site}:${name}`, key);
  return { [devKey]: key };
}

/**
 * Makes a table of groups. Each key is a group, its list names the groups it touches: keys of the
 * table, or groups of another one. One side of a link is enough. A group touches itself only when
 * it lists itself. A link is not membership. A collider with no group meets every group.
 * A world holds 32 groups, of any tables.
 *
 * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for more than 32 groups, or for a listed
 * value that is neither a key of the table nor a group.
 *
 * @example
 * ```ts
 * const Kit = defineCollisions({ ground: [] });
 * export const Groups = defineCollisions({ crate: [Kit.ground, "crate"] });
 * ```
 */
export function defineCollisions<
  const T extends Readonly<Record<string, readonly (string | PhysicsGroup)[]>>,
>(
  table: T & { readonly [K in keyof T]: readonly ((keyof T & string) | PhysicsGroup)[] },
): { readonly [K in keyof T]: PhysicsGroup };
/* @__NO_SIDE_EFFECTS__ */
export function defineCollisions(
  table: Readonly<Record<string, readonly (string | PhysicsGroup)[]>>,
): Readonly<Record<string, PhysicsGroup>> {
  // The frames down to this function are left out: the first one is its caller.
  const trace: { stack?: string } = {};
  if (__GWEN_DEV__) Error.captureStackTrace?.(trace, defineCollisions);
  const site = __GWEN_DEV__ ? callSite(trace.stack) : undefined;
  const groups = Object.entries(table).map(([name, links], index) => ({
    name,
    links,
    index,
    filter: 0,
    linked: new Array<PhysicsGroup>(),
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
      // A group of another table has no place in `masks`.
      if (typeof link === "object" && link !== null && masks in link) continue;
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
  const made = new Map(
    groups.map(({ name, index, filter, linked }): [string, PhysicsGroup] => {
      // Masks for a test of both sides with AND. A group with no link takes the bit after its own,
      // modulo 32: two groups stay apart, and a collider with no group still matches both.
      const touched = filter || 1 << ((index + 1) % MAX_GROUPS);
      const group: PhysicsGroup = {
        name,
        [listed]: linked,
        [masks]: [(1 << index) >>> 0, touched >>> 0],
        ...dev,
        ...(__GWEN_DEV__ ? reloadKey(site, name) : undefined),
      };
      return [name, Object.freeze(group)];
    }),
  );
  // Filled once every group is made: a list can name a later key.
  for (const { links, linked } of groups) {
    linked.push(...links.flatMap((to) => (typeof to === "string" ? (made.get(to) ?? []) : to)));
  }
  return Object.fromEntries(made);
}

/**
 * Links two groups, of any tables, so that they touch: for two groups of tables the game does not
 * own, in 2D: `@gwenjs/physics3d` does not export it.
 *
 * Call it at the top of a file, before the bodies are made: a collider made before the call keeps
 * what it had, until `setGroup` with the same group. A link is not membership. A second call with
 * the same pair adds nothing, and `linkGroups(a, a)` makes a group touch itself.
 *
 * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for a value that is not a group. Nothing
 * is linked.
 *
 * @example
 * ```ts
 * linkGroups(Heroes.hero, Foes.enemy);
 * ```
 */
export function linkGroups(a: PhysicsGroup, b: PhysicsGroup): void {
  // Plain JS can give anything. Both are read before either is written.
  const given: unknown[] = [a, b];
  for (const value of given) {
    if (typeof value === "object" && value !== null && masks in value) continue;
    const object = typeof value === "object" && value !== null;
    const text = typeof value === "string" ? `"${value}"` : object ? "an object" : String(value);
    throw new GwenError(
      PhysicsErrorCodes.INVALID_COLLISION_GROUPS,
      `linkGroups got ${text}, which is not a group.`,
      {
        composable: "linkGroups",
        hint: __GWEN_DEV__ ? "Use a group of `defineCollisions`." : undefined,
      },
    );
  }
  if (!a[listed].includes(b)) a[listed].push(b);
  if (!b[listed].includes(a)) b[listed].push(a);
}
